'use strict';
/* ============================================================
   MY BRAND — customer website application (vanilla JavaScript)
   Hash router + views. Every piece of data comes from /api/*,
   which reads it from the real database (PostgreSQL).
   ============================================================ */

const state = {
  user: null,
  cart: { items: [], count: 0, subtotal: 0, issues: [] },
  paymentProvider: 'demo',
};
const $view = () => document.getElementById('view');
const esc = UI.esc;

/* ------------------------------------------------ bag (guest-only, no accounts) */
async function refreshSession() {
  try {
    const d = await API.get('/api/cart');
    state.cart = d.cart;
    document.getElementById('bag-count').textContent = d.cart.count;
  } catch (_) { /* ignore */ }
}

/* ------------------------------------------------ utilities */
function statusChip(s) { return `<span class="status-chip st-${s}">${s}</span>`; }

function productCard(p) {
  const onSale = p.discount_price != null;
  const out = p.total_stock <= 0;
  const bagIcon = '<svg class="bag-ic" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 8h14l-1 12H6L5 8z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/></svg>';
  return `
  <div class="card" data-slug="${esc(p.slug)}">
    <a class="imgwrap" href="#/product/${esc(p.slug)}">
      <img src="${esc(p.primary_image || '')}" alt="${esc(p.name)}" loading="lazy" />
    </a>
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
      <img class="hero-bg" src="${esc(p.primary_image || '')}" alt="${esc(p.name)}" />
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
  });
  UI.bindImgFallbacks($view());
}

/* -------------------------------------------------- guest checkout (no account) */
const COUNTIES = ['Nairobi','Kiambu','Machakos','Kajiado','Mombasa','Kisumu','Nakuru','Uasin Gishu','Kisii','Nyeri','Other'];

/* Optional GPS location. Permission is requested only when the customer taps the button.
   GPS never replaces the typed address, county, town or phone number. */
function gpsBlockHtml() {
  return `<div class="gps-box full" id="gps-block">
      <button class="btn btn-dark gps-share" type="button" id="gps-btn">📍 SHARE MY LOCATION</button>
      <p class="gps-hint">Optional. Helps the rider find you. Your typed address is still required.</p>
      <div id="gps-status" aria-live="polite"></div>
    </div>`;
}

function mapEmbedUrl(lat, lng) {
  const pad = 0.004;
  const bbox = [lng - pad, lat - pad, lng + pad, lat + pad].join(',');
  return `https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${lat},${lng}`;
}

/* Wires the GPS button. `gps` is the shared { latitude, longitude, accuracy } state read at submit.
   `focusAddress` lets the customer drop back to typing their address. */
function bindGps(gps, focusAddress) {
  const btn = document.getElementById('gps-btn');
  const box = document.getElementById('gps-status');
  if (!btn) return;

  const show = (html) => { box.innerHTML = html; wire(); };
  const wire = () => {
    const q = (id) => document.getElementById(id);
    if (q('gps-retry')) q('gps-retry').onclick = () => capture();
    if (q('gps-remove')) q('gps-remove').onclick = () => {
      gps.latitude = null; gps.longitude = null; gps.accuracy = null;
      box.innerHTML = ''; btn.disabled = false;
    };
    if (q('gps-manual')) q('gps-manual').onclick = () => { focusAddress(); };
  };

  const fail = (err) => {
    gps.latitude = null; gps.longitude = null; gps.accuracy = null;
    btn.disabled = false;
    const denied = err && err.code === 1;
    show(`<div class="gps-note gps-bad">${denied
      ? 'Location permission was blocked. You can allow it in your browser settings and try again, or type your address.'
      : 'We could not get your location. Try again, or type your address.'}</div>
      <div class="gps-actions"><button class="link-btn" type="button" id="gps-retry">Try again</button>
      <button class="link-btn" type="button" id="gps-manual">Enter address manually</button></div>`);
  };

  const capture = () => {
    if (!navigator.geolocation) return show('<div class="gps-note gps-bad">Location is not supported on this browser. Please type your address.</div>');
    if (!window.isSecureContext) return show('<div class="gps-note gps-bad">Location needs a secure (HTTPS) page. Please type your address.</div>');
    btn.disabled = true;
    show('<div class="gps-note">Getting your location…</div>');
    navigator.geolocation.getCurrentPosition((pos) => {
      gps.latitude = Number(pos.coords.latitude.toFixed(6));
      gps.longitude = Number(pos.coords.longitude.toFixed(6));
      gps.accuracy = Math.round(pos.coords.accuracy || 0);
      btn.disabled = false;
      show(`<div class="gps-note gps-ok"><strong>✓ Location captured (GPS-confirmed)</strong> · accuracy about ${gps.accuracy} m</div>
        <iframe class="gps-map" title="Your delivery location" loading="lazy" src="${mapEmbedUrl(gps.latitude, gps.longitude)}"></iframe>
        <div class="gps-actions"><a href="https://www.google.com/maps?q=${gps.latitude},${gps.longitude}" target="_blank" rel="noopener">Open in Google Maps</a>
        <button class="link-btn" type="button" id="gps-retry">Retry</button>
        <button class="link-btn" type="button" id="gps-remove">Remove location</button></div>
        <p class="gps-hint">We will still use the address you typed.</p>`);
    }, fail, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  };

  btn.addEventListener('click', capture);
}

async function viewCheckout() {
  $view().innerHTML = '<div class="page"><h1>Checkout</h1><div class="skeleton" style="height:360px"></div></div>';
  let s;
  try { s = await API.get('/api/checkout/summary'); }
  catch (e) { $view().innerHTML = `<div class="page empty"><h3>${esc(e.message)}</h3></div>`; return; }
  if (!s.cart.items.length) { location.hash = '#/bag'; return; }

  const fees = s.delivery_fees || {};
  const feeFor = (county) => {
    const k = String(county || '').trim().toLowerCase();
    return Object.prototype.hasOwnProperty.call(fees, k) ? fees[k] : s.default_delivery_fee;
  };
  const gps = { latitude: null, longitude: null, accuracy: null };
  const total = () => s.cart.subtotal;

  $view().innerHTML = `
    <div class="page">
      <h1>Checkout</h1>
      <p style="color:var(--stone);font-size:14px;margin:-6px 0 18px">No account needed. Just tell us who and where.</p>
      <div class="checkout-layout">
        <form id="guest-form" novalidate>
          <div class="panel">
            <h3>1 · Your details</h3>
            <div class="form-grid">
              <label class="field full">Full name *<input name="customerName" required autocomplete="name" /></label>
              <label class="field full">Phone number *<input name="customerPhone" type="tel" required autocomplete="tel" placeholder="0712345678" /></label>
              <label class="field full">Email <small style="color:var(--stone)">(optional)</small><input name="email" type="email" autocomplete="email" /></label>
            </div>
          </div>
          <div class="panel">
            <h3>2 · Delivery</h3>
            <div class="form-grid">
              ${gpsBlockHtml()}
              <label class="field">County *
                <select name="county" required><option value="">Choose county</option>${COUNTIES.map((c) => `<option>${c}</option>`).join('')}</select>
              </label>
              <label class="field">Town *<input name="town" required /></label>
              <label class="field full">Delivery address *<input name="address" required placeholder="Estate, street, house number" /></label>
              <label class="field full">Landmark <small style="color:var(--stone)">(optional)</small><input name="landmark" /></label>
              <label class="field full">Delivery instructions <small style="color:var(--stone)">(optional)</small><textarea name="notes" rows="2"></textarea></label>
            </div>
          </div>
          <div class="panel">
            <h3>3 · Payment</h3>
            <label class="ship-opt on"><span><input type="radio" name="payment" value="cash_on_delivery" checked /> Cash on delivery</span><strong>Pay when it arrives</strong></label>
            <label class="ship-opt" style="opacity:.55"><span><input type="radio" name="payment" value="mpesa" disabled /> M-Pesa</span><strong>Coming soon</strong></label>
          </div>
          <div id="form-error" class="form-error" style="display:none"></div>
        </form>

        <aside class="summary-card">
          <h3>Order Summary</h3>
          ${s.cart.items.map((i) => `<div class="sum-row" style="font-size:13px"><span>${esc(i.product_name)} <small style="color:var(--stone)">× ${i.qty}</small></span><span>${UI.money(i.line_total)}</span></div>`).join('')}
          <div class="sum-row" style="border-top:1px solid #ddd6cc;margin-top:8px;padding-top:12px"><span>Subtotal</span><span>${UI.money(total())}</span></div>
          <div class="sum-row"><span>Delivery fee</span><span id="fee-cell"></span></div>
          <div class="sum-row total"><span>Total</span><span id="total-cell"></span></div>
          <button class="btn btn-dark btn-block" id="place-order" type="button" style="margin-top:12px">PLACE ORDER</button>
          <p style="font-size:11.5px;color:var(--stone);margin-bottom:0">Prices and stock are re-checked on the server before your order is created.</p>
        </aside>
      </div>
    </div>`;

  const form = document.getElementById('guest-form');
  const paintTotals = () => {
    const fee = feeFor(form.querySelector('[name="county"]').value);
    document.getElementById('fee-cell').innerHTML = fee === 0 ? '<span class="free">Free</span>' : UI.money(fee);
    document.getElementById('total-cell').textContent = UI.money(total() + fee);
  };
  form.querySelector('[name="county"]').addEventListener('change', paintTotals);
  paintTotals();
  bindGps(gps, () => form.address.focus());

  document.getElementById('place-order').addEventListener('click', async (ev) => {
    const btn = ev.target;
    const fd = new FormData(form);
    const v = (k) => String(fd.get(k) || '').trim();
    const errors = {};
    if (v('customerName').length < 2) errors.customerName = 'Please enter your full name.';
    if (!/^\+?[0-9 ()-]{9,20}$/.test(v('customerPhone'))) errors.customerPhone = 'Enter a valid phone number.';
    if (!v('county')) errors.county = 'Choose your county.';
    if (!v('town')) errors.town = 'Enter your town.';
    if (!v('address')) errors.address = 'Enter your delivery address.';
    const msgs = Object.values(errors);
    const box = document.getElementById('form-error');
    if (msgs.length) { box.style.display = ''; box.textContent = msgs.join(' '); return; }
    box.style.display = 'none';

    const body = {
      customerName: v('customerName'),
      customerPhone: v('customerPhone'),
      county: v('county'),
      town: v('town'),
      address: v('address'),
      landmark: v('landmark'),
      notes: v('notes'),
      email: v('email'),
      paymentMethod: 'cash_on_delivery',
    };
    if (gps.latitude !== null && gps.longitude !== null) {
      body.latitude = gps.latitude;
      body.longitude = gps.longitude;
      body.locationSource = 'gps';
    }
    btn.disabled = true; btn.textContent = 'PLACING ORDER…';
    try {
      const d = await API.post('/api/checkout', body);
      viewOrderDone(d);
    } catch (err) {
      box.style.display = ''; box.textContent = err.message;
      btn.disabled = false; btn.textContent = 'PLACE ORDER';
      if (err.status === 409) viewBag();
    }
  });
}

async function viewOrderDone(d) {
  const o = d.order;
  $view().innerHTML = `
    <div class="page" style="max-width:760px">
      <div class="panel" style="text-align:center;padding:44px 30px">
        <div class="ic-lg"><svg class="ic" aria-hidden="true"><use href="#i-check-circle"/></svg></div>
        <h1 style="margin-bottom:6px">Thank you for your order!</h1>
        <p style="color:var(--stone)">
          Order number <strong style="color:var(--ink)">${esc(o.order_number)}</strong><br/>
          Payment: <strong style="color:var(--ink)">Cash on delivery</strong>. Keep your order number and phone number to track it.
        </p>
        <div class="sum-row" style="max-width:340px;margin:18px auto"><span>Total</span><strong>${UI.money(o.total)}</strong></div>
        <div class="hero-ctas" style="justify-content:center">
          <a class="btn btn-dark" href="#/track">TRACK MY ORDER</a>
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
        <input name="phone" type="tel" placeholder="Phone number used at checkout" autocomplete="tel" required />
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
      const d = await API.get(`/api/orders/track?${new URLSearchParams({ orderNumber: fd.get('orderNumber'), phone: fd.get('phone') })}`);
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

/* -------------------------------------------------- track an order (guest) */
async function viewTrack() {
  $view().innerHTML = `<div class="page" style="max-width:760px"><h1>Track your order</h1><p style="color:var(--stone);font-size:14px">Enter the order number from your confirmation and the phone number you gave at checkout.</p>${trackPanelHtml()}</div>`;
  bindTrackForm();
}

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
      <div class="ag-card"><h3>No account needed</h3><p>Shop, choose cash on delivery and track your order with its number and phone number. No sign-up, ever.</p></div>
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
      case 'checkout': return viewCheckout();
      case 'track': return viewTrack();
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
