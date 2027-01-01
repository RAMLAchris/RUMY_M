'use strict';
/**
 * Frontend smoke test — executes the real storefront & admin JavaScript in
 * jsdom against the running server, so runtime errors in the UI fail CI:
 *   node tests/ui-smoke.js
 */
const { JSDOM, VirtualConsole } = require('jsdom');

const BASE = process.env.BASE || 'http://localhost:3000';
let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 8000, every = 120) {
  const t0 = Date.now();
  for (;;) {
    try { const v = fn(); if (v) return v; } catch (_) { /* keep polling */ }
    if (Date.now() - t0 > timeout) return null;
    await sleep(every);
  }
}

// Minimal shared cookie jar — Node's fetch has no cookie store, but the app
// sessions rely on the httpOnly cookie the server sets.
const cookies = {};
async function bridgedFetch(url, opts = {}) {
  const headers = new Headers(opts.headers || {});
  const cookieStr = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  if (cookieStr) headers.set('Cookie', cookieStr);
  const res = await fetch(new URL(url, BASE), { ...opts, headers });
  for (const c of (res.headers.getSetCookie ? res.headers.getSetCookie() : [])) {
    const [kv] = c.split(';');
    const i = kv.indexOf('=');
    const name = kv.slice(0, i).trim();
    const value = kv.slice(i + 1).trim();
    if (!value || /max-age=0/i.test(c)) delete cookies[name];
    else cookies[name] = value;
  }
  return res;
}

async function loadPage(path, label) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push(String(e.message || e)));
  vc.on('error', (...args) => errors.push(args.join(' ')));
  const dom = await JSDOM.fromURL(BASE + path, {
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    virtualConsole: vc,
    beforeParse(window) {
      // jsdom lacks fetch → bridge to Node's fetch with cookie jar
      window.fetch = (url, opts) => bridgedFetch(url, opts || {});
      window.confirm = () => true;
      window.scrollTo = () => {};
      window.addEventListener('error', (e) => errors.push(String(e.message)));
    },
  });
  await new Promise((resolve) => {
    if (dom.window.document.readyState === 'complete') resolve();
    else dom.window.addEventListener('load', resolve);
    setTimeout(resolve, 6000);
  });
  return { dom, errors, label };
}

(async () => {
  console.log('— storefront —');
  let { dom, errors } = await loadPage('/', 'home');
  let doc = dom.window.document;
  let ok = await waitFor(() => doc.querySelector('#best-grid .grid .card'));
  check('home renders hero + best sellers from API', !!ok, JSON.stringify(errors).slice(0, 400));
  check('home: no JS errors', errors.length === 0, JSON.stringify(errors).slice(0, 400));
  await waitFor(() => doc.querySelector('.cat-circles .cat-circle img'));
  check('home: category circles rendered', !!doc.querySelector('.cat-circles .cat-circle img'));
  check('storefront has NO sign-in page/modal',
    !doc.getElementById('auth-modal') && !/Sign in\s*\/\s*Create account/i.test(doc.body.textContent));
  check('search drawer starts closed (no .open class; collapsed by CSS)',
    !doc.getElementById('search-drawer').classList.contains('open'));
  // demo mode was removed: the banner must never appear
  const health = await (await fetch(BASE + '/api/health')).json();
  check('health reports a real database mode', health.data.mode === 'mysql' || health.data.mode === 'postgres',
    `mode=${health.data.mode}`);
  check('no demo banner (demo mode removed)', !doc.getElementById('mode-banner'));

  // navigate to shop
  dom.window.location.hash = '#/shop?category=women';
  ok = await waitFor(() => doc.querySelector('#results .grid .card'));
  check('shop page lists products', !!ok, JSON.stringify(errors).slice(0, 300));
  check('shop: filter sidebar removed, sort kept', !doc.getElementById('f-cats') && !!doc.getElementById('f-sort'));

  // product detail
  const firstCard = doc.querySelector('#results .card');
  const slug = firstCard && firstCard.dataset.slug;
  dom.window.location.hash = `#/product/${slug}`;
  ok = await waitFor(() => doc.querySelector('.pdp-info h1'));
  check('product detail renders', !!ok && doc.querySelector('.pdp-info h1').textContent.length > 2, JSON.stringify(errors).slice(0, 300));
  check('product detail: size swatches', doc.querySelectorAll('[data-size]').length > 0);

  // put one in-stock item in the guest bag through the page's own API client,
  // so the checkout page renders instead of redirecting to an empty bag
  const addedVariant = await dom.window.eval(`(async () => {
    const list = await API.get('/api/products?limit=60');
    for (const p of list.rows || list.products || []) {
      const d = await API.get('/api/products/' + p.slug);
      const v = d.product.variants.find((x) => x.stock > 0);
      if (!v) continue;
      await API.post('/api/cart/items', { variantId: v.id, qty: 1 });
      return v.id;
    }
    return 0;
  })()`);
  check('ui: guest bag seeded for checkout render', Number(addedVariant) > 0);
  // guest checkout page: no sign-in, name/phone/county/town/address fields, GPS optional
  dom.window.location.hash = '#/checkout';
  ok = await waitFor(() => doc.querySelector('#view .page h1') && /checkout/i.test(doc.querySelector('#view .page h1').textContent) && doc.querySelector('#view form') || doc.querySelector('#view .empty'));
  check('checkout: optional GPS button present in delivery section', !!doc.querySelector('#gps-btn') && !!doc.querySelector('.gps-box'), `hash=${dom.window.location.hash} bag=${doc.getElementById('bag-count') && doc.getElementById('bag-count').textContent} view=${(doc.querySelector('#view').textContent || '').slice(0,120)}`);
  check('checkout asks only for name and phone (no county/town/address)', !!doc.querySelector('[name=customerName]') && !!doc.querySelector('[name=customerPhone]') && !doc.querySelector('[name=county], [name=town], [name=address], [name=email]'));
  check('checkout has no sign-in step', !doc.querySelector('input[type=password]'));
  check('no wishlist/account links in header menu', !doc.querySelector('a[href="#/wishlist"], a[href="#/account"]'));
  check('storefront: no JS errors overall', errors.length === 0, JSON.stringify(errors).slice(0, 500));
  dom.window.close();

  console.log('— admin panel (open mode, no login) —');
  ({ dom, errors } = await loadPage('/admin', 'admin'));
  doc = dom.window.document;
  ok = await waitFor(() => !doc.getElementById('shell').hidden && doc.querySelector('.kpi .k-value'));
  check('admin opens directly without login (open mode)', !!ok, JSON.stringify(errors).slice(0, 400));
  check('login screen stays hidden in open mode', doc.getElementById('login-screen').hidden);
  check('logout hidden while the panel is open', doc.getElementById('rail-logout').style.display === 'none');
  check('open-mode notice shown in sidebar', /login disabled/i.test(doc.getElementById('mode-note').textContent));
  // CSS must actually hide it — the `hidden` attribute alone loses to display
  // rules (.login-screen { display:flex }), which once left the login page
  // painted behind the dashboard. getComputedStyle applies the cascade.
  check('login-screen truly hidden by CSS (computed display none)',
    dom.window.getComputedStyle(doc.getElementById('login-screen')).display === 'none',
    `got ${dom.window.getComputedStyle(doc.getElementById('login-screen')).display}`);
  check('shell truly visible by CSS (computed display not none)',
    dom.window.getComputedStyle(doc.getElementById('shell')).display !== 'none',
    `got ${dom.window.getComputedStyle(doc.getElementById('shell')).display}`);
  check('admin: sales chart bars rendered', doc.querySelectorAll('.chart .bar').length > 0);
  check('admin: recent orders table', !!doc.querySelector('#recent-orders table'));

  dom.window.location.hash = '#/products';
  ok = await waitFor(() => doc.querySelector('#p-table table'));
  check('admin products table loads', !!ok, JSON.stringify(errors).slice(0, 300));

  dom.window.location.hash = '#/orders';
  ok = await waitFor(() => doc.querySelector('#o-table table'));
  check('admin orders table loads', !!ok, JSON.stringify(errors).slice(0, 300));

  dom.window.location.hash = '#/inventory';
  ok = await waitFor(() => doc.querySelector('#i-table table'));
  check('admin inventory table loads', !!ok, JSON.stringify(errors).slice(0, 300));

  dom.window.location.hash = '#/reports';
  ok = await waitFor(() => doc.querySelector('#rep-body .kpi .k-value'));
  check('admin reports load', !!ok, JSON.stringify(errors).slice(0, 300));

  // the login flow must keep working so auth can be re-enabled later
  dom.window.showLogin();
  ok = await waitFor(() => !doc.getElementById('login-screen').hidden);
  check('login screen can be shown again (re-enable path)', !!ok, JSON.stringify(errors).slice(0, 300));
  const form = doc.getElementById('login-form');
  form.querySelector('[name="email"]').value = 'admin@mybrand.com';
  form.querySelector('[name="password"]').value = 'Admin123!';
  form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  ok = await waitFor(() => !doc.getElementById('shell').hidden && doc.querySelector('.kpi .k-value'));
  check('admin login still works via the form', !!ok, JSON.stringify(errors).slice(0, 400));

  check('admin: no JS errors overall', errors.length === 0, JSON.stringify(errors).slice(0, 600));
  dom.window.close();

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('UI SMOKE CRASH:', e); process.exit(1); });
