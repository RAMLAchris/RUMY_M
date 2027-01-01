'use strict';
/* ============================================================
   MY BRAND — admin panel application (vanilla JavaScript)
   Talks to the SAME /api backend and MySQL database as the
   storefront. Every write here is visible on the shop at once.
   ============================================================ */

const esc = UI.esc;
const money = UI.money;
const $content = () => document.getElementById('content');

let ADMIN = null;          // { id, name, email, role }
let PRODUCTS_CACHE = [];

const ORDER_FLOW = ['pending', 'processing', 'shipped', 'delivered'];
const NEXT_ACTIONS = {
  pending: [['processing', 'Mark processing'], ['cancelled', 'Cancel order']],
  processing: [['shipped', 'Mark shipped'], ['cancelled', 'Cancel order']],
  shipped: [['delivered', 'Mark delivered'], ['refunded', 'Refund & restock']],
  delivered: [['refunded', 'Refund & restock']],
  cancelled: [],
  refunded: [],
};

/* ------------------------------------------------ auth */
// TEMPORARY (user request): the panel opens without login while admin
// authentication is reworked. /api/health reports admin_open — when it is
// false the original login flow below runs unchanged (re-enable: set
// ADMIN_OPEN=false on the server).
let OPEN_ADMIN = false;

async function boot() {
  try {
    const h = await API.get('/api/health');
    if (h.admin_open) {
      OPEN_ADMIN = true;
      ADMIN = { id: 1, name: 'Admin', email: 'admin@mybrand.com', role: 'admin' };
      enterApp();
      return;
    }
  } catch (_) { /* health unreachable → fall through to the login flow */ }
  try {
    const d = await API.get('/api/auth/me');
    if (d.user.role !== 'admin') throw Object.assign(new Error('not admin'), { status: 403 });
    ADMIN = d.user;
    enterApp();
  } catch (_) {
    showLogin();
  }
}

function showLogin() {
  document.getElementById('login-screen').hidden = false;
  document.getElementById('shell').hidden = true;
  document.getElementById('login-form').onsubmit = async (e) => {
    e.preventDefault();
    const errEl = e.target.querySelector('[data-error]');
    errEl.textContent = '';
    try {
      const d = await API.post('/api/auth/login', Object.fromEntries(new FormData(e.target).entries()));
      if (d.user.role !== 'admin') {
        errEl.textContent = 'This account is not an administrator.';
        await API.post('/api/auth/logout');
        return;
      }
      ADMIN = d.user;
      enterApp();
      UI.toast(`Welcome, ${ADMIN.name}`);
    } catch (err) { errEl.textContent = err.message; }
  };
}

function enterApp() {
  document.getElementById('login-screen').hidden = true;
  document.getElementById('shell').hidden = false;
  document.getElementById('admin-name').textContent = ADMIN.name;
  document.getElementById('admin-avatar').textContent = (ADMIN.name || 'A')[0].toUpperCase();
  const out = document.getElementById('rail-logout');
  const note = document.getElementById('mode-note');
  if (OPEN_ADMIN) {
    // TEMPORARY: no logout while the panel is open — the next reload is
    // open again anyway. Hidden until ADMIN_OPEN=false is restored.
    out.style.display = 'none';
    if (note) note.innerHTML = '<b><svg class="ic" aria-hidden="true"><use href="#i-unlock"/></svg> Admin panel open</b> — login disabled (temporary)';
  } else {
    out.style.display = '';
    out.onclick = async (e) => {
      e.preventDefault();
      await API.post('/api/auth/logout').catch(() => {});
      ADMIN = null;
      showLogin();
    };
  }
  window.addEventListener('hashchange', router);
  router();
}

function setActive(navKey) {
  UI.qsa('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === navKey));
}

/* ------------------------------------------------ helpers */
function statusChip(s) { return `<span class="chip ${s}">${s}</span>`; }

function pager(el, { page, limit, total }, onGo) {
  const pages = Math.max(1, Math.ceil(total / limit));
  el.innerHTML = `
    <button ${page <= 1 ? 'disabled' : ''} data-p="${page - 1}">‹</button>
    ${Array.from({ length: Math.min(pages, 7) }, (_, i) => {
      const n = page <= 4 ? i + 1 : page >= pages - 3 ? pages - 6 + i : page - 3 + i;
      return n >= 1 && n <= pages ? `<button class="${n === page ? 'on' : ''}" data-p="${n}">${n}</button>` : '';
    }).join('')}
    <button ${page >= pages ? 'disabled' : ''} data-p="${page + 1}">›</button>`;
  UI.qsa('button[data-p]', el).forEach((b) => b.addEventListener('click', () => onGo(Number(b.dataset.p))));
}

function salesChart(bars) {
  const max = Math.max(1, ...bars.map((b) => b.revenue));
  return `<div class="chart">${bars.map((b) => `
    <div class="bar-wrap">
      <span class="bar-val">${b.revenue ? Math.round(b.revenue).toLocaleString() : ''}</span>
      <div class="bar" style="height:${Math.max(3, (b.revenue / max) * 100)}%" data-tip="${b.label}: ${money(b.revenue)} · ${b.orders} orders"></div>
      <span class="bar-lab">${b.label}</span>
    </div>`).join('')}</div>`;
}

function spark(seed = 7) {
  const bars = Array.from({ length: 7 }, (_, i) => 30 + ((seed * (i + 3) * 37) % 70));
  return `<span class="spark">${bars.map((h, i) => `<i class="${i > 4 ? 'hi' : ''}" style="height:${h}%"></i>`).join('')}</span>`;
}

function openModal(html) {
  const back = UI.el('div', { class: 'modal-backdrop', html: `<div class="modal"><button class="modal-close">×</button>${html}</div>` });
  back.addEventListener('click', (e) => { if (e.target === back || e.target.closest('.modal-close')) back.remove(); });
  document.body.append(back);
  UI.bindImgFallbacks(back);
  return back;
}
const closeModal = () => UI.qsa('.modal-backdrop').forEach((m) => m.remove());

/* ============================================================ VIEWS */

/* ------------------------------------------------ dashboard */
async function viewDashboard() {
  setActive('dashboard');
  $content().innerHTML = `
    <div class="page-head"><div><h1>Dashboard</h1><div class="sub">Welcome back, ${esc((ADMIN.name || '').split(' ')[0])} — here's what's happening with your store today.</div></div>
      <a class="btn" href="#/products/new">＋ ADD PRODUCT</a></div>
    <div class="kpis" id="kpis">${Array.from({ length: 4 }, () => '<div class="kpi skeleton" style="height:110px"></div>').join('')}</div>
    <div class="duo">
      <div class="panel"><div class="panel-head"><h3>Sales overview</h3><span class="cell-sub">Last 6 months · paid orders</span></div><div id="sales-chart"><div class="skeleton" style="height:190px"></div></div></div>
      <div class="panel"><div class="panel-head"><h3>Best sellers</h3></div><div class="mini-list" id="best-list"><div class="skeleton" style="height:150px"></div></div></div>
    </div>
    <div class="duo" style="margin-top:16px">
      <div class="panel"><div class="panel-head"><h3>Recent orders</h3><a class="btn ghost sm" href="#/orders">View all</a></div>
        <div class="table-wrap" id="recent-orders"><div class="skeleton" style="height:220px"></div></div></div>
      <div class="panel"><div class="panel-head"><h3>Low stock alerts</h3><a class="btn ghost sm" href="#/inventory?low=1">Inventory</a></div>
        <div class="mini-list" id="low-list"><div class="skeleton" style="height:150px"></div></div></div>
    </div>`;

  try {
    const d = await API.get('/api/admin/dashboard');
    document.getElementById('kpis').innerHTML = `
      <div class="kpi"><div class="k-label"><svg class="ic" aria-hidden="true"><use href="#i-dollar"/></svg> Total revenue</div><div class="k-value">${money(d.revenue)}</div><div class="k-delta">${d.total_orders} orders all-time</div>${spark(3)}</div>
      <div class="kpi"><div class="k-label"><svg class="ic" aria-hidden="true"><use href="#i-cart"/></svg> Total orders</div><div class="k-value">${d.total_orders.toLocaleString()}</div><div class="k-delta ${d.pending_orders ? 'bad' : ''}">${d.pending_orders} pending awaiting action</div>${spark(5)}</div>
      <div class="kpi"><div class="k-label"><svg class="ic" aria-hidden="true"><use href="#i-users"/></svg> Total customers</div><div class="k-value">${d.total_customers.toLocaleString()}</div><div class="k-delta">Registered accounts</div>${spark(9)}</div>
      <div class="kpi"><div class="k-label"><svg class="ic" aria-hidden="true"><use href="#i-package"/></svg> Products</div><div class="k-value">${d.total_products.toLocaleString()}</div><div class="k-delta ${d.low_stock_count ? 'bad' : ''}">${d.low_stock_count} low-stock variants</div>${spark(11)}</div>`;

    document.getElementById('sales-chart').innerHTML = salesChart(d.sales_by_month);
    document.getElementById('best-list').innerHTML = d.best_sellers.length
      ? d.best_sellers.map((b, i) => `<div class="mini-row"><span><span class="rank">${i + 1}</span>${esc(b.product_name)}</span><span><strong>${b.qty}</strong> sold · ${money(b.revenue)}</span></div>`).join('')
      : '<div class="empty">No sales yet.</div>';
    document.getElementById('recent-orders').innerHTML = ordersTable(d.recent_orders, { compact: true });
    bindOrderRowActions();
    document.getElementById('low-list').innerHTML = d.low_stock.length
      ? d.low_stock.map((v) => `<div class="mini-row"><span><strong>${esc(v.product_name || '—')}</strong><div class="mr-sub">${esc(v.sku)} · ${esc(v.size)} / ${esc(v.colour)}</div></span><span class="chip low">${v.stock} left</span></div>`).join('')
      : '<div class="empty">All stock levels healthy <svg class="ic" aria-hidden="true"><use href="#i-check-circle"/></svg></div>';
    UI.bindImgFallbacks($content());
  } catch (e) { UI.toast(e.message, 'err'); }

  document.getElementById('pill-orders').textContent = '';
}

function ordersTable(rows, { compact = false } = {}) {
  if (!rows.length) return '<div class="empty">No orders found.</div>';
  return `<table class="data">
    <thead><tr>
      <th>Order</th><th>Customer</th>${compact ? '' : '<th>Date</th>'}<th>Items</th><th class="num">Total</th><th>Payment</th><th>Status</th>${compact ? '' : '<th></th>'}
    </tr></thead>
    <tbody>${rows.map((o) => `
      <tr data-order="${o.id}" style="cursor:pointer">
        <td><span class="cell-main">${esc(o.order_number)}</span></td>
        <td>${esc(o.customer_name || '—')}<div class="cell-sub">${esc(o.customer_email || '')}</div></td>
        ${compact ? '' : `<td class="cell-sub">${new Date(o.created_at).toLocaleDateString()}</td>`}
        <td>${o.item_count ?? (o.items ? o.items.length : '—')}</td>
        <td class="num">${money(o.total)}</td>
        <td>${o.payment_status ? statusChip(o.payment_status) : '—'}</td>
        <td>${statusChip(o.status)}</td>
        ${compact ? '' : '<td class="row-actions"><button class="icon-act" title="Open">→</button></td>'}
      </tr>`).join('')}</tbody></table>`;
}
function bindOrderRowActions() {
  UI.qsa('tr[data-order]').forEach((tr) => tr.addEventListener('click', () => { location.hash = `#/orders/${tr.dataset.order}`; }));
}

/* ------------------------------------------------ products */
async function viewProducts(query) {
  setActive('products');
  const q = query.q || ''; const page = Number(query.page) || 1;
  $content().innerHTML = `
    <div class="page-head"><div><h1>Products</h1><div class="sub">Manage the shared catalogue — changes appear on the storefront instantly.</div></div>
      <a class="btn" href="#/products/new">＋ ADD PRODUCT</a></div>
    <div class="panel">
      <div class="toolbar">
        <input type="search" id="p-search" placeholder="Search products…" value="${esc(q)}"/>
        <div class="seg" id="p-status">
          <button class="${!query.status ? 'on' : ''}" data-st="">All</button>
          <button class="${query.status === 'active' ? 'on' : ''}" data-st="active">Active</button>
          <button class="${query.status === 'archived' ? 'on' : ''}" data-st="archived">Archived</button>
        </div>
        <div class="spacer"></div>
        <span class="cell-sub" id="p-count">…</span>
      </div>
      <div class="table-wrap" id="p-table"><div class="skeleton" style="height:320px"></div></div>
      <div class="pager" id="p-pager"></div>
    </div>`;

  let curQ = q; let curPage = page;
  const load = async () => {
    try {
      const params = new URLSearchParams({ q: curQ, page: String(curPage), limit: '12' });
      const d = await API.get(`/api/admin/products?${params}`);
      let rows = d.rows;
      if (query.status === 'active') rows = rows.filter((r) => r.is_active);
      if (query.status === 'archived') rows = rows.filter((r) => !r.is_active);
      PRODUCTS_CACHE = rows;
      document.getElementById('p-count').textContent = `${d.total} product${d.total === 1 ? '' : 's'} in database`;
      document.getElementById('p-table').innerHTML = rows.length ? `
        <table class="data">
          <thead><tr><th></th><th>Product</th><th>Category</th><th class="num">Price</th><th class="num">Stock</th><th>Status</th><th>Flags</th><th></th></tr></thead>
          <tbody>${rows.map((p) => `
            <tr>
              <td><img class="thumb-sm" src="${esc(p.primary_image || '')}" alt="${esc(p.name)}"/></td>
              <td><span class="cell-main">${esc(p.name)}</span><div class="cell-sub">/${esc(p.slug)}</div></td>
              <td>${esc(p.category_name || '—')}</td>
              <td class="num">${p.discount_price != null ? `<s class="cell-sub">${money(p.price)}</s> <strong>${money(p.discount_price)}</strong>` : money(p.price)}</td>
              <td class="num">${p.total_stock <= 5 ? `<span class="chip low">${p.total_stock}</span>` : p.total_stock}</td>
              <td>${p.is_active ? '<span class="chip active">active</span>' : '<span class="chip off">archived</span>'}</td>
              <td>${p.is_new ? '<span class="chip draft">new</span>' : ''} ${p.is_featured ? '<span class="chip draft">featured</span>' : ''}</td>
              <td class="row-actions">
                <a class="icon-act" href="#/products/${p.id}/edit" title="Edit"><svg class="ic" aria-hidden="true"><use href="#i-edit"/></svg></a>
                <button class="icon-act" data-toggle="${p.id}" title="${p.is_active ? 'Archive' : 'Restore'}">${p.is_active ? '⤓' : '⤒'}</button>
                <button class="icon-act" data-del="${p.id}" title="Delete" style="color:var(--bad)"><svg class="ic" aria-hidden="true"><use href="#i-trash"/></svg></button>
              </td>
            </tr>`).join('')}</tbody></table>`
        : '<div class="empty"><h3>No products found</h3><p>Create your first product to populate the storefront.</p></div>';
      pager(document.getElementById('p-pager'), { page: curPage, limit: 12, total: d.total }, (n) => { location.hash = `#/products?q=${encodeURIComponent(curQ)}&page=${n}`; });

      UI.qsa('[data-toggle]').forEach((b) => b.addEventListener('click', async () => {
        const p = rows.find((x) => String(x.id) === b.dataset.toggle);
        try {
          await API.patch(`/api/admin/products/${p.id}/status`, { is_active: !p.is_active });
          UI.toast(p.is_active ? 'Product archived — hidden from storefront' : 'Product restored — visible on storefront');
          load();
        } catch (e) { UI.toast(e.message, 'err'); }
      }));
      UI.qsa('[data-del]').forEach((b) => b.addEventListener('click', async () => {
        if (!confirm('Delete this product permanently? Its images and variants are removed; past order lines keep their snapshot.')) return;
        try { await API.del(`/api/admin/products/${b.dataset.del}`); UI.toast('Product deleted'); load(); }
        catch (e) { UI.toast(e.message, 'err'); }
      }));
      UI.bindImgFallbacks($content());
    } catch (e) { UI.toast(e.message, 'err'); }
  };

  // typing must not re-render the page (would steal focus) — update the URL
  // silently with replaceState (no hashchange) and re-fetch in place.
  let t;
  document.getElementById('p-search').addEventListener('input', (e) => {
    clearTimeout(t);
    t = setTimeout(() => {
      curQ = e.target.value; curPage = 1;
      history.replaceState(null, '', `#/products?q=${encodeURIComponent(curQ)}${query.status ? `&status=${query.status}` : ''}`);
      load();
    }, 400);
  });
  UI.qsa('#p-status button').forEach((b) => b.addEventListener('click', () => {
    location.hash = `#/products?q=${encodeURIComponent(q)}&status=${b.dataset.st}`;
  }));
  await load();
}

/* -------------------------------------------- product form (new/edit) */
async function viewProductForm(id) {
  setActive('products');
  const isNew = !id;
  $content().innerHTML = `
    <div class="page-head"><div><h1>${isNew ? 'Add product' : 'Edit product'}</h1>
      <div class="sub">${isNew ? 'Create a product — it appears on the storefront as soon as you save.' : `Editing #${esc(id)}`}</div></div>
      <a class="btn ghost" href="#/products">← Back to products</a></div>
    <div id="form-body"><div class="skeleton" style="height:420px"></div></div>`;

  let p = { images: [], variants: [], is_new: 0, is_featured: 0, is_active: 1, price: '', discount_price: '' };
  let categories = []; let collections = [];
  try {
    [p, categories, collections] = await Promise.all([
      isNew ? Promise.resolve(p) : API.get(`/api/admin/products/${id}`).then((d) => d.product),
      API.get('/api/admin/categories').then((d) => d.categories),
      API.get('/api/admin/collections').then((d) => d.collections),
    ]);
  } catch (e) { UI.toast(e.message, 'err'); return; }

  const draft = {
    name: p.name || '', slug: p.slug || '', description: p.description || '',
    category_id: p.category_id || '', collection_id: p.collection_id || '',
    price: p.price ?? '', discount_price: p.discount_price ?? '',
    is_new: !!p.is_new, is_featured: !!p.is_featured, is_active: p.is_active !== false,
    images: (p.images || []).map((i) => ({ ...i })),
    variants: (p.variants || []).length ? p.variants.map((v) => ({ ...v })) : [{ size: 'M', colour: 'Black', stock: 0, low_stock_threshold: 5 }],
  };

  const render = () => {
    document.getElementById('form-body').innerHTML = `
      <div class="detail-2">
        <div>
          <div class="panel">
            <div class="panel-head"><h3>Images</h3></div>
            <div class="img-strip">
              ${draft.images.map((im, i) => `
                <div class="im ${i === 0 ? 'primary' : ''}">
                  <img src="${esc(im.url)}" alt="image ${i + 1}"/>
                  <button class="im-x" data-rm-img="${i}">×</button>
                  ${i === 0 ? '' : '<button class="im-star" data-star-img="' + i + '" title="Make primary">★</button>'}
                </div>`).join('')}
              <label class="img-add" style="cursor:pointer">＋<span>UPLOAD</span>
                <input type="file" id="img-file" accept="image/*" hidden/></label>
            </div>
            <div style="display:flex;gap:8px;margin-top:12px">
              <input type="text" id="img-url" placeholder="…or paste image URL" style="flex:1;padding:10px 12px;border:1px solid var(--line);border-radius:9px;font-size:13px"/>
              <button class="btn ghost sm" id="img-add-url">ADD</button>
            </div>
            <p class="cell-sub" style="margin-top:10px">First image is the card image on the storefront.</p>
          </div>

          <div class="panel">
            <div class="panel-head"><h3>Status</h3></div>
            <div class="checks">
              <label><input type="checkbox" id="f-active" ${draft.is_active ? 'checked' : ''}/> Active (visible in shop)</label>
              <label><input type="checkbox" id="f-new" ${draft.is_new ? 'checked' : ''}/> New arrival</label>
              <label><input type="checkbox" id="f-feat" ${draft.is_featured ? 'checked' : ''}/> Featured</label>
            </div>
          </div>
        </div>

        <div>
          <div class="panel">
            <div class="panel-head"><h3>Details</h3></div>
            <div class="form-grid">
              <label class="field">Product name<input id="f-name" value="${esc(draft.name)}" required/></label>
              <label class="field">Slug <span class="hint">auto from name if blank</span><input id="f-slug" value="${esc(draft.slug)}" placeholder="oversized-wool-coat"/></label>
              <label class="field">Category
                <select id="f-cat"><option value="">— none —</option>
                  ${categories.map((c) => `<option value="${c.id}" ${c.id === draft.category_id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
              <label class="field">Collection
                <select id="f-col"><option value="">— none —</option>
                  ${collections.map((c) => `<option value="${c.id}" ${c.id === draft.collection_id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
              <label class="field">Price (USD)<input id="f-price" type="number" step="0.01" min="0.01" value="${esc(draft.price)}" required/></label>
              <label class="field">Sale price <span class="hint">must be lower than price; blank = no sale</span>
                <input id="f-disc" type="number" step="0.01" min="0" value="${esc(draft.discount_price ?? '')}"/></label>
              <label class="field full">Description<textarea id="f-desc">${esc(draft.description)}</textarea></label>
            </div>
          </div>

          <div class="panel">
            <div class="panel-head"><h3>Variants — size, colour & stock</h3>
              <button class="btn ghost sm" id="v-add">＋ ADD VARIANT</button></div>
            <div id="v-rows">
              ${draft.variants.map((v, i) => `
                <div class="variant-row" data-v="${i}">
                  <div><span class="vr-lab">SIZE</span><input data-f="size" value="${esc(v.size)}"/></div>
                  <div><span class="vr-lab">COLOUR</span><input data-f="colour" value="${esc(v.colour)}"/></div>
                  <div><span class="vr-lab">STOCK</span><input data-f="stock" type="number" min="0" value="${esc(v.stock)}"/></div>
                  <div><span class="vr-lab">LOW AT</span><input data-f="low_stock_threshold" type="number" min="0" value="${esc(v.low_stock_threshold ?? 5)}"/></div>
                  <button class="variant-del" data-rm-v="${i}" ${draft.variants.length === 1 ? 'disabled' : ''}>×</button>
                </div>`).join('')}
            </div>
            <p class="cell-sub">Stock here is what the storefront sells from — overselling is blocked at checkout.</p>
          </div>

          <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:4px">
            <a class="btn ghost" href="#/products">CANCEL</a>
            <button class="btn" id="save-product">${isNew ? 'CREATE PRODUCT' : 'SAVE CHANGES'}</button>
          </div>
        </div>
      </div>`;

    // image events
    UI.qsa('[data-rm-img]').forEach((b) => b.addEventListener('click', () => { draft.images.splice(Number(b.dataset.rmImg), 1); render(); }));
    UI.qsa('[data-star-img]').forEach((b) => b.addEventListener('click', () => {
      const i = Number(b.dataset.starImg);
      const [im] = draft.images.splice(i, 1);
      draft.images.unshift(im); render();
    }));
    document.getElementById('img-add-url').addEventListener('click', () => {
      const url = document.getElementById('img-url').value.trim();
      if (url) { draft.images.push({ url }); render(); }
    });
    document.getElementById('img-file').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (isNew) { UI.toast('Save the product first, then upload images.', 'err'); e.target.value = ''; return; }
      const fd = new FormData();
      fd.append('image', file);
      try {
        const d = await API.post(`/api/admin/products/${id}/images`, fd);
        draft.images = d.product.images;
        render();
        UI.toast('Image uploaded');
      } catch (err) { UI.toast(err.message, 'err'); }
    });

    // variants
    document.getElementById('v-add').addEventListener('click', () => {
      collectDraft();
      draft.variants.push({ size: 'M', colour: 'Black', stock: 0, low_stock_threshold: 5 });
      render();
    });
    UI.qsa('[data-rm-v]').forEach((b) => b.addEventListener('click', () => { collectDraft(); draft.variants.splice(Number(b.dataset.rmV), 1); render(); }));

    document.getElementById('save-product').addEventListener('click', save);
  };

  function collectDraft() {
    draft.name = document.getElementById('f-name').value.trim();
    draft.slug = document.getElementById('f-slug').value.trim();
    draft.description = document.getElementById('f-desc').value.trim();
    draft.category_id = document.getElementById('f-cat').value || null;
    draft.collection_id = document.getElementById('f-col').value || null;
    draft.price = document.getElementById('f-price').value;
    draft.discount_price = document.getElementById('f-disc').value;
    draft.is_active = document.getElementById('f-active').checked;
    draft.is_new = document.getElementById('f-new').checked;
    draft.is_featured = document.getElementById('f-feat').checked;
    // DOM rows are rendered in draft order → keep each row's server-side id
    const prev = draft.variants;
    draft.variants = UI.qsa('.variant-row').map((row, i) => ({
      id: prev[i] ? prev[i].id : undefined,
      size: row.querySelector('[data-f="size"]').value.trim(),
      colour: row.querySelector('[data-f="colour"]').value.trim(),
      stock: Number(row.querySelector('[data-f="stock"]').value),
      low_stock_threshold: Number(row.querySelector('[data-f="low_stock_threshold"]').value) || 5,
    }));
  }

  async function save() {
    collectDraft();
    const btn = document.getElementById('save-product');
    btn.disabled = true; btn.textContent = 'SAVING…';
    const payload = {
      name: draft.name, slug: draft.slug, description: draft.description,
      category_id: draft.category_id, collection_id: draft.collection_id,
      price: Number(draft.price), discount_price: draft.discount_price === '' ? null : Number(draft.discount_price),
      is_active: draft.is_active, is_new: draft.is_new, is_featured: draft.is_featured,
      images: draft.images.map((i) => (typeof i === 'string' ? { url: i } : { url: i.url, alt_text: i.alt_text })),
      variants: draft.variants.map((v) => ({ id: v.id, size: v.size, colour: v.colour, stock: v.stock, low_stock_threshold: v.low_stock_threshold })),
    };
    try {
      if (isNew) {
        const d = await API.post('/api/admin/products', payload);
        UI.toast('Product created — visible on the storefront now');
        location.hash = `#/products/${d.product.id}/edit`;
      } else {
        await API.put(`/api/admin/products/${id}`, payload);
        UI.toast('Product saved — storefront updated');
        location.hash = '#/products';
      }
    } catch (e) {
      UI.toast(e.details ? Object.values(e.details)[0] : e.message, 'err');
      btn.disabled = false; btn.textContent = isNew ? 'CREATE PRODUCT' : 'SAVE CHANGES';
    }
  }

  render();
}

/* ------------------------------------------------ categories & collections */
async function viewTaxonomy(kind) {
  setActive(kind === 'categories' ? 'categories' : 'collections');
  const isCat = kind === 'categories';
  $content().innerHTML = `
    <div class="page-head"><div><h1>${isCat ? 'Categories' : 'Collections'}</h1>
      <div class="sub">${isCat ? 'Categories drive storefront navigation and filtering.' : 'Seasonal collections group products for campaigns.'}</div></div>
      <button class="btn" id="t-new">＋ NEW ${isCat ? 'CATEGORY' : 'COLLECTION'}</button></div>
    <div class="panel"><div class="table-wrap" id="t-table"><div class="skeleton" style="height:220px"></div></div></div>`;

  const load = async () => {
    try {
      const d = await API.get(`/api/admin/${kind}`);
      const rows = d[kind];
      document.getElementById('t-table').innerHTML = rows.length ? `
        <table class="data">
          <thead><tr><th>Name</th><th>Slug</th><th>Description</th>${isCat ? '<th class="num">Sort</th>' : ''}<th></th></tr></thead>
          <tbody>${rows.map((r) => `
            <tr>
              <td class="cell-main">${esc(r.name)}</td>
              <td class="cell-sub">/${esc(r.slug)}</td>
              <td class="cell-sub">${esc((r.description || '').slice(0, 60))}</td>
              ${isCat ? `<td class="num">${r.sort_order}</td>` : ''}
              <td class="row-actions">
                <button class="icon-act" data-edit="${r.id}"><svg class="ic" aria-hidden="true"><use href="#i-edit"/></svg></button>
                <button class="icon-act" data-del="${r.id}" style="color:var(--bad)"><svg class="ic" aria-hidden="true"><use href="#i-trash"/></svg></button>
              </td>
            </tr>`).join('')}</tbody></table>`
        : `<div class="empty"><h3>No ${kind} yet</h3></div>`;

      UI.qsa('[data-edit]').forEach((b) => b.addEventListener('click', () => openForm(rows.find((r) => String(r.id) === b.dataset.edit))));
      UI.qsa('[data-del]').forEach((b) => b.addEventListener('click', async () => {
        if (!confirm(`Delete this ${isCat ? 'category' : 'collection'}? Products are kept (they become uncategorised).`)) return;
        try { await API.del(`/api/admin/${kind}/${b.dataset.del}`); UI.toast('Deleted'); load(); }
        catch (e) { UI.toast(e.message, 'err'); }
      }));
    } catch (e) { UI.toast(e.message, 'err'); }
  };

  const openForm = (row) => {
    const back = openModal(`
      <h3>${row ? 'Edit' : 'New'} ${isCat ? 'category' : 'collection'}</h3>
      <p class="m-sub">Slug is generated from the name if left blank.</p>
      <div class="form-grid">
        <label class="field full">Name<input id="t-name" value="${esc(row ? row.name : '')}"/></label>
        <label class="field full">Slug<input id="t-slug" value="${esc(row ? row.slug : '')}" placeholder="auto"/></label>
        <label class="field full">Description<textarea id="t-desc">${esc(row ? row.description || '' : '')}</textarea></label>
        ${isCat ? `<label class="field">Image URL<input id="t-img" value="${esc(row ? row.image_url || '' : '')}"/></label>
        <label class="field">Sort order<input id="t-sort" type="number" value="${row ? row.sort_order : 0}"/></label>` : `
        <label class="field full">Image URL<input id="t-img" value="${esc(row ? row.image_url || '' : '')}"/></label>`}
      </div>
      <div class="modal-actions"><button class="btn ghost" onclick="this.closest('.modal-backdrop').remove()">CANCEL</button>
      <button class="btn" id="t-save">${row ? 'SAVE' : 'CREATE'}</button></div>`);
    back.querySelector('#t-save').addEventListener('click', async () => {
      const body = {
        name: back.querySelector('#t-name').value.trim(),
        slug: back.querySelector('#t-slug').value.trim() || undefined,
        description: back.querySelector('#t-desc').value.trim() || null,
        image_url: back.querySelector('#t-img').value.trim() || null,
      };
      if (isCat) body.sort_order = Number(back.querySelector('#t-sort').value) || 0;
      if (!body.name) return UI.toast('Name is required', 'err');
      try {
        if (row) await API.put(`/api/admin/${kind}/${row.id}`, body);
        else await API.post(`/api/admin/${kind}`, body);
        closeModal(); UI.toast('Saved'); load();
      } catch (e) { UI.toast(e.details ? Object.values(e.details)[0] : e.message, 'err'); }
    });
  };

  document.getElementById('t-new').addEventListener('click', () => openForm(null));
  await load();
}

/* ------------------------------------------------ orders */
async function viewOrders(query) {
  setActive('orders');
  const status = query.status || ''; const q = query.q || ''; const page = Number(query.page) || 1;
  $content().innerHTML = `
    <div class="page-head"><div><h1>Orders</h1><div class="sub">Fulfilment workflow — status changes are visible to customers immediately.</div></div></div>
    <div class="panel">
      <div class="toolbar">
        <input type="search" id="o-search" placeholder="Search order number or customer…" value="${esc(q)}"/>
        <div class="seg" id="o-status">
          ${['', 'pending', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded'].map((s) =>
            `<button class="${status === s ? 'on' : ''}" data-st="${s}">${s || 'All'}</button>`).join('')}
        </div>
        <div class="spacer"></div><span class="cell-sub" id="o-count">…</span>
      </div>
      <div class="table-wrap" id="o-table"><div class="skeleton" style="height:300px"></div></div>
      <div class="pager" id="o-pager"></div>
    </div>`;

  let curQ = q; let curPage = page;
  const load = async () => {
    try {
      const params = new URLSearchParams({ status, q: curQ, page: String(curPage), limit: '12' });
      const d = await API.get(`/api/admin/orders?${params}`);
      document.getElementById('o-count').textContent = `${d.total} order${d.total === 1 ? '' : 's'}`;
      document.getElementById('o-table').innerHTML = ordersTable(d.rows);
      bindOrderRowActions();
      pager(document.getElementById('o-pager'), { page: curPage, limit: 12, total: d.total }, (n) => {
        location.hash = `#/orders?status=${status}&q=${encodeURIComponent(curQ)}&page=${n}`;
      });
    } catch (e) { UI.toast(e.message, 'err'); }
  };
  await load();

  let t;
  document.getElementById('o-search').addEventListener('input', (e) => {
    clearTimeout(t);
    t = setTimeout(() => {
      curQ = e.target.value; curPage = 1;
      history.replaceState(null, '', `#/orders?status=${status}&q=${encodeURIComponent(curQ)}`);
      load();
    }, 400);
  });
  UI.qsa('#o-status button').forEach((b) => b.addEventListener('click', () => {
    location.hash = `#/orders?status=${b.dataset.st}&q=${encodeURIComponent(q)}`;
  }));
}

/* Delivery details: guest fields from the order; GPS map + links only when the customer shared a location. */
function deliveryHtml(o) {
  const lines = [];
  if (o.customer_name) lines.push(esc(o.customer_name));
  const hasGuest = o.delivery_address || o.delivery_town || o.delivery_county;
  let html = '';
  if (hasGuest) {
    html += `<p style="font-size:13.5px;margin:0 0 8px;line-height:1.7">${esc(o.delivery_address || '')}<br/>${esc(o.delivery_town || '')}${o.delivery_county ? ', ' + esc(o.delivery_county) + ' County' : ''}${o.landmark ? `<br/><span class="cell-sub">Landmark: ${esc(o.landmark)}</span>` : ''}</p>`;
    if (o.notes) html += `<p class="cell-sub" style="margin:0 0 8px">Instructions: ${esc(o.notes)}</p>`;
  } else if (o.address) {
    html += `<p style="font-size:13.5px;margin:0 0 8px;line-height:1.7">${esc(o.address.full_name)}<br/>${esc(o.address.street)}<br/>${esc(o.address.city)} ${esc(o.address.postal_code || '')}<br/>${esc(o.address.country || '')}</p>`;
  } else {
    html += '<p class="cell-sub">No address given. Contact the customer by phone.</p>';
  }
  const lat = o.delivery_latitude, lng = o.delivery_longitude;
  if (lat != null && lng != null && o.location_source === 'gps') {
    const la = Number(lat), lo = Number(lng);
    const pad = 0.004;
    const bbox = [lo - pad, la - pad, lo + pad, la + pad].join(',');
    html += `<div class="kv"><span class="k">Location</span><span class="chip active">GPS-confirmed</span></div>
      <iframe title="Delivery map" loading="lazy" style="width:100%;height:220px;border:0;border-radius:10px;margin:8px 0" src="https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&amp;layer=mapnik&amp;marker=${la},${lo}"></iframe>
      <p style="margin:0;font-size:13px"><a href="https://www.google.com/maps?q=${la},${lo}" target="_blank" rel="noopener">Open in Google Maps</a> · <a href="https://www.google.com/maps/dir/?api=1&amp;destination=${la},${lo}" target="_blank" rel="noopener">Get directions</a></p>`;
  } else {
    html += `<div class="kv"><span class="k">Location</span><span class="chip draft">${hasGuest || o.address ? 'Manual address (no GPS)' : 'No location shared'}</span></div>`;
  }
  return html;
}

async function viewOrderDetail(id) {
  setActive('orders');
  $content().innerHTML = '<div class="skeleton" style="height:420px"></div>';
  let o;
  try { o = (await API.get(`/api/admin/orders/${id}`)).order; }
  catch (e) { $content().innerHTML = `<div class="empty"><h3>Order not found</h3></div>`; return; }

  const stepIdx = ORDER_FLOW.indexOf(o.status);
  const actions = NEXT_ACTIONS[o.status] || [];
  $content().innerHTML = `
    <div class="page-head">
      <div><h1>${esc(o.order_number)} ${statusChip(o.status)}</h1>
        <div class="sub">Placed ${new Date(o.created_at).toLocaleString()} · updated ${new Date(o.updated_at).toLocaleString()}</div></div>
      <a class="btn ghost" href="#/orders">← All orders</a>
    </div>

    ${['cancelled', 'refunded'].includes(o.status) ? '<div class="panel" style="border-color:#f0c2bc;background:#fdeeed">This order is closed. Stock was returned to inventory when it was ' + esc(o.status) + '.</div>' : ''}
    <div class="panel">
      <div class="tl">${ORDER_FLOW.map((s, i) => `<div class="tl-step ${i <= stepIdx ? 'done' : ''}">${s}</div>`).join('')}</div>
      <div class="panel-head" style="margin-top:10px">
        <h3>Update status</h3>
        <div class="ph-actions">
          ${actions.map(([st, label]) => `<button class="btn ${st === 'cancelled' || st === 'refunded' ? 'danger' : ''} sm" data-set="${st}">${label}</button>`).join('') || '<span class="chip draft">no further actions</span>'}
        </div>
      </div>
      <p class="cell-sub">Customers see the new status on their account the moment you save. Cancelling or refunding automatically restocks the items.</p>
    </div>

    <div class="detail-2" style="margin-top:16px">
      <div>
        <div class="panel"><div class="panel-head"><h3>Customer</h3></div>
          <div class="kv"><span class="k">Name</span><strong>${esc(o.customer_name)}</strong></div>
          <div class="kv"><span class="k">Email</span><span>${esc(o.customer_email)}</span></div>
          <div class="kv"><span class="k">Phone</span><span>${esc(o.customer_phone || '—')}</span></div>
          <div class="kv"><span class="k">Payment</span><span>${o.payment_status ? statusChip(o.payment_status) : '—'} ${o.payment ? `<span class="cell-sub">${esc(o.payment.provider)} · ${esc(o.payment.provider_ref || '')}</span>` : ''}</span></div>
          <div class="kv"><span class="k">Method</span><span>${esc(o.shipping_method)} delivery</span></div>
        </div>
        <div class="panel"><div class="panel-head"><h3>Delivery</h3></div>
          ${deliveryHtml(o)}
        </div>
      </div>
      <div class="panel"><div class="panel-head"><h3>Items <span class="cell-sub">— price snapshot at purchase</span></h3></div>
        <table class="data">
          <thead><tr><th>Product</th><th>Variant</th><th class="num">Qty</th><th class="num">Unit</th><th class="num">Total</th></tr></thead>
          <tbody>${o.items.map((i) => `
            <tr>
              <td><span class="cell-main">${esc(i.product_name)}</span><div class="cell-sub">${esc(i.sku || '')}</div></td>
              <td>${esc(i.size || '—')} / ${esc(i.colour || '—')}</td>
              <td class="num">${i.qty}</td>
              <td class="num">${money(i.unit_price)}</td>
              <td class="num">${money(i.line_total)}</td>
            </tr>`).join('')}</tbody>
        </table>
        <div style="margin-top:14px;max-width:320px;margin-left:auto">
          <div class="kv"><span class="k">Subtotal</span><span>${money(o.subtotal)}</span></div>
          <div class="kv"><span class="k">Shipping</span><span>${o.shipping === 0 ? 'Free' : money(o.shipping)}</span></div>
          <div class="kv"><span class="k"><strong>Total</strong></span><strong>${money(o.total)}</strong></div>
        </div>
      </div>
    </div>`;

  UI.qsa('[data-set]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      const d = await API.patch(`/api/admin/orders/${o.id}/status`, { status: b.dataset.set });
      UI.toast(`Order is now ${d.order.status}`);
      viewOrderDetail(id);
    } catch (e) { UI.toast(e.message, 'err'); b.disabled = false; }
  }));
}

/* ------------------------------------------------ customers */
async function viewCustomers(query) {
  setActive('customers');
  const q = query.q || ''; const page = Number(query.page) || 1;
  $content().innerHTML = `
    <div class="page-head"><div><h1>Customers</h1><div class="sub">Registered accounts — sensitive fields stay server-side.</div></div></div>
    <div class="panel">
      <div class="toolbar"><input type="search" id="c-search" placeholder="Search name or email…" value="${esc(q)}"/><div class="spacer"></div><span class="cell-sub" id="c-count">…</span></div>
      <div class="table-wrap" id="c-table"><div class="skeleton" style="height:260px"></div></div>
      <div class="pager" id="c-pager"></div>
    </div>`;

  let curQ = q; let curPage = page;
  const load = async () => {
    try {
    const d = await API.get(`/api/admin/customers?q=${encodeURIComponent(curQ)}&page=${curPage}&limit=12`);
    document.getElementById('c-count').textContent = `${d.total} customer${d.total === 1 ? '' : 's'}`;
    document.getElementById('c-table').innerHTML = d.rows.length ? `
      <table class="data">
        <thead><tr><th>Customer</th><th>Contact</th><th>Joined</th><th>Status</th><th></th></tr></thead>
        <tbody>${d.rows.map((u) => `
          <tr>
            <td class="cell-main">${esc(u.name)}</td>
            <td>${esc(u.email)}<div class="cell-sub">${esc(u.phone || '')}</div></td>
            <td class="cell-sub">${new Date(u.created_at).toLocaleDateString()}</td>
            <td>${statusChip(u.status)}</td>
            <td class="row-actions"><a class="icon-act" href="#/customers/${u.id}" title="View">→</a>
              <button class="icon-act" data-toggle="${u.id}" title="${u.status === 'active' ? 'Disable' : 'Enable'}">${u.status === 'active' ? '<svg class="ic" aria-hidden="true"><use href="#i-ban"/></svg>' : '<svg class="ic" aria-hidden="true"><use href="#i-check"/></svg>'}</button></td>
          </tr>`).join('')}</tbody></table>`
      : '<div class="empty"><h3>No customers found</h3></div>';
    pager(document.getElementById('c-pager'), { page: curPage, limit: 12, total: d.total }, (n) => { location.hash = `#/customers?q=${encodeURIComponent(curQ)}&page=${n}`; });

    UI.qsa('[data-toggle]').forEach((b) => b.addEventListener('click', async () => {
      const u = d.rows.find((x) => String(x.id) === b.dataset.toggle);
      try {
        await API.patch(`/api/admin/customers/${u.id}/status`, { status: u.status === 'active' ? 'disabled' : 'active' });
        UI.toast('Customer status updated'); load();
      } catch (e) { UI.toast(e.message, 'err'); }
    }));
    } catch (e) { UI.toast(e.message, 'err'); }
  };
  await load();

  let t;
  document.getElementById('c-search').addEventListener('input', (e) => {
    clearTimeout(t);
    t = setTimeout(() => {
      curQ = e.target.value; curPage = 1;
      history.replaceState(null, '', `#/customers?q=${encodeURIComponent(curQ)}`);
      load();
    }, 400);
  });
}

async function viewCustomerDetail(id) {
  setActive('customers');
  $content().innerHTML = '<div class="skeleton" style="height:340px"></div>';
  let c;
  try { c = (await API.get(`/api/admin/customers/${id}`)).customer; }
  catch (e) { $content().innerHTML = '<div class="empty"><h3>Customer not found</h3></div>'; return; }

  $content().innerHTML = `
    <div class="page-head">
      <div><h1>${esc(c.name)} ${statusChip(c.status)}</h1><div class="sub">${esc(c.email)} · joined ${new Date(c.created_at).toLocaleDateString()}</div></div>
      <div style="display:flex;gap:10px">
        <button class="btn ${c.status === 'active' ? 'danger' : ''}" id="c-toggle">${c.status === 'active' ? 'DISABLE ACCOUNT' : 'ENABLE ACCOUNT'}</button>
        <a class="btn ghost" href="#/customers">← All customers</a>
      </div>
    </div>
    <div class="detail-2">
      <div>
        <div class="panel"><div class="panel-head"><h3>Contact</h3></div>
          <div class="kv"><span class="k">Email</span><span>${esc(c.email)}</span></div>
          <div class="kv"><span class="k">Phone</span><span>${esc(c.phone || '—')}</span></div>
          <div class="kv"><span class="k">Orders</span><span>${c.orders.length}</span></div>
          <div class="kv"><span class="k">Lifetime spend</span><strong>${money(c.orders.filter((o) => o.payment_status === 'paid').reduce((s, o) => s + o.total, 0))}</strong></div>
        </div>
        <div class="panel"><div class="panel-head"><h3>Addresses</h3></div>
          ${c.addresses.length ? c.addresses.map((a) => `<div class="kv"><span class="k">${esc(a.label)}${a.is_default ? ' · default' : ''}</span><span style="text-align:right">${esc(a.full_name)}<br/>${esc(a.street)}, ${esc(a.city)}</span></div>`).join('') : '<span class="cell-sub">No saved addresses</span>'}
        </div>
      </div>
      <div class="panel"><div class="panel-head"><h3>Order history</h3></div>
        <div class="table-wrap">${ordersTable(c.orders.map((o) => ({ ...o, item_count: o.items.length })))}</div>
      </div>
    </div>`;
  bindOrderRowActions();
  document.getElementById('c-toggle').addEventListener('click', async () => {
    try {
      await API.patch(`/api/admin/customers/${c.id}/status`, { status: c.status === 'active' ? 'disabled' : 'active' });
      UI.toast('Customer status updated');
      viewCustomerDetail(id);
    } catch (e) { UI.toast(e.message, 'err'); }
  });
}

/* ------------------------------------------------ inventory */
async function viewInventory(query) {
  setActive('inventory');
  const q = query.q || ''; const low = query.low === '1'; const page = Number(query.page) || 1;
  $content().innerHTML = `
    <div class="page-head"><div><h1>Inventory</h1><div class="sub">Stock lives on product variants — the same rows checkout decrements.</div></div>
      <a class="btn ghost" href="#/inventory?movements=1"><svg class="ic" aria-hidden="true"><use href="#i-repeat"/></svg> STOCK MOVEMENTS</a></div>
    <div class="panel">
      <div class="toolbar">
        <input type="search" id="i-search" placeholder="Search SKU, product, size, colour…" value="${esc(q)}"/>
        <div class="seg" id="i-low"><button class="${!low ? 'on' : ''}" data-low="">All</button><button class="${low ? 'on' : ''}" data-low="1">Low stock only</button></div>
        <div class="spacer"></div><span class="cell-sub" id="i-count">…</span>
      </div>
      <div class="table-wrap" id="i-table"><div class="skeleton" style="height:300px"></div></div>
      <div class="pager" id="i-pager"></div>
    </div>`;

  if (query.movements === '1') { viewMovements(); return; }

  let curQ = q; let curPage = page;
  const load = async () => {
    try {
    const params = new URLSearchParams({ q: curQ, lowStock: low ? '1' : '', page: String(curPage), limit: '15' });
    const d = await API.get(`/api/admin/inventory?${params}`);
    document.getElementById('i-count').textContent = `${d.total} variant${d.total === 1 ? '' : 's'}`;
    document.getElementById('i-table').innerHTML = d.rows.length ? `
      <table class="data">
        <thead><tr><th>SKU</th><th>Product</th><th>Size</th><th>Colour</th><th class="num">Stock</th><th>Level</th><th></th></tr></thead>
        <tbody>${d.rows.map((v) => `
          <tr>
            <td class="cell-sub">${esc(v.sku)}</td>
            <td class="cell-main">${esc(v.product_name)}</td>
            <td>${esc(v.size)}</td><td>${esc(v.colour)}</td>
            <td class="num"><strong>${v.stock}</strong></td>
            <td>${v.is_low ? '<span class="chip low">low</span>' : '<span class="chip in">ok</span>'}</td>
            <td class="row-actions"><button class="icon-act" data-adj="${v.id}" title="Adjust stock"><svg class="ic" aria-hidden="true"><use href="#i-edit"/></svg></button></td>
          </tr>`).join('')}</tbody></table>`
      : '<div class="empty"><h3>No variants match</h3></div>';
    pager(document.getElementById('i-pager'), { page: curPage, limit: 15, total: d.total }, (n) => {
      location.hash = `#/inventory?q=${encodeURIComponent(curQ)}&low=${low ? '1' : ''}&page=${n}`;
    });

    UI.qsa('[data-adj]').forEach((b) => b.addEventListener('click', () => {
      const v = d.rows.find((x) => String(x.id) === b.dataset.adj);
      const back = openModal(`
        <h3>Adjust stock</h3>
        <p class="m-sub">${esc(v.product_name)} — ${esc(v.sku)} (${esc(v.size)} / ${esc(v.colour)})<br/>Current stock: <strong>${v.stock}</strong></p>
        <div class="form-grid">
          <label class="field">Set absolute stock<input id="a-stock" type="number" min="0" value="${v.stock}"/></label>
          <label class="field">Or delta (+/−)<input id="a-delta" type="number" placeholder="e.g. 10 or -3"/></label>
          <label class="field full">Reason
            <select id="a-reason"><option value="adjustment">Manual adjustment</option><option value="restock">Restock from supplier</option><option value="return">Customer return</option></select></label>
        </div>
        <div class="modal-actions"><button class="btn ghost" onclick="this.closest('.modal-backdrop').remove()">CANCEL</button>
        <button class="btn" id="a-save">SAVE</button></div>`);
      back.querySelector('#a-save').addEventListener('click', async () => {
        const deltaRaw = back.querySelector('#a-delta').value;
        const body = deltaRaw !== '' ? { delta: Number(deltaRaw), reason: back.querySelector('#a-reason').value }
          : { stock: Number(back.querySelector('#a-stock').value), reason: back.querySelector('#a-reason').value };
        try {
          await API.patch(`/api/admin/inventory/${v.id}`, body);
          closeModal(); UI.toast('Stock updated — storefront reflects it instantly'); load();
        } catch (e) { UI.toast(e.message, 'err'); }
      });
    }));
    } catch (e) { UI.toast(e.message, 'err'); }
  };
  await load();

  let t;
  document.getElementById('i-search').addEventListener('input', (e) => {
    clearTimeout(t);
    t = setTimeout(() => {
      curQ = e.target.value; curPage = 1;
      history.replaceState(null, '', `#/inventory?q=${encodeURIComponent(curQ)}&low=${low ? '1' : ''}`);
      load();
    }, 400);
  });
  UI.qsa('#i-low button').forEach((b) => b.addEventListener('click', () => {
    location.hash = `#/inventory?q=${encodeURIComponent(q)}&low=${b.dataset.low}`;
  }));
}

async function viewMovements() {
  $content().innerHTML = `
    <div class="page-head"><div><h1>Stock movements</h1><div class="sub">Append-only audit trail: every change of quantity and why.</div></div>
      <a class="btn ghost" href="#/inventory">← Inventory</a></div>
    <div class="panel"><div class="table-wrap" id="m-table"><div class="skeleton" style="height:300px"></div></div>
    <div class="pager" id="m-pager"></div></div>`;
  const load = async (page = 1) => {
    try {
      const d = await API.get(`/api/admin/inventory/movements?page=${page}&limit=20`);
      document.getElementById('m-table').innerHTML = d.rows.length ? `
        <table class="data">
          <thead><tr><th>When</th><th>Product</th><th>Change</th><th>Reason</th><th>Order</th></tr></thead>
          <tbody>${d.rows.map((m) => `
            <tr>
              <td class="cell-sub">${new Date(m.created_at).toLocaleString()}</td>
              <td><span class="cell-main">${esc(m.product_name || '—')}</span><div class="cell-sub">${esc(m.sku || '')}</div></td>
              <td><strong style="color:${m.change_qty < 0 ? 'var(--bad)' : 'var(--ok)'}">${m.change_qty > 0 ? '+' : ''}${m.change_qty}</strong></td>
              <td><span class="chip ${m.reason === 'sale' ? 'processing' : m.reason === 'cancel' || m.reason === 'return' ? 'refunded' : 'draft'}">${esc(m.reason)}</span></td>
              <td class="cell-sub">${m.order_id ? '#' + m.order_id : '—'}</td>
            </tr>`).join('')}</tbody></table>`
        : '<div class="empty">No movements yet.</div>';
      pager(document.getElementById('m-pager'), { page, limit: 20, total: d.total }, load);
    } catch (e) { UI.toast(e.message, 'err'); }
  };
  await load();
}

/* ------------------------------------------------ reports */
async function viewReports() {
  setActive('reports');
  $content().innerHTML = `
    <div class="page-head"><div><h1>Reports</h1><div class="sub">Every figure below is aggregated live from MySQL.</div></div>
      <button class="btn ghost" id="r-refresh"><svg class="ic" aria-hidden="true"><use href="#i-refresh"/></svg> REFRESH</button></div>
    <div id="rep-body"><div class="skeleton" style="height:400px"></div></div>`;

  const load = async () => {
    try {
      const d = await API.get('/api/admin/reports');
      document.getElementById('rep-body').innerHTML = `
        <div class="kpis">
          <div class="kpi"><div class="k-label"><svg class="ic" aria-hidden="true"><use href="#i-dollar"/></svg> Revenue (paid)</div><div class="k-value">${money(d.totals.revenue)}</div><div class="k-delta">across ${d.totals.orders} orders</div></div>
          <div class="kpi"><div class="k-label"><svg class="ic" aria-hidden="true"><use href="#i-cart"/></svg> Orders</div><div class="k-value">${d.totals.orders}</div><div class="k-delta ${d.totals.pending_orders ? 'bad' : ''}">${d.totals.pending_orders} still pending</div></div>
          <div class="kpi"><div class="k-label"><svg class="ic" aria-hidden="true"><use href="#i-package"/></svg> Stock value</div><div class="k-value">${money(d.inventory.stock_value)}</div><div class="k-delta">${d.inventory.total_units} units · ${d.inventory.total_variants} variants</div></div>
          <div class="kpi"><div class="k-label"><svg class="ic" aria-hidden="true"><use href="#i-alert"/></svg> Low stock</div><div class="k-value">${d.totals.low_stock}</div><div class="k-delta ${d.totals.low_stock ? 'bad' : ''}">variants at or below threshold</div></div>
        </div>
        <div class="duo">
          <div class="panel"><div class="panel-head"><h3>Sales by month</h3><span class="cell-sub">Last 12 months</span></div>${salesChart(d.sales_by_month)}</div>
          <div class="panel"><div class="panel-head"><h3>Best-selling products</h3></div>
            <div class="mini-list">${d.best_sellers.length ? d.best_sellers.map((b, i) => `
              <div class="mini-row"><span><span class="rank">${i + 1}</span>${esc(b.product_name)}</span>
              <span><strong>${b.qty}</strong> units · ${money(b.revenue)}</span></div>`).join('') : '<div class="empty">No sales yet.</div>'}</div></div>
        </div>
        <div class="panel" style="margin-top:16px">
          <div class="panel-head"><h3>Inventory report</h3><a class="btn ghost sm" href="#/inventory">Open inventory</a></div>
          <div class="table-wrap"><table class="data">
            <thead><tr><th>SKU</th><th>Product</th><th>Size / Colour</th><th class="num">Stock</th><th class="num">Unit price</th><th class="num">Value</th><th>Level</th></tr></thead>
            <tbody>${d.inventory.rows.slice(0, 25).map((v) => `
              <tr><td class="cell-sub">${esc(v.sku)}</td><td class="cell-main">${esc(v.product_name)}</td>
              <td>${esc(v.size)} / ${esc(v.colour)}</td><td class="num">${v.stock}</td>
              <td class="num">${money(v.unit_price)}</td><td class="num">${money(v.unit_price * v.stock)}</td>
              <td>${v.is_low ? '<span class="chip low">low</span>' : '<span class="chip in">ok</span>'}</td></tr>`).join('')}</tbody>
          </table></div>
        </div>`;
    } catch (e) { UI.toast(e.message, 'err'); }
  };
  document.getElementById('r-refresh').addEventListener('click', load);
  await load();
}

/* ============================================================ ROUTER */
function parseRoute() {
  const raw = location.hash.replace(/^#/, '') || '/dashboard';
  const [path, qs] = raw.split('?');
  return { parts: path.split('/').filter(Boolean), query: Object.fromEntries(new URLSearchParams(qs || '')) };
}

async function router() {
  if (!ADMIN) return;
  const { parts, query } = parseRoute();
  window.scrollTo({ top: 0 });
  try {
    switch (parts[0]) {
      case 'products':
        if (parts[1] === 'new') return viewProductForm(null);
        if (parts[1] && parts[2] === 'edit') return viewProductForm(parts[1]);
        return viewProducts(query);
      case 'orders':
        if (parts[1]) return viewOrderDetail(parts[1]);
        return viewOrders(query);
      case 'categories': return viewTaxonomy('categories');
      case 'collections': return viewTaxonomy('collections');
      case 'customers':
        if (parts[1]) return viewCustomerDetail(parts[1]);
        return viewCustomers(query);
      case 'inventory': return viewInventory(query);
      case 'reports': return viewReports();
      default: return viewDashboard();
    }
  } catch (e) {
    $content().innerHTML = `<div class="empty"><h3>Something went wrong</h3><p>${esc(e.message)}</p></div>`;
  }
}

/* ------------------------------------------------ boot + global search */
document.addEventListener('DOMContentLoaded', () => {
  const gs = document.getElementById('global-search');
  gs.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && gs.value.trim()) location.hash = `#/products?q=${encodeURIComponent(gs.value.trim())}`;
  });
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); gs.focus(); }
  });
  // refresh sidebar counters occasionally
  setInterval(async () => {
    if (!ADMIN) return;
    try {
      const d = await API.get('/api/admin/dashboard');
      document.getElementById('pill-orders').textContent = d.pending_orders || '';
      document.getElementById('pill-low').textContent = d.low_stock_count || '';
      document.getElementById('pill-products').textContent = d.total_products || '';
    } catch (_) { /* ignore */ }
  }, 30000);
  boot();
});
