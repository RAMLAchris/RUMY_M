'use strict';
/**
 * Shared browser API client used by BOTH the customer website and the admin
 * panel. One backend, one cookie session, one response shape:
 *   success → { success: true,  data: ... }
 *   failure → { success: false, error, details? }
 *
 * The JWT lives in an httpOnly cookie set by the server — JavaScript never
 * touches the token, which keeps it out of localStorage/XSS reach.
 */
const API = (() => {
  async function request(method, path, body) {
    const opts = { method, credentials: 'same-origin', headers: {} };
    if (body !== undefined) {
      if (body instanceof FormData) opts.body = body; // multipart uploads
      else { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    }
    const res = await fetch(path, opts);
    let json = null;
    try { json = await res.json(); } catch (_) { /* non-JSON */ }
    if (!res.ok || (json && json.success === false)) {
      const err = new Error((json && json.error) || `Request failed (${res.status})`);
      err.status = res.status;
      err.details = json && json.details;
      throw err;
    }
    return json ? json.data : {};
  }
  return {
    get: (p) => request('GET', p),
    post: (p, b) => request('POST', p, b),
    put: (p, b) => request('PUT', p, b),
    patch: (p, b) => request('PATCH', p, b),
    del: (p) => request('DELETE', p),
  };
})();

/** Small DOM helpers shared by both UIs. */
const UI = {
  el: (tag, attrs = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') node.className = v;
      else if (k === 'html') node.innerHTML = v;
      else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
      else if (v !== null && v !== undefined && v !== false) node.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      node.append(c.nodeType ? c : document.createTextNode(String(c)));
    }
    return node;
  },
  money: (n) => `$${Number(n || 0).toFixed(2)}`,
  qs: (s, root = document) => root.querySelector(s),
  qsa: (s, root = document) => [...root.querySelectorAll(s)],
  esc: (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
  toast: (msg, kind = 'ok') => {
    let box = document.getElementById('toast-box');
    if (!box) { box = UI.el('div', { id: 'toast-box' }); document.body.append(box); }
    const t = UI.el('div', { class: `toast ${kind}` }, msg);
    box.append(t);
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 400); }, 3200);
  },
  /** Broken/remote image → branded placeholder (works offline). */
  imgFallback: (name = 'MB') => {
    const initials = name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="750"><rect width="100%" height="100%" fill="#e9e5df"/><text x="50%" y="50%" fill="#8a8378" font-family="Georgia,serif" font-size="64" text-anchor="middle" dominant-baseline="middle">${initials}</text></svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  },
  bindImgFallbacks: (root = document) => {
    UI.qsa('img', root).forEach((img) => {
      img.addEventListener('error', () => {
        if (img.dataset.fallback) return;
        img.dataset.fallback = '1';
        img.src = UI.imgFallback(img.alt || 'MB');
      }, { once: true });
    });
  },
};

/** Global demo-mode banner: shown whenever the API reports no MySQL yet. */
async function checkDemoBanner() {
  try {
    const h = await API.get('/api/health');
    if (h.mode !== 'mysql' && h.mode !== 'postgres') {
      let bar = document.getElementById('mode-banner');
      if (!bar) {
        bar = UI.el('div', { id: 'mode-banner' });
        document.body.prepend(bar);
      }
      bar.textContent = 'DEMO MODE — no MySQL configured yet, data lives in memory and resets on restart. Add DB_* settings in .env and run npm run seed for the real database. Logins: admin@mybrand.com / Admin123!';
    }
  } catch (_) { /* server not ready */ }
}
