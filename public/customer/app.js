'use strict';
/* ============================================================
   MY BRAND — customer website application (vanilla JavaScript)
   Hash router + views. Every piece of data comes from /api/*,
   which reads it from the real database (PostgreSQL).
   ============================================================ */

const state = {
  user: null,
  cart: { items: [], count: 0, subtotal: 0, issues: [] },
  wishlistIds: new Set(),
  paymentProvider: 'demo',
};
const $view = () => document.getElementById('view');
const esc = UI.esc;

/* ------------------------------------------------ session */
async function refreshSession() {
  try { const d = await API.get('/api/auth/me'); state.user = d.user; }
  catch (_) { state.user = null; }
  try {
    const d = await API.get('/api/cart');
    state.cart = d.cart;
    document.getElementById('bag-count').textContent = d.cart.count;
  } catch (_) { /* ignore */ }
  if (state.user) {
    try {
      const d = await API.get('/api/wishlist');
      state.wishlistIds = new Set(d.items.map((i) => i.id));
    } catch (_) { /* ignore */ }
  } else state.wishlistIds = new Set();
  renderAuthAffordance();
}

/** Open-session users are auto-created (email @mybrand.local) — no password. */
const isOpenUser = (u) => !!u && /@mybrand\.local$/.test(u.email || '');

function renderAuthAffordance() {
  const el = document.getElementById('promo-auth');
  if (state.user && !isOpenUser(state.user)) {
    el.textContent = `Hi, ${state.user.name.split(' ')[0]} — My account`;
  } else {
    el.textContent = 'My account';
  }
  el.onclick = () => { location.hash = '#/account'; };
}

/* ------------------------------------------- open session (no sign-in) ---
   The storefront has no sign-in page. Anything that needs an identity
   (wishlist, checkout, orders, account) silently requests a ready-made
   session from POST /api/auth/open-session; the server provisions a guest
   account, merges the anonymous bag and returns an httpOnly JWT cookie. */
let openSessionPromise = null;
function ensureOpenSession() {
  if (state.user) return Promise.resolve(state.user);
  if (!openSessionPromise) {
    openSessionPromise = (async () => {
      try {
        const d = await API.post('/api/auth/open-session');
        state.user = d.user;
        await refreshSession();
        UI.toast('Open session ready — no sign-in needed.');
        return state.user;
      } catch (e) {
        UI.toast(e.message, 'err');
        return null;
      } finally {
        openSessionPromise = null;
      }
    })();
  }
  return openSessionPromise;
}

/* ------------------------------------------------ utilities */
function statusChip(s) { return `<span class="status-chip st-${s}">${s}</span>`; }

function productCard(p) {
  const onSale = p.discount_price != null;
  const out = p.total_stock <= 0;
  const wished = state.wishlistIds.has(p.id);
  const bagIcon = '<svg class="bag-ic" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 8h14l-1 12H6L5 8z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/></svg>';
  return `
  <div class="card" data-slug="${esc(p.slug)}">
    <a class="imgwrap" href="#/product/${esc(p.slug)}">
      <img src="${esc(p.primary_image || '')}" alt="${esc(p.name)}" loading="lazy" />
    </a>
    <button class="wish-btn ${wished ? 'on' : ''}" data-wish="${p.id}" title="Wishlist">${wished ? '♥' : '♡'}</button>
    <a class="meta" href="#/product/${esc(p.slug)}">
      <div class="meta-row">
        <span class="name">${esc(p.name)}</span>
        <span class="price">${UI.money(p.effective_price)}${onSale ? `<span class="was">${UI.money(p.price)}</span>` : ''}</span>
      </div>
      <div class="cat">${esc(p.category_name || 'Collection')}</div>
    </a>
    ${out ? '' : `<button class="quickadd" data-quick="${p.id}" aria-label="Add ${esc(p.name)} to cart">${bagIcon}<span>Add to cart</span></button>`}
  </div>`;
}

function bindCardActions(root) {
  UI.qsa('[data-wish]', root).forEach((btn) => btn.addEventListener('click', async (e) => {
    e.preventDefault(); e.stopPropagation();
    if (!(await ensureOpenSession())) return;
    const id = Number(btn.dataset.wish);
    try {
      if (state.wishlistIds.has(id)) {
        const d = await API.del(`/api/wishlist/items/${id}`);
        state.wishlistIds = new Set(d.items.map((i) => i.id));
        UI.toast('Removed from wishlist');
      } else {
        const d = await API.post('/api/wishlist/items', { productId: id });
        state.wishlistIds = new Set(d.items.map((i) => i.id));
        UI.toast('Saved to wishlist ♥');
      }
      btn.classList.toggle('on', state.wishlistIds.has(id));
      btn.textContent = state.wishlistIds.has(id) ? '♥' : '♡';
    } catch (e) { UI.toast(e.message, 'err'); }
  }));
  UI.qsa('[data-quick]', root).forEach((btn) => btn.addEventListener('click', async (e) => {
    e.preventDefault(); e.stopPropagation();
    const id = Number(btn.dataset.quick);
    try {
      const slug = btn.closest('[data-slug]').dataset.slug;
      const d = await API.get(`/api/products/${slug}`);
      const v = d.product.variants.find((x) => x.stock > 0);
      if (!v) return UI.toast('Out of stock', 'err');
      const c = await API.post('/api/cart/items', { variantId: v.id, qty: 1 });
      state.cart = c.cart;
      document.getElementById('bag-count').textContent = c.cart.count;
      UI.toast(`Added — ${d.product.name} (${v.size} / ${v.colour})`);
    } catch (err) { UI.toast(err.message, 'err'); }
  }));
}

function skeletonGrid(n = 8) {
  return `<div class="grid">${Array.from({ length: n }, () => '<div class="card"><div class="imgwrap skeleton"></div><div class="meta"><div class="skeleton" style="height:14px;width:70%"></div></div></div>').join('')}</div>`;
}

/* ============================================================ VIEWS */

/* -------------------------------------------------- home */
async function viewHome() {
  const cats = [
    { name: 'Shirts', q: 'shirt', img: '/img/gen/cat-shirts.jpg' },
    { name: 'T-Shirts', q: 't-shirt', img: '/img/gen/cat-tshirts.jpg' },
    { name: 'Jeans', q: 'jeans', img: '/img/gen/cat-jeans.jpg' },
    { name: 'Dresses', q: 'dress', img: '/img/gen/cat-dresses.jpg' },
    { name: 'Jackets', q: 'jacket', img: '/img/gen/cat-jackets.jpg' },
    { name: 'Accessories', q: '', cat: 'accessories', img: '/img/gen/cat-accessories.jpg' },
  ];
  const catHref = (c) => c.cat ? `#/shop?category=${c.cat}` : `#/shop?q=${encodeURIComponent(c.q)}`;

  $view().innerHTML = `
    <section class="hero hero-home">
      <div id="hero-slides">
        <div class="hero-slide active">
          <img class="hero-bg" src="/img/gen/hero-men.jpg" alt="New collection" />
          <div class="hero-copy">
            <div class="hero-kicker">New Collection</div>
            <h1>Dress<br/>Better. Live<br/>Better.</h1>
            <p>Timeless styles. Premium fabrics. Made for every you.</p>
            <a class="btn btn-dark" href="#/shop?sort=newest&new=1">SHOP NEW ARRIVALS</a>
          </div>
        </div>
      </div>
      <ol class="hero-steps" id="hero-dots" aria-label="Choose product"></ol>
    </section>

    <section class="section cat-section">
      <div class="section-title"><small>TOP CATEGORIES</small><h2>Shop By Category</h2></div>
      <div class="cat-circles">
        ${cats.map((c) => `<a class="cat-circle" href="${catHref(c)}"><span class="ring"><img src="${c.img}" alt="${esc(c.name)}" loading="lazy"/></span><span class="cc-label">${esc(c.name)}</span></a>`).join('')}
      </div>
    </section>

    <section class="section">
      <div class="section-title"><small>ALL PRODUCTS</small></div>
      <div id="best-grid">${skeletonGrid(8)}</div>
      <div class="more-wrap" id="more-wrap" hidden><button class="btn btn-dark" id="more-btn" type="button">MORE</button></div>
    </section>

    <section class="features-row">
      <div class="feat"><span class="feat-ic">◆</span><div><strong>PREMIUM QUALITY</strong><p>Finest fabrics, crafted for comfort</p></div></div>
      <div class="feat"><span class="feat-ic">↺</span><div><strong>EASY RETURNS</strong><p>Simple returns within 7 days</p></div></div>
      <div class="feat"><span class="feat-ic">▣</span><div><strong>SECURE PAYMENTS</strong><p>100% secure payment gateway</p></div></div>
      <div class="feat"><span class="feat-ic">☏</span><div><strong>CUSTOMER SUPPORT</strong><p>We're here to help you anytime</p></div></div>
    </section>`;

  try {
    const b = await API.get('/api/products?limit=60');
    document.getElementById('best-grid').innerHTML = b.rows.length
      ? `<div class="grid">${b.rows.map(productCard).join('')}</div>`
      : '<div class="empty">No products yet.</div>';
    bindCardActions($view());
    UI.bindImgFallbacks($view());
    setupHomeRows();
    buildHero(b.rows);
  } catch (e) { UI.toast(e.message, 'err'); }
}

/* Home hero: a slideshow of products. Each slide stays for 5 seconds, then crossfades to the next. */
const HERO_MS = 5000;
const heroState = { idx: 0, count: 0, timer: null };
function showHeroSlide(i) {
  const box = document.getElementById('hero-slides');
  const dots = document.getElementById('hero-dots');
  if (!box) return;
  [...box.children].forEach((el, k) => el.classList.toggle('active', k === i));
  if (dots) [...dots.children].forEach((el, k) => el.classList.toggle('active', k === i));
}
function startHeroTimer() {
  clearInterval(heroState.timer);
  heroState.timer = setInterval(() => {
    if (!document.getElementById('hero-slides')) { clearInterval(heroState.timer); return; }
    heroState.idx = (heroState.idx + 1) % heroState.count;
    showHeroSlide(heroState.idx);
  }, HERO_MS);
}
function buildHero(products) {
  const box = document.getElementById('hero-slides');
  const dots = document.getElementById('hero-dots');
  if (!box || !dots || !products.length) return;
  clearInterval(heroState.timer);
  box.innerHTML = products.map((p, i) => `
    <div class="hero-slide is-product${i === 0 ? ' active' : ''}">
      <img class="hero-bg" src="/img/cutout/${esc(p.slug)}.png" alt="${esc(p.name)}" onerror="this.onerror=null;this.src='${esc(p.primary_image || '')}'" />
      <div class="hero-copy">
        <div class="hero-kicker">${esc(p.category_name || 'New Collection')}</div>
        <h1>${esc(p.name)}</h1>
        <p>${UI.money(p.effective_price)}</p>
        <a class="btn btn-dark" href="#/product/${esc(p.slug)}">SHOP NOW</a>
      </div>
    </div>`).join('');
  dots.innerHTML = products.map((_, i) => `<li><button type="button" data-go="${i}" aria-label="Show product ${i + 1}"></button></li>`).join('');
  dots.onclick = (e) => {
    const b = e.target.closest('[data-go]');
    if (!b) return;
    heroState.idx = Number(b.dataset.go);
    showHeroSlide(heroState.idx);
    startHeroTimer();
  };
  heroState.count = products.length;
  heroState.idx = 0;
  showHeroSlide(0);
  startHeroTimer();
}

/* Home product grid: show two rows, then MORE reveals the rest. */
const homeRows = { expanded: false, bound: false };
function applyHomeRows() {
  const grid = document.querySelector('#best-grid .grid');
  const wrap = document.getElementById('more-wrap');
  if (!grid || !wrap) return;
  const cards = [...grid.children];
  const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length || 1;
  const limit = cols * 2;
  cards.forEach((c, i) => { c.hidden = !homeRows.expanded && i >= limit; });
  wrap.hidden = homeRows.expanded || cards.length <= limit;
}
function setupHomeRows() {
  homeRows.expanded = false;
  applyHomeRows();
  if (!homeRows.bound) {
    homeRows.bound = true;
    window.addEventListener('resize', () => applyHomeRows());
    document.addEventListener('click', (e) => {
      if (e.target && e.target.id === 'more-btn') { homeRows.expanded = true; applyHomeRows(); }
    });
  }
}

/* -------------------------------------------------- shop */
const ALL_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'UK 7', 'UK 8', 'UK 9', 'UK 10', 'UK 11', 'One Size'];
const ALL_COLOURS = ['Black', 'White', 'Ivory', 'Ecru', 'Camel', 'Charcoal', 'Navy', 'Stone', 'Blush', 'Terracotta', 'Sage', 'Indigo', 'Tan', 'Tortoise', 'Washed Black'];

async function viewShop(query) {
  const q = {
    q: query.q || '', category: query.category || '', minPrice: query.minPrice || '',
    maxPrice: query.maxPrice || '', size: query.size || '', colour: query.colour || '',
    inStock: query.inStock || '', sort: query.sort || 'newest', page: query.page || 1,
    new: query.new || '', featured: query.featured || '', collection: query.collection || '',
  };
  $view().innerHTML = `
    <div class="shop-layout">
      <section>
        <div class="results-bar">
          <div id="result-count" style="color:var(--stone);font-size:13.5px">Loading…</div>
          <select id="f-sort">
            <option value="newest" ${q.sort === 'newest' ? 'selected' : ''}>Sort: Newest</option>
            <option value="price_asc" ${q.sort === 'price_asc' ? 'selected' : ''}>Price: Low to High</option>
            <option value="price_desc" ${q.sort === 'price_desc' ? 'selected' : ''}>Price: High to Low</option>
            <option value="name" ${q.sort === 'name' ? 'selected' : ''}>Name: A–Z</option>
          </select>
        </div>
        <div class="chip-row" id="chip-row"></div>
        <div id="results">${skeletonGrid(8)}</div>
        <div class="pager" id="pager"></div>
      </section>
    </div>`;

  const push = (next) => {
    const qs = Object.entries(next).filter(([, v]) => v !== '' && v != null).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
    location.hash = `#/shop${qs ? '?' + qs : ''}`;
  };
  document.getElementById('f-sort').addEventListener('change', (e) => push({ ...q, sort: e.target.value, page: 1 }));

  // active filter chips
  const chips = [];
  if (q.q) chips.push({ k: 'q', label: `Search: “${q.q}”` });
  if (q.category) chips.push({ k: 'category', label: `Category: ${q.category}` });
  if (q.minPrice) chips.push({ k: 'minPrice', label: `Min KSh ${q.minPrice}` });
  if (q.maxPrice) chips.push({ k: 'maxPrice', label: `Max KSh ${q.maxPrice}` });
  q.size.split(',').filter(Boolean).forEach((s) => chips.push({ k: 'size', val: s, label: `Size ${s}` }));
  q.colour.split(',').filter(Boolean).forEach((c) => chips.push({ k: 'colour', val: c, label: c }));
  if (q.inStock) chips.push({ k: 'inStock', label: 'In stock' });
  if (q.new) chips.push({ k: 'new', label: 'New arrivals' });
  if (q.featured) chips.push({ k: 'featured', label: 'Featured' });
  document.getElementById('chip-row').innerHTML = chips.map((c) =>
    `<button class="chip on" data-chip="${esc(c.k)}" data-val="${esc(c.val || '')}">${esc(c.label)} ×</button>`).join('');
  UI.qsa('[data-chip]').forEach((b) => b.addEventListener('click', () => {
    const next = { ...q };
    const k = b.dataset.chip;
    if ((k === 'size' || k === 'colour') && b.dataset.val) {
      next[k] = next[k].split(',').filter((x) => x && x !== b.dataset.val).join(',');
    } else next[k] = '';
    push(next);
  }));

  // results
  try {
    const params = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== '' && v != null));
    const d = await API.get(`/api/products?${params}`);
    document.getElementById('result-count').textContent = `${d.total} product${d.total === 1 ? '' : 's'}`;
    document.getElementById('results').innerHTML = d.rows.length
      ? `<div class="grid">${d.rows.map(productCard).join('')}</div>`
      : `<div class="empty"><h3>No products match</h3><p>Try removing some filters.</p></div>`;
    const pages = Math.max(1, Math.ceil(d.total / d.limit));
    document.getElementById('pager').innerHTML = pages > 1
      ? Array.from({ length: pages }, (_, i) => `<button class="${Number(q.page) === i + 1 ? 'on' : ''}" data-page="${i + 1}">${i + 1}</button>`).join('')
      : '';
    UI.qsa('[data-page]').forEach((b) => b.addEventListener('click', () => push({ ...q, page: b.dataset.page })));
    bindCardActions($view());
    UI.bindImgFallbacks($view());
  } catch (e) {
    document.getElementById('results').innerHTML = `<div class="empty"><h3>Could not load products</h3><p>${esc(e.message)}</p></div>`;
  }
}

/* -------------------------------------------------- product detail */
async function viewProduct(slug) {
  $view().innerHTML = `<div class="page"><div class="skeleton" style="height:520px"></div></div>`;
  let d;
  try { d = await API.get(`/api/products/${slug}`); }
  catch (e) {
    $view().innerHTML = `<div class="page empty"><h3>Product not found</h3><p>${esc(e.message)}</p><a class="btn" href="#/shop">BACK TO SHOP</a></div>`;
    return;
  }
  const p = d.product;
  const sel = { colour: p.colours[0], size: null, qty: 1, img: 0 };
  const variantFor = () => p.variants.find((v) => v.colour === sel.colour && v.size === sel.size);
  const sizesFor = () => [...new Set(p.variants.filter((v) => v.colour === sel.colour).map((v) => v.size))];
  const onSale = p.discount_price != null;

  const render = () => {
    const v = variantFor();
    const stockLine = !sel.size
      ? '<div class="stock-line">Select a size</div>'
      : v.stock === 0 ? '<div class="stock-line out">Out of stock</div>'
      : v.stock <= (v.low_stock_threshold || 5) ? `<div class="stock-line low">Only ${v.stock} left — low stock</div>`
      : `<div class="stock-line ok">In stock — ${v.stock} available</div>`;

    $view().innerHTML = `
      <div class="pdp">
        <div class="pdp-gallery">
          <div class="main-img"><img src="${esc((p.images[sel.img] || {}).url || p.primary_image || '')}" alt="${esc(p.name)}"/></div>
          <div class="thumbs">${p.images.map((im, i) => `
            <button class="${i === sel.img ? 'on' : ''}" data-img="${i}"><img src="${esc(im.url)}" alt="${esc(p.name)} view ${i + 1}"/></button>`).join('')}
          </div>
        </div>
        <div class="pdp-info">
          <div class="crumb"><a href="#/shop">Shop</a> / <a href="#/shop?category=${esc(p.category_slug || '')}">${esc(p.category_name || '')}</a></div>
          <h1>${esc(p.name)}</h1>
          <div class="rating">★★★★★ ${Number(p.rating).toFixed(1)} · ${p.review_count} reviews</div>
          <div class="pdp-price">${UI.money(p.effective_price)}${onSale ? `<span class="was">${UI.money(p.price)}</span><span class="off">SAVE ${Math.round((1 - p.effective_price / p.price) * 100)}%</span>` : ''}</div>

          <div class="opt-label">COLOUR — <span>${esc(sel.colour || '')}</span></div>
          <div class="swatches">${p.colours.map((c) => `
            <button class="swatch ${c === sel.colour ? 'on' : ''}" data-colour="${esc(c)}">${esc(c)}</button>`).join('')}</div>

          <div class="opt-label">SIZE — <span>${esc(sel.size || 'select')}</span></div>
          <div class="swatches">${sizesFor().map((s) => {
            const sv = p.variants.find((x) => x.colour === sel.colour && x.size === s);
            return `<button class="swatch ${s === sel.size ? 'on' : ''}" data-size="${esc(s)}" ${sv.stock === 0 ? 'disabled' : ''}>${esc(s)}</button>`;
          }).join('')}</div>

          ${stockLine}

          <div class="qty-row">
            <span class="opt-label" style="margin:0">QTY</span>
            <div class="qty">
              <button data-q="-1">−</button><input id="pdp-qty" value="${sel.qty}" readonly/><button data-q="1">+</button>
            </div>
          </div>

          <div class="pdp-actions">
            <button class="btn btn-dark" id="add-bag" ${!sel.size || v.stock === 0 ? 'disabled' : ''}>${v && v.stock === 0 ? 'OUT OF STOCK' : 'ADD TO BAG'}</button>
            <button class="btn" id="add-wish">${state.wishlistIds.has(p.id) ? '♥ SAVED' : '♡ WISHLIST'}</button>
          </div>

          <div class="trust-row"><span><svg class="ic" aria-hidden="true"><use href="#i-truck"/></svg> Free shipping over $150</span><span><svg class="ic" aria-hidden="true"><use href="#i-returns"/></svg> 30-day returns</span><span><svg class="ic" aria-hidden="true"><use href="#i-lock"/></svg> Secure checkout</span></div>

          <div class="desc"><strong style="letter-spacing:.1em;font-size:12px">DESCRIPTION</strong><br/>${esc(p.description || '')}</div>
        </div>
      </div>

      <section class="section">
        <div class="section-head"><h2>You may also like</h2></div>
        <div class="grid">${(p.related || []).map(productCard).join('')}</div>
      </section>`;

    UI.qsa('[data-img]').forEach((b) => b.addEventListener('click', () => { sel.img = Number(b.dataset.img); render(); }));
    UI.qsa('[data-colour]').forEach((b) => b.addEventListener('click', () => {
      sel.colour = b.dataset.colour;
      if (!sizesFor().includes(sel.size)) sel.size = null;
      render();
    }));
    UI.qsa('[data-size]').forEach((b) => b.addEventListener('click', () => { sel.size = b.dataset.size; render(); }));
    UI.qsa('[data-q]').forEach((b) => b.addEventListener('click', () => {
      const v2 = variantFor();
      const max = Math.min(10, v2 ? v2.stock : 10);
      sel.qty = Math.max(1, Math.min(max || 1, sel.qty + Number(b.dataset.q)));
      render();
    }));
    const addBtn = document.getElementById('add-bag');
    if (addBtn) addBtn.addEventListener('click', async () => {
      if (!sel.size) return UI.toast('Please select a size', 'err');
      try {
        const c = await API.post('/api/cart/items', { variantId: variantFor().id, qty: sel.qty });
        state.cart = c.cart;
        document.getElementById('bag-count').textContent = c.cart.count;
        UI.toast(`Added to bag — ${p.name}`);
      } catch (e) { UI.toast(e.message, 'err'); }
    });
    document.getElementById('add-wish').addEventListener('click', async () => {
      if (!(await ensureOpenSession())) return;
      try {
        if (state.wishlistIds.has(p.id)) {
          const d2 = await API.del(`/api/wishlist/items/${p.id}`);
          state.wishlistIds = new Set(d2.items.map((i) => i.id));
        } else {
          const d2 = await API.post('/api/wishlist/items', { productId: p.id });
          state.wishlistIds = new Set(d2.items.map((i) => i.id));
        }
        render();
      } catch (e) { UI.toast(e.message, 'err'); }
    });
    bindCardActions($view());
    UI.bindImgFallbacks($view());
  };
  render();
}

/* -------------------------------------------------- bag */
async function viewBag() {
  $view().innerHTML = `<div class="page"><h1>Shopping Bag</h1>${skeletonGrid(2)}</div>`;
  let cart;
  try { cart = (await API.get('/api/cart')).cart; } catch (e) {
    $view().innerHTML = `<div class="page empty"><h3>Could not load bag</h3><p>${esc(e.message)}</p></div>`; return;
  }
  state.cart = cart;
  document.getElementById('bag-count').textContent = cart.count;

  if (!cart.items.length) {
    $view().innerHTML = `<div class="page empty"><h3>Your bag is empty</h3><p>Discover the new collection.</p><a class="btn btn-dark" href="#/shop">START SHOPPING</a></div>`;
    return;
  }
  const shipping = cart.subtotal >= 150 ? 0 : 9.95;
  $view().innerHTML = `
    <div class="page">
      <h1>Shopping Bag <span style="font-size:15px;color:var(--stone);font-family:var(--font-sans)">(${cart.count} item${cart.count === 1 ? '' : 's'})</span></h1>
      ${cart.issues.length ? `<div class="notice err">${cart.issues.map(esc).join('<br/>')}</div>` : ''}
      <div class="bag-layout">
        <div id="bag-lines">
          ${cart.items.map((i) => `
            <div class="line-item" data-vid="${i.variant_id}">
              <a class="thumb" href="#/product/${esc(i.product_slug)}"><img src="${esc(i.image || '')}" alt="${esc(i.product_name)}"/></a>
              <div>
                <a class="li-name" href="#/product/${esc(i.product_slug)}">${esc(i.product_name)}</a>
                <div class="li-var">${esc(i.size)} / ${esc(i.colour)} · ${esc(i.sku)}</div>
                <div class="li-stock ${i.available ? 'ok' : 'bad'}">${i.available ? (i.stock <= 5 ? `Only ${i.stock} left` : 'In stock') : 'Unavailable — adjust quantity'}</div>
                <div class="li-actions">
                  <span class="qty">
                    <button data-dec>−</button><input value="${i.qty}" readonly/><button data-inc>+</button>
                  </span>
                  <button class="link-btn" data-remove>Remove</button>
                  <button class="link-btn" data-move>Move to wishlist</button>
                </div>
              </div>
              <div class="li-price">${UI.money(i.line_total)}<br/><small style="color:var(--stone)">${UI.money(i.unit_price)} each</small></div>
            </div>`).join('')}
        </div>
        <aside class="summary-card">
          <h3>Order Summary</h3>
          <div class="sum-row"><span>Subtotal</span><span>${UI.money(cart.subtotal)}</span></div>
          <div class="sum-row"><span>Shipping</span><span>${shipping === 0 ? '<span class="free">Free</span>' : UI.money(shipping)}</span></div>
          <div class="sum-row total"><span>Total</span><span>${UI.money(cart.subtotal + shipping)}</span></div>
          <p style="font-size:12px;color:var(--stone)">${cart.subtotal >= 150 ? 'You qualify for complimentary shipping.' : `Add ${UI.money(150 - cart.subtotal)} more for free shipping.`}</p>
          <a class="btn btn-dark btn-block" href="#/checkout" style="margin-top:8px">PROCEED TO CHECKOUT</a>
          <a class="btn btn-block btn-sm" href="#/shop" style="margin-top:10px">CONTINUE SHOPPING</a>
        </aside>
      </div>
    </div>`;

  const mutate = async (fn) => {
    try {
      const c = await fn();
      state.cart = c.cart;
      document.getElementById('bag-count').textContent = c.cart.count;
      viewBag();
    } catch (e) { UI.toast(e.message, 'err'); viewBag(); }
  };
  UI.qsa('.line-item').forEach((row) => {
    const vid = row.dataset.vid;
    const item = cart.items.find((x) => String(x.variant_id) === vid);
    row.querySelector('[data-inc]').addEventListener('click', () => mutate(() => API.patch(`/api/cart/items/${vid}`, { qty: item.qty + 1 })));
    row.querySelector('[data-dec]').addEventListener('click', () => mutate(() => API.patch(`/api/cart/items/${vid}`, { qty: item.qty - 1 })));
    row.querySelector('[data-remove]').addEventListener('click', () => mutate(() => API.del(`/api/cart/items/${vid}`)));
    row.querySelector('[data-move]').addEventListener('click', async () => {
      if (!(await ensureOpenSession())) return;
      try {
        await API.post('/api/wishlist/items', { productId: item.product_id });
        state.wishlistIds.add(item.product_id);
        await mutate(() => API.del(`/api/cart/items/${vid}`));
        UI.toast('Moved to wishlist');
      } catch (e) { UI.toast(e.message, 'err'); }
    });
  });
  UI.bindImgFallbacks($view());
}

/* -------------------------------------------------- wishlist */
async function viewWishlist() {
  if (!(await ensureOpenSession())) { $view().innerHTML = '<div class="page empty"><h3>Could not start your session</h3></div>'; return; }
  $view().innerHTML = `<div class="page"><h1>Wishlist</h1>${skeletonGrid(4)}</div>`;
  try {
    const d = await API.get('/api/wishlist');
    if (!d.items.length) {
      $view().innerHTML = '<div class="page empty"><h3>Your wishlist is empty</h3><p>Tap ♡ on any product to save it.</p><a class="btn btn-dark" href="#/shop">BROWSE PRODUCTS</a></div>';
      return;
    }
    $view().innerHTML = `<div class="page"><h1>Wishlist</h1><div class="grid">${d.items.map(productCard).join('')}</div></div>`;
    bindCardActions($view());
    UI.bindImgFallbacks($view());
  } catch (e) { $view().innerHTML = `<div class="page empty"><h3>${esc(e.message)}</h3></div>`; }
}

/* -------------------------------------------------- checkout */
async function viewCheckout() {
  if (!(await ensureOpenSession())) { $view().innerHTML = '<div class="page empty"><h3>Could not start your session</h3></div>'; return; }
  $view().innerHTML = '<div class="page"><h1>Checkout</h1><div class="skeleton" style="height:360px"></div></div>';
  let s;
  try { s = await API.get('/api/checkout/summary'); }
  catch (e) { $view().innerHTML = `<div class="page empty"><h3>${esc(e.message)}</h3></div>`; return; }
  if (!s.cart.items.length) { location.hash = '#/bag'; return; }

  const chosen = { addressId: s.addresses.find((a) => a.is_default) ? s.addresses.find((a) => a.is_default).id : (s.addresses[0] || {}).id, ship: 'standard', simulate: 'success', showNew: !s.addresses.length };
  const render = () => {
    const opt = s.shipping_options.find((o) => o.code === chosen.ship);
    const total = s.cart.subtotal + opt.cost;
    $view().innerHTML = `
      <div class="page">
        <h1>Checkout</h1>
        <div class="checkout-layout">
          <div>
            <div class="panel">
              <h3>1 · Delivery address</h3>
              <div id="addr-list">
                ${s.addresses.map((a) => `
                  <label class="addr-card ${a.id === chosen.addressId ? 'on' : ''}">
                    <input type="radio" name="addr" value="${a.id}" ${a.id === chosen.addressId ? 'checked' : ''}/>
                    <span><strong>${esc(a.label || 'Address')}</strong> — ${esc(a.full_name)}<br/>
                    ${esc(a.street)}, ${esc(a.city)} ${esc(a.postal_code)} ${esc(a.country)}<br/>${esc(a.phone || '')}</span>
                  </label>`).join('') || '<p style="color:var(--stone);font-size:13.5px">No saved addresses yet — add one below.</p>'}
              </div>
              <button class="link-btn" id="toggle-new" style="margin-top:8px">${chosen.showNew ? '— Hide form' : '+ Add a new address'}</button>
              <form id="new-addr" class="form-grid" style="margin-top:14px;${chosen.showNew ? '' : 'display:none'}">
                <label class="field full">Full name<input name="full_name" required value="${esc(state.user.name)}"/></label>
                <label class="field full">Street address<input name="street" required placeholder="House number, street"/></label>
                <label class="field">City<input name="city" required/></label>
                <label class="field">State / County<input name="state"/></label>
                <label class="field">Postal code<input name="postal_code"/></label>
                <label class="field">Country<input name="country" required/></label>
                <label class="field">Phone<input name="phone"/></label>
                <label class="field full">Label
                  <select name="label"><option>Home</option><option>Work</option><option>Other</option></select>
                </label>
                <button class="btn btn-sm full" type="submit" style="grid-column:1/-1">SAVE ADDRESS</button>
              </form>
            </div>

            <div class="panel">
              <h3>2 · Shipping method</h3>
              ${s.shipping_options.map((o) => `
                <label class="ship-opt ${o.code === chosen.ship ? 'on' : ''}">
                  <span><input type="radio" name="ship" value="${o.code}" ${o.code === chosen.ship ? 'checked' : ''}/> ${esc(o.label)}</span>
                  <strong>${o.cost === 0 ? 'Free' : UI.money(o.cost)}</strong>
                </label>`).join('')}
            </div>

            <div class="panel">
              <h3>3 · Payment</h3>
              ${s.payment_provider === 'demo' ? `
                <div class="pay-box">
                  <strong>DEMO PAYMENT PROVIDER</strong> — no real money moves. Choose an outcome to simulate:
                  <label style="margin-top:8px"><input type="radio" name="sim" value="success" ${chosen.simulate === 'success' ? 'checked' : ''}/> Simulate approved payment</label>
                  <label><input type="radio" name="sim" value="pending" ${chosen.simulate === 'pending' ? 'checked' : ''}/> Simulate pending payment</label>
                  <label><input type="radio" name="sim" value="failure" ${chosen.simulate === 'failure' ? 'checked' : ''}/> Simulate declined card (order auto-cancels &amp; bag is restored)</label>
                </div>` : '<div class="pay-box">You will be charged securely when you place the order.</div>'}
            </div>
          </div>

          <aside class="summary-card">
            <h3>Order Summary</h3>
            ${s.cart.items.map((i) => `<div class="sum-row" style="font-size:13px"><span>${esc(i.product_name)} <small style="color:var(--stone)">× ${i.qty}</small></span><span>${UI.money(i.line_total)}</span></div>`).join('')}
            <div class="sum-row" style="border-top:1px solid #ddd6cc;margin-top:8px;padding-top:12px"><span>Subtotal</span><span>${UI.money(s.cart.subtotal)}</span></div>
            <div class="sum-row"><span>Shipping</span><span>${opt.cost === 0 ? '<span class="free">Free</span>' : UI.money(opt.cost)}</span></div>
            <div class="sum-row total"><span>Total</span><span>${UI.money(total)}</span></div>
            <button class="btn btn-dark btn-block" id="place-order" style="margin-top:12px">PLACE ORDER</button>
            <p style="font-size:11.5px;color:var(--stone);margin-bottom:0">Prices and stock are re-validated on the server before the order is created.</p>
          </aside>
        </div>
      </div>`;

    UI.qsa('input[name="addr"]').forEach((i) => i.addEventListener('change', () => { chosen.addressId = Number(i.value); chosen.showNew = false; render(); }));
    UI.qsa('input[name="ship"]').forEach((i) => i.addEventListener('change', () => { chosen.ship = i.value; render(); }));
    UI.qsa('input[name="sim"]').forEach((i) => i.addEventListener('change', () => { chosen.simulate = i.value; }));
    document.getElementById('toggle-new').addEventListener('click', () => { chosen.showNew = !chosen.showNew; render(); });

    document.getElementById('new-addr').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const d = await API.post('/api/addresses', Object.fromEntries(new FormData(e.target).entries()));
        s.addresses.push(d.address);
        chosen.addressId = d.address.id;
        chosen.showNew = false;
        UI.toast('Address saved');
        render();
      } catch (err) { UI.toast(err.details ? Object.values(err.details)[0] : err.message, 'err'); }
    });

    document.getElementById('place-order').addEventListener('click', async (ev) => {
      const btn = ev.target;
      if (!chosen.addressId) return UI.toast('Please add a delivery address first', 'err');
      btn.disabled = true; btn.textContent = 'PLACING ORDER…';
      try {
        const d = await API.post('/api/checkout', {
          addressId: chosen.addressId, shippingMethod: chosen.ship, payment: { simulate: chosen.simulate },
        });
        if (d.ok) viewOrderDone(d);
        else viewOrderDone(d); // failed → shown with explanation + restock notice
      } catch (err) {
        UI.toast(err.message, 'err');
        btn.disabled = false; btn.textContent = 'PLACE ORDER';
        if (err.status === 409) viewBag();
      }
    });
  };
  render();
}

async function viewOrderDone(d) {
  await refreshSession();
  const o = d.order;
  const failed = !d.ok;
  $view().innerHTML = `
    <div class="page" style="max-width:760px">
      <div class="panel" style="text-align:center;padding:44px 30px">
        <div class="ic-lg">${failed ? '<svg class="ic" aria-hidden="true"><use href="#i-alert"/></svg>' : '<svg class="ic" aria-hidden="true"><use href="#i-check-circle"/></svg>'}</div>
        <h1 style="margin-bottom:6px">${failed ? 'Payment unsuccessful' : 'Thank you for your order!'}</h1>
        <p style="color:var(--stone)">
          Order <strong style="color:var(--ink)">${esc(o.order_number)}</strong><br/>
          ${failed
            ? 'Your card was declined (simulated). The order was cancelled, stock was returned to the catalogue and your bag was restored — you can try again.'
            : `Payment status: <strong style="color:var(--ink)">${esc(o.payment_status)}</strong> — ${esc(d.payment_message || 'processsing via demo provider')}.`}
        </p>
        <div class="sum-row" style="max-width:340px;margin:18px auto"><span>Total</span><strong>${UI.money(o.total)}</strong></div>
        <div class="hero-ctas" style="justify-content:center">
          <a class="btn btn-dark" href="#/orders">TRACK MY ORDER</a>
          <a class="btn" href="#/shop">CONTINUE SHOPPING</a>
        </div>
      </div>
    </div>`;
}

/* -------------------------------------------------- orders (customer) */
const ORDER_STEPS = ['pending', 'processing', 'shipped', 'delivered'];

function trackPanelHtml() {
  return `<div class="panel track-panel" style="margin-top:34px">
      <h3>Track an order</h3>
      <p class="track-sub">Enter the order number from your confirmation email and the email address used at checkout.</p>
      <form id="track-form" class="track-form">
        <input name="orderNumber" placeholder="Order number" autocomplete="off" required />
        <input name="email" type="email" placeholder="Email used at checkout" autocomplete="email" required />
        <button class="btn btn-dark" type="submit">TRACK</button>
      </form>
      <div id="track-result"></div>
    </div>`;
}

function bindTrackForm() {
  const form = document.getElementById('track-form');
  if (!form) return;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const out = document.getElementById('track-result');
    out.innerHTML = '<div class="skeleton" style="height:90px;margin-top:16px"></div>';
    try {
      const d = await API.get(`/api/orders/track?${new URLSearchParams({ orderNumber: fd.get('orderNumber'), email: fd.get('email') })}`);
      const o = d.order;
      out.innerHTML = `<div class="track-result">
        <div class="oc-top"><span class="oc-no">${esc(o.order_number)}</span><span>${new Date(o.created_at).toLocaleDateString()}</span><span>${UI.money(o.total)}</span><span>${statusChip(o.status)} ${o.payment_status === 'paid' ? statusChip('paid') : ''}</span></div>
        <div style="margin-top:10px;font-size:13.5px;color:#444">${o.items.map((i) => esc(i.product_name) + ` × ${i.qty}`).join(' · ')}</div>
      </div>`;
    } catch (err) {
      out.innerHTML = `<p class="form-error" style="margin-top:14px">${esc(err.message)}</p>`;
    }
  });
}

async function viewOrders() {
  if (!(await ensureOpenSession())) { $view().innerHTML = '<div class="page empty"><h3>Could not start your session</h3></div>'; return; }
  $view().innerHTML = '<div class="page"><h1>My Orders</h1><div class="skeleton" style="height:220px"></div></div>';
  let listHtml;
  try {
    const d = await API.get('/api/orders/my');
    if (!d.rows.length) {
      listHtml = '<div class="empty"><h3>No orders yet</h3><p>When you place an order it will appear here with live tracking.</p><a class="btn btn-dark" href="#/shop">START SHOPPING</a></div>';
    } else {
      listHtml = d.rows.map((o) => `
        <a class="order-card" href="#/order/${o.id}" style="display:block">
          <div class="oc-top">
            <span class="oc-no">${esc(o.order_number)}</span>
            <span>${new Date(o.created_at).toLocaleDateString()}</span>
            <span>${o.items.length} item${o.items.length === 1 ? '' : 's'} · ${UI.money(o.total)}</span>
            <span>${statusChip(o.status)} ${o.payment_status === 'paid' ? statusChip('paid') : ''}</span>
          </div>
          <div style="margin-top:10px;font-size:13.5px;color:#444">
            ${o.items.slice(0, 3).map((i) => esc(i.product_name) + ` × ${i.qty}`).join(' · ')}${o.items.length > 3 ? ' …' : ''}
          </div>
        </a>`).join('');
    }
  } catch (e) { listHtml = `<div class="empty"><h3>${esc(e.message)}</h3></div>`; }
  $view().innerHTML = `<div class="page"><h1>My Orders</h1>${listHtml}${trackPanelHtml()}</div>`;
  bindTrackForm();
}

async function viewOrder(id) {
  if (!(await ensureOpenSession())) return;
  $view().innerHTML = '<div class="page"><div class="skeleton" style="height:300px"></div></div>';
  let o;
  try { o = (await API.get(`/api/orders/my/${id}`)).order; }
  catch (e) { $view().innerHTML = `<div class="page empty"><h3>Order not found</h3><p>${esc(e.message)}</p></div>`; return; }

  const stepIdx = ORDER_STEPS.indexOf(o.status);
  const cancelled = ['cancelled', 'refunded'].includes(o.status);
  $view().innerHTML = `
    <div class="page" style="max-width:900px">
      <a class="link-btn" href="#/orders">← Back to orders</a>
      <h1 style="margin-top:14px">${esc(o.order_number)} ${statusChip(o.status)}</h1>
      <p style="color:var(--stone);font-size:13.5px">Placed ${new Date(o.created_at).toLocaleString()} · Payment: ${statusChip(o.payment_status)}</p>

      ${cancelled ? `<div class="notice err">This order was ${esc(o.status)}. ${o.payment_status === 'refunded' ? 'A refund was issued and stock was returned to the catalogue.' : ''}</div>` : `
      <div class="timeline">
        ${ORDER_STEPS.map((s, i) => `<div class="tl-step ${i <= stepIdx ? 'done' : ''}">${s.toUpperCase()}</div>`).join('')}
      </div>`}

      <div class="panel">
        <h3>Items</h3>
        ${o.items.map((i) => `
          <div class="line-item" style="grid-template-columns:70px 1fr auto">
            <div class="thumb"></div>
            <div><div class="li-name">${esc(i.product_name)}</div>
              <div class="li-var">${esc(i.size || '')} / ${esc(i.colour || '')} · ${esc(i.sku || '')}</div>
              <div class="li-var">Qty ${i.qty}</div></div>
            <div class="li-price">${UI.money(i.line_total)}<br/><small style="color:var(--stone)">@ ${UI.money(i.unit_price)}</small></div>
          </div>`).join('')}
        <div style="margin-top:14px">
          <div class="sum-row"><span>Subtotal</span><span>${UI.money(o.subtotal)}</span></div>
          <div class="sum-row"><span>Shipping</span><span>${o.shipping === 0 ? 'Free' : UI.money(o.shipping)}</span></div>
          <div class="sum-row total"><span>Total</span><span>${UI.money(o.total)}</span></div>
        </div>
      </div>

      <div class="panel">
        <h3>Delivery</h3>
        ${o.address ? `<p style="font-size:14px;margin:0">${esc(o.address.full_name)}<br/>${esc(o.address.street)}<br/>${esc(o.address.city)} ${esc(o.address.postal_code)} ${esc(o.address.country)}<br/>${esc(o.address.phone || '')}</p>` : '<p style="color:var(--stone)">No address recorded.</p>'}
        <p style="font-size:13px;color:var(--stone)">Method: ${esc(o.shipping_method)} delivery</p>
      </div>
    </div>`;
}

/* -------------------------------------------------- account */
async function viewAccount(tab = 'profile') {
  if (!(await ensureOpenSession())) { $view().innerHTML = '<div class="page empty"><h3>Could not start your session</h3></div>'; return; }
  $view().innerHTML = `
    <div class="page">
      <h1>My Account</h1>
      <div class="acct-layout">
        <nav class="acct-nav">
          <button data-tab="profile" class="${tab === 'profile' ? 'on' : ''}">Profile</button>
          <button data-tab="addresses" class="${tab === 'addresses' ? 'on' : ''}">Addresses</button>
          <button data-tab="orders" class="${tab === 'orders' ? 'on' : ''}">Orders</button>
          <button data-tab="wishlist" class="${tab === 'wishlist' ? 'on' : ''}">Wishlist</button>
          <button data-tab="logout" style="color:var(--warn)">Log out</button>
        </nav>
        <section id="acct-body"><div class="skeleton" style="height:240px"></div></section>
      </div>
    </div>`;
  UI.qsa('.acct-nav [data-tab]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.tab === 'logout') return doLogout();
    location.hash = `#/account?tab=${b.dataset.tab}`;
  }));
  const body = document.getElementById('acct-body');

  if (tab === 'orders') { location.hash = '#/orders'; return; }
  if (tab === 'wishlist') { location.hash = '#/wishlist'; return; }

  if (tab === 'profile') {
    const open = isOpenUser(state.user);
    body.innerHTML = `
      <div class="panel">
        <h3>Profile details</h3>
        ${open ? '<div class="notice">This is an <strong>open session</strong> — no sign-in was needed. Your bag, wishlist and orders are kept on this account automatically.</div>' : ''}
        <form id="prof-form" class="form-grid">
          <label class="field">Name<input name="name" required value="${esc(state.user.name)}"/></label>
          <label class="field">Email<input value="${esc(state.user.email)}" disabled/></label>
          <label class="field">Phone<input name="phone" value="${esc(state.user.phone || '')}"/></label>
          ${open ? '' : `
          <div class="full" style="grid-column:1/-1;border-top:1px solid var(--line);padding-top:14px;margin-top:6px">
            <strong style="font-size:13px">CHANGE PASSWORD</strong>
          </div>
          <label class="field">Current password<input type="password" name="current_password" autocomplete="current-password"/></label>
          <label class="field">New password<input type="password" name="new_password" autocomplete="new-password"/></label>`}
          <p class="form-error full" data-error style="grid-column:1/-1"></p>
          <button class="btn btn-dark" type="submit" style="grid-column:1/-1">SAVE CHANGES</button>
        </form>
      </div>`;
    document.getElementById('prof-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = e.target.querySelector('[data-error]');
      errEl.textContent = '';
      const body2 = Object.fromEntries(new FormData(e.target).entries());
      if (!body2.new_password) { delete body2.new_password; delete body2.current_password; }
      try {
        const d = await API.put('/api/account/profile', body2);
        state.user = d.user;
        renderAuthAffordance();
        UI.toast('Profile updated');
      } catch (err) { errEl.textContent = err.details ? Object.values(err.details)[0] : err.message; }
    });
    return;
  }

  // addresses tab
  try {
    const d = await API.get('/api/addresses');
    body.innerHTML = `
      <div class="panel">
        <h3>Saved addresses</h3>
        <div id="addr-rows">
          ${d.addresses.map((a) => `
            <div class="addr-card" style="cursor:default">
              <span><strong>${esc(a.label)}</strong> ${a.is_default ? '· <em>default</em>' : ''}<br/>
              ${esc(a.full_name)}<br/>${esc(a.street)}, ${esc(a.city)} ${esc(a.postal_code)} ${esc(a.country)}<br/>${esc(a.phone || '')}</span>
              <span style="margin-left:auto;display:flex;gap:10px;align-self:flex-start">
                ${a.is_default ? '' : `<button class="link-btn" data-def="${a.id}">Set default</button>`}
                <button class="link-btn" data-del="${a.id}" style="color:var(--warn)">Delete</button>
              </span>
            </div>`).join('') || '<p style="color:var(--stone)">No addresses saved yet.</p>'}
        </div>
        <h3 style="margin-top:24px">Add address</h3>
        <form id="addr-form" class="form-grid">
          <label class="field full">Full name<input name="full_name" required value="${esc(state.user.name)}"/></label>
          <label class="field full">Street<input name="street" required/></label>
          <label class="field">City<input name="city" required/></label>
          <label class="field">State<input name="state"/></label>
          <label class="field">Postal code<input name="postal_code"/></label>
          <label class="field">Country<input name="country" required/></label>
          <label class="field">Phone<input name="phone"/></label>
          <label class="field">Label<select name="label"><option>Home</option><option>Work</option><option>Other</option></select></label>
          <label class="field full" style="flex-direction:row;gap:8px;align-items:center">
            <input type="checkbox" name="is_default" value="true" style="width:auto"/> Set as default
          </label>
          <p class="form-error" data-error style="grid-column:1/-1"></p>
          <button class="btn btn-dark" type="submit" style="grid-column:1/-1">SAVE ADDRESS</button>
        </form>
      </div>`;
    UI.qsa('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      try { await API.del(`/api/addresses/${b.dataset.del}`); UI.toast('Address removed'); viewAccount('addresses'); }
      catch (e) { UI.toast(e.message, 'err'); }
    }));
    UI.qsa('[data-def]').forEach((b) => b.addEventListener('click', async () => {
      try {
        const list = await API.get('/api/addresses');
        const a = list.addresses.find((x) => String(x.id) === b.dataset.def);
        await API.put(`/api/addresses/${a.id}`, { ...a, is_default: true });
        UI.toast('Default address updated'); viewAccount('addresses');
      } catch (e) { UI.toast(e.message, 'err'); }
    }));
    document.getElementById('addr-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = e.target.querySelector('[data-error]');
      errEl.textContent = '';
      try {
        await API.post('/api/addresses', Object.fromEntries(new FormData(e.target).entries()));
        UI.toast('Address saved');
        viewAccount('addresses');
      } catch (err) { errEl.textContent = err.details ? Object.values(err.details)[0] : err.message; }
    });
  } catch (e) { body.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

async function doLogout() {
  try { await API.post('/api/auth/logout'); } catch (_) { /* ignore */ }
  state.user = null;
  await refreshSession();
  UI.toast('Signed out — browsing openly again.');
  location.hash = '#/';
  router();
}

/* -------------------------------------------------- about */
const ABOUT_SECTIONS = {
  story: { title: 'Our story', body: ['My Brand is a modern fashion house built on one idea: fewer, better pieces.', 'Every collection is designed to be worn for years, styled many ways, and kept out of the landfill for as long as possible.'] },
  sustainability: { title: 'Sustainability', body: ['We buy fewer pieces, make them to last, and only restock what sells.', 'Details of our materials and suppliers will be published here.'] },
  stores: { title: 'Stores', body: ['My Brand is currently available to shop online.', 'Store locations will be listed here once they are confirmed.'] },
  contact: { title: 'Contact', body: ['For help with an order, open Order tracking in the footer and enter your order number and email.', 'General enquiries contact details will be listed here.'] },
};

function viewAbout(section) {
  const sec = ABOUT_SECTIONS[section];
  if (sec) {
    $view().innerHTML = `
      <div class="page" style="max-width:720px">
        <div class="crumb" style="margin-bottom:14px"><a href="#/about">Journal</a> / ${esc(sec.title)}</div>
        <h1>${esc(sec.title)}</h1>
        ${sec.body.map((p) => `<p style="font-size:15px;line-height:1.7;color:#444">${esc(p)}</p>`).join('')}
      </div>`;
    return;
  }
  $view().innerHTML = `
    <div class="about-hero">
      <h1>The Journal</h1>
      <p>My Brand is a modern fashion house built on one idea: fewer, better pieces. This site is also a complete engineering demonstration — one Express backend and one PostgreSQL database power both this storefront and the admin panel.</p>
    </div>
    <div class="about-grid">
      <div class="ag-card"><h3>Real database, real rules</h3><p>Every product, price and stock level you see is read from the database through the API. Admin changes appear here immediately — there is no separate “demo data” copy for the storefront.</p></div>
      <div class="ag-card"><h3>Safe checkout</h3><p>Stock is validated and decremented inside a database transaction with conditional updates, so two shoppers can never buy the last item at the same time.</p></div>
      <div class="ag-card"><h3>One account, everything synced</h3><p>Your bag, wishlist, addresses and orders live on your account. Signing in merges your guest bag automatically.</p></div>
    </div>`;
}

/* -------------------------------------------------- collections */
async function viewCollections() {
  $view().innerHTML = `
    <div class="page">
      <h1>Collections</h1>
      <div id="coll-grid" class="cat-rail"><div class="skeleton" style="height:200px"></div></div>
    </div>`;
  const grid = document.getElementById('coll-grid');
  try {
    const d = await API.get('/api/collections');
    if (!d.collections.length) {
      grid.outerHTML = '<div class="empty"><h3>No collections yet</h3><p>Browse the full range in the shop.</p><a class="btn btn-dark" href="#/shop">SHOP ALL</a></div>';
      return;
    }
    grid.innerHTML = d.collections.map((c) => `
      <a class="cat-card" href="#/shop?collection=${esc(c.slug)}">
        <div class="cat-img"><img src="${esc(c.image_url || '')}" alt="${esc(c.name)}" loading="lazy"/></div>
        <span class="cat-label">${esc(c.name)}</span>
      </a>`).join('');
    UI.bindImgFallbacks(grid);
  } catch (e) { grid.innerHTML = `<div class="empty"><h3>${esc(e.message)}</h3></div>`; }
}

/* ============================================================ ROUTER */
function parseRoute() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = raw.split('?');
  const query = Object.fromEntries(new URLSearchParams(qs || ''));
  const parts = path.split('/').filter(Boolean);
  return { path, parts, query };
}

// Pages visited on this site, in order. The BACK button uses this list so it always
// returns to the previous page on the site, not to an unrelated page in browser history.
const navStack = [];
function trackRoute() {
  const h = location.hash || '#/';
  if (navStack.length > 1 && navStack[navStack.length - 2] === h) navStack.pop(); // browser back/forward
  else if (navStack[navStack.length - 1] !== h) navStack.push(h);
}
function goBackOnSite() {
  if (navStack.length > 1) {
    navStack.pop();
    location.hash = navStack[navStack.length - 1];
  } else {
    location.hash = '#/';
  }
}

async function router() {
  const { parts, query } = parseRoute();
  trackRoute();
  window.scrollTo({ top: 0 });
  UI.qsa('.main-nav a').forEach((a) => a.classList.remove('active'));
  // one back button on every page except the homepage
  document.getElementById('page-back-bar').hidden = parts.length === 0;
  try {
    if (!parts.length) return viewHome();
    switch (parts[0]) {
      case 'shop': return viewShop(query);
      case 'product': return viewProduct(parts[1]);
      case 'bag': return viewBag();
      case 'wishlist': return viewWishlist();
      case 'checkout': return viewCheckout();
      case 'orders': return viewOrders();
      case 'order': return viewOrder(parts[1]);
      case 'account': return viewAccount(query.tab || 'profile');
      case 'about': return viewAbout(parts[1]);
      case 'collections': return viewCollections();
      default: return viewHome();
    }
  } catch (e) {
    $view().innerHTML = `<div class="page empty"><h3>Something went wrong</h3><p>${esc(e.message)}</p></div>`;
  }
}

/* -------------------------------------------------- boot */
document.addEventListener('DOMContentLoaded', async () => {
  document.getElementById('year').textContent = new Date().getFullYear();

  // no sign-in page: identity (when needed) comes from the open-session API

  // product page back button: return to the previous page, or the shop
  document.getElementById('page-back').addEventListener('click', goBackOnSite);

  // header wiring
  document.getElementById('menu-toggle').addEventListener('click', () => document.getElementById('main-nav').classList.toggle('open'));
  document.getElementById('search-toggle').addEventListener('click', () => {
    const d = document.getElementById('search-drawer');
    const open = d.classList.toggle('open');
    if (open) setTimeout(() => document.getElementById('search-input').focus(), 180);
  });
  // live search: results update as the visitor types (debounced)
  let searchTimer = null;
  document.getElementById('search-input').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    const q = e.target.value.trim();
    searchTimer = setTimeout(() => {
      const target = `#/shop${q ? `?q=${encodeURIComponent(q)}` : ''}`;
      if (location.hash !== target) location.replace(target);
    }, 300);
  });
  document.getElementById('search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = document.getElementById('search-input').value.trim();
    document.getElementById('search-drawer').classList.remove('open');
    location.hash = `#/shop?q=${encodeURIComponent(q)}`;
  });
  document.getElementById('newsletter-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    const email = form.elements.email.value.trim();
    try {
      await API.post('/api/newsletter', { email });
      form.reset();
      UI.toast('Thanks for subscribing!');
    } catch (err) { UI.toast(err.message || 'Could not subscribe. Please try again.', 'err'); }
  });

  window.addEventListener('hashchange', router);
  router();
  refreshSession().catch(() => {});
});
