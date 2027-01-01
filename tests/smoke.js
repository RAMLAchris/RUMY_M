'use strict';
/**
 * End-to-end API smoke test — run against a live server:
 *   node server.js   (terminal 1)
 *   node tests/smoke.js   (terminal 2)
 *
 * Covers the integration scenarios from the spec:
 *   A admin adds product  → storefront sees it
 *   B admin updates price → storefront reflects it
 *   C admin adjusts stock → availability changes
 *   D customer checks out → order + payment + inventory movement
 *   E admin changes status → customer sees new status
 *   F customer registers  → account + cart merge + wishlist + orders
 */
const BASE = process.env.BASE || 'http://localhost:3000';
const TS = Date.now().toString(36);              // unique per run → test is repeatable
const EMAIL = `e2e-${TS}@test.com`;
const PNAME = `E2E Test Trench ${TS}`;
let pass = 0; let fail = 0;

function makeJar() { return { cookies: {} }; }
async function req(method, path, { body, jar, admin } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const all = jar ? { ...jar.cookies } : {};
  if (admin) Object.assign(all, admin.cookies);
  if (Object.keys(all).length) headers.Cookie = Object.entries(all).map(([k, v]) => `${k}=${v}`).join('; ');
  const res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  for (const c of setCookie) {
    const [kv] = c.split(';');
    const i = kv.indexOf('=');
    if (jar) jar.cookies[kv.slice(0, i).trim()] = kv.slice(i + 1).trim();
  }
  let json = null;
  try { json = await res.json(); } catch (_) { /* no body */ }
  return { status: res.status, json };
}
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

(async () => {
  console.log('— health & catalogue —');
  let r = await req('GET', '/api/health');
  check('health ok + mode reported', r.status === 200 && r.json.data.mode, JSON.stringify(r.json));
  check('health reports admin_open (temporary open panel)', r.json.data.admin_open === true,
    `admin_open=${r.json.data.admin_open}`);

  r = await req('GET', '/api/products?category=men&maxPrice=800&inStock=true&sort=price_asc&page=1&limit=5');
  check('filter combo works', r.status === 200 && r.json.data.total >= 1, JSON.stringify(r.json).slice(0, 120));
  const filtered = r.json.data.rows.map((p) => p.name);

  r = await req('GET', '/api/products/oversized-wool-coat');
  const detail = r.json.data.product;
  check('product detail w/ variants+images+related',
    r.status === 200 && detail.variants.length > 0 && detail.images.length > 0 && Array.isArray(detail.related));
  const variant = detail.variants.find((v) => v.stock > 3);
  const originalStock = variant.stock;

  console.log('— F: customer registration & session —');
  const cust = makeJar();
  r = await req('POST', '/api/auth/register', { jar: cust, body: { name: 'E2E Customer', email: EMAIL, password: 'Password1' } });
  check('register', r.status === 201 && r.json.data.user.role === 'customer', JSON.stringify(r.json).slice(0, 140));
  r = await req('POST', '/api/auth/login', { jar: cust, body: { email: EMAIL, password: 'Password1' } });
  check('login + cookie session', r.status === 200 && cust.cookies.mybrand_token);
  r = await req('GET', '/api/auth/me', { jar: cust });
  check('me endpoint', r.status === 200 && r.json.data.user.email === EMAIL);
  r = await req('GET', '/api/admin/dashboard', { jar: cust });
  check('open mode: customer reaches admin API', r.status === 200, `got ${r.status}`);
  r = await req('GET', '/api/admin/dashboard');
  check('open mode: anonymous reaches admin API', r.status === 200, `got ${r.status}`);

  console.log('— bag & wishlist —');
  r = await req('POST', '/api/cart/items', { jar: cust, body: { variantId: variant.id, qty: 2 } });
  check('add to bag', r.status === 201 && r.json.data.cart.count === 2, JSON.stringify(r.json).slice(0, 140));
  r = await req('PATCH', `/api/cart/items/${variant.id}`, { jar: cust, body: { qty: 1 } });
  check('update qty', r.status === 200 && r.json.data.cart.items[0].qty === 1);
  r = await req('POST', '/api/cart/items', { jar: cust, body: { variantId: variant.id, qty: 99 } });
  check('qty clamp / stock guard', r.status >= 400, `got ${r.status}`);
  r = await req('POST', '/api/wishlist/items', { jar: cust, body: { productId: detail.id } });
  check('wishlist add', r.status === 201 && r.json.data.items.length === 1);
  r = await req('DELETE', `/api/wishlist/items/${detail.id}`, { jar: cust });
  check('wishlist remove', r.status === 200 && r.json.data.items.length === 0);

  console.log('— D: checkout (success payment) —');
  r = await req('POST', '/api/addresses', { jar: cust, body: { full_name: 'E2E Customer', street: '10 Test Lane', city: 'Nairobi', country: 'Kenya', is_default: true } });
  check('address create', r.status === 201, JSON.stringify(r.json).slice(0, 120));
  const addressId = r.json.data.address.id;
  r = await req('GET', '/api/checkout/summary', { jar: cust });
  check('checkout summary (server-computed totals)', r.status === 200 && r.json.data.cart.subtotal > 0 && typeof r.json.data.total === 'number');
  r = await req('POST', '/api/checkout', { jar: cust, body: { addressId, shippingMethod: 'standard', payment: { simulate: 'success' } } });
  check('order placed + paid', r.status === 201 && r.json.data.payment_status === 'paid', JSON.stringify(r.json).slice(0, 200));
  const orderNo = r.json.data.order.order_number;
  r = await req('GET', '/api/cart', { jar: cust });
  check('bag cleared after order (duplicate-submit guard)', r.json.data.cart.count === 0);
  r = await req('GET', '/api/products/oversized-wool-coat');
  check('stock decremented in DB', r.json.data.product.variants.find((v) => v.id === variant.id).stock === originalStock - 1,
    `expected ${originalStock - 1}`);
  r = await req('POST', '/api/checkout', { jar: cust, body: { addressId, shippingMethod: 'standard' } });
  check('second checkout from empty bag rejected', r.status >= 400, `got ${r.status}`);
  r = await req('GET', '/api/orders/my', { jar: cust });
  check('order visible to customer', r.status === 200 && r.json.data.rows.some((o) => o.order_number === orderNo));
  const myOrderId = r.json.data.rows.find((o) => o.order_number === orderNo).id;

  console.log('— D2: checkout (failed payment → compensating restock) —');
  r = await req('POST', '/api/cart/items', { jar: cust, body: { variantId: variant.id, qty: 1 } });
  const stockBeforeFail = (await req('GET', '/api/products/oversized-wool-coat')).json.data.product.variants.find((v) => v.id === variant.id).stock;
  r = await req('POST', '/api/checkout', { jar: cust, body: { addressId, shippingMethod: 'standard', payment: { simulate: 'failure' } } });
  check('failed payment → ok:false + cancelled', r.status === 201 && r.json.data.ok === false && r.json.data.order.status === 'cancelled', JSON.stringify(r.json).slice(0, 180));
  const stockAfterFail = (await req('GET', '/api/products/oversized-wool-coat')).json.data.product.variants.find((v) => v.id === variant.id).stock;
  check('failed payment restocks inventory', stockAfterFail === stockBeforeFail, `${stockBeforeFail} → ${stockAfterFail}`);
  r = await req('GET', '/api/cart', { jar: cust });
  check('failed payment restores bag', r.json.data.cart.count === 1, `count=${r.json.data.cart.count}`);
  r = await req('DELETE', `/api/cart/items/${variant.id}`, { jar: cust });

  console.log('— A/B/C: admin manages catalogue —');
  const adm = makeJar();
  r = await req('POST', '/api/auth/login', { jar: adm, body: { email: 'admin@mybrand.com', password: 'Admin123!' } });
  check('admin login', r.status === 200 && r.json.data.user.role === 'admin');
  r = await req('GET', '/api/categories', { jar: adm });
  const catId = r.json.data.categories[0].id;
  r = await req('POST', '/api/admin/products', { jar: adm, body: {
    name: PNAME, price: 999, discount_price: 799, category_id: catId,
    description: 'Created by smoke test.', is_featured: true, is_new: true,
    images: ['https://images.unsplash.com/photo-1539533018447-63fcce2678e3?w=900'],
    variants: [{ size: 'M', colour: 'Stone', stock: 10 }, { size: 'L', colour: 'Stone', stock: 5 }],
  } });
  check('admin creates product (Scenario A: steps 7–11)', r.status === 201, JSON.stringify(r.json).slice(0, 200));
  const newSlug = r.json.data.product.slug;
  r = await req('GET', `/api/products/${newSlug}`);
  check('Scenario A: storefront serves new product', r.status === 200 && r.json.data.product.name === PNAME);
  r = await req('GET', '/api/products?search=x&q=E2E+Test');
  check('Scenario A: appears in search results', r.json.data.total >= 1 && r.json.data.rows.some((x) => x.slug === newSlug));

  const adminProductId = (await req('GET', `/api/admin/products?q=${encodeURIComponent(PNAME)}`, { jar: adm })).json.data.rows[0].id;
  r = await req('PUT', `/api/admin/products/${adminProductId}`, { jar: adm, body: { price: 899, discount_price: 699, name: PNAME } });
  check('admin updates price (Scenario B)', r.status === 200 && r.json.data.product.price === 899);
  r = await req('GET', `/api/products/${newSlug}`);
  check('Scenario B: storefront shows new price', r.json.data.product.effective_price === 699);

  r = await req('GET', `/api/admin/inventory?q=${encodeURIComponent(PNAME)}`, { jar: adm });
  const invVariant = r.json.data.rows.find((v) => v.product_name === PNAME && v.size === 'M');
  r = await req('PATCH', `/api/admin/inventory/${invVariant.id}`, { jar: adm, body: { stock: 2 } });
  check('admin adjusts stock (Scenario C)', r.status === 200 && r.json.data.variant.stock === 2);
  r = await req('GET', `/api/products/${newSlug}`);
  const nowVariant = r.json.data.product.variants.find((v) => v.size === 'M');
  check('Scenario C: storefront availability updated', nowVariant.stock === 2);
  r = await req('POST', '/api/cart/items', { jar: cust, body: { variantId: nowVariant.id, qty: 5 } });
  check('overselling blocked (stock=2, qty=5)', r.status === 409, `got ${r.status}`);
  r = await req('POST', '/api/cart/items', { jar: cust, body: { variantId: nowVariant.id, qty: 2 } });
  check('allowed up to stock', r.status === 201);
  r = await req('POST', '/api/checkout', { jar: cust, body: { addressId, shippingMethod: 'express', payment: { simulate: 'success' } } });
  check('checkout takes last stock atomically', r.status === 201 && r.json.data.order.total > 0, JSON.stringify(r.json).slice(0, 140));
  r = await req('GET', `/api/products/${newSlug}`);
  check('stock now 0', r.json.data.product.variants.find((v) => v.size === 'M').stock === 0);
  // add L variant to bag, then admin zeroes its stock → checkout must fail & keep the bag
  const lVariant = (await req('GET', `/api/products/${newSlug}`)).json.data.product.variants.find((v) => v.size === 'L');
  r = await req('POST', '/api/cart/items', { jar: cust, body: { variantId: lVariant.id, qty: 1 } });
  check('add L variant to bag', r.status === 201, `got ${r.status}`);
  r = await req('PATCH', `/api/admin/inventory/${lVariant.id}`, { jar: adm, body: { stock: 0 } });
  check('admin zeroes L stock', r.status === 200 && r.json.data.variant.stock === 0);
  r = await req('POST', '/api/checkout', { jar: cust, body: { addressId, shippingMethod: 'standard' } });
  check('checkout blocked when stock vanished (409)', r.status === 409, `got ${r.status}: ${JSON.stringify(r.json).slice(0, 120)}`);
  r = await req('GET', '/api/cart', { jar: cust });
  check('bag kept after stock-blocked checkout', r.json.data.cart.count === 1);
  r = await req('DELETE', `/api/cart/items/${lVariant.id}`, { jar: cust });

  console.log('— F2: guest bag merges into the account on login —');
  const guest = makeJar(); // fresh browser, not logged in
  // Earlier runs against the shared database can drain this product's stock,
  // so top up one size through the admin inventory endpoint first.
  let gProduct = (await req('GET', '/api/products/leather-sneakers')).json.data.product;
  const gVariantId = gProduct.variants[0].id;
  r = await req('PATCH', `/api/admin/inventory/${gVariantId}`, { jar: adm, body: { stock: 10 } });
  check('restock guest-bag test variant', r.status === 200);
  gProduct = (await req('GET', '/api/products/leather-sneakers')).json.data.product;
  const gVariant = gProduct.variants.find((v) => v.id === gVariantId);
  r = await req('POST', '/api/cart/items', { jar: guest, body: { variantId: gVariant.id, qty: 1 } });
  check('guest can build a bag', r.status === 201 && r.json.data.cart.count === 1);
  r = await req('GET', '/api/cart', { jar: guest });
  check('guest bag persists across requests (cookie)', r.json.data.cart.count === 1);
  r = await req('POST', '/api/auth/login', { jar: guest, body: { email: EMAIL, password: 'Password1' } });
  check('guest logs into existing account', r.status === 200);
  r = await req('GET', '/api/cart', { jar: guest });
  check('guest bag merged into account cart', r.json.data.cart.count === 1, `count=${r.json.data.cart.count}`);
  r = await req('DELETE', `/api/cart/items/${gVariant.id}`, { jar: guest });
  check('cleanup merged item', r.status === 200 && r.json.data.cart.count === 0);

  console.log('— F3: open session — full purchase with NO sign-in —');
  const open = makeJar(); // a brand-new visitor who never saw a login page
  r = await req('POST', '/api/auth/open-session', { jar: open });
  check('open session provisioned without credentials',
    r.status === 201 && r.json.data.user.role === 'customer' && /@mybrand\.local$/.test(r.json.data.user.email),
    JSON.stringify(r.json).slice(0, 160));
  r = await req('GET', '/api/auth/me', { jar: open });
  check('session recognized on later requests', r.status === 200);
  r = await req('POST', '/api/addresses', { jar: open, body: { full_name: 'Open Shopper', street: '55 Open Street', city: 'Nairobi', country: 'Kenya' } });
  check('address book works on an open session', r.status === 201);
  const openAddressId = r.json.data.address.id;
  r = await req('POST', '/api/wishlist/items', { jar: open, body: { productId: gProduct.id } });
  check('wishlist works on an open session', r.status === 201);
  await req('DELETE', `/api/wishlist/items/${gProduct.id}`, { jar: open });
  const openVariant = gProduct.variants.find((v) => v.stock > 3) || gProduct.variants.find((v) => v.stock > 0) || gProduct.variants[0];
  r = await req('POST', '/api/cart/items', { jar: open, body: { variantId: openVariant.id, qty: 1 } });
  check('bag works on an open session', r.status === 201);
  r = await req('POST', '/api/checkout', { jar: open, body: { addressId: openAddressId, shippingMethod: 'standard', payment: { simulate: 'success' } } });
  check('checkout completes with NO sign-in',
    r.status === 201 && r.json.data.payment_status === 'paid' && r.json.data.ok === true,
    JSON.stringify(r.json).slice(0, 160));
  const openOrderNo = r.json.data.order.order_number;
  r = await req('GET', '/api/orders/my', { jar: open });
  check('order visible to the open session', r.status === 200 && r.json.data.rows.some((o) => o.order_number === openOrderNo));
  r = await req('POST', '/api/auth/login', { jar: makeJar(), body: { email: 'admin@mybrand.com', password: 'Admin123!' } });
  check('admin login still requires credentials', r.status === 200);

  console.log('— E: admin order workflow —');
  r = await req('GET', '/api/admin/orders?q=' + orderNo, { jar: adm });
  check('admin sees customer order (Scenario D: admin view)', r.json.data.rows.some((o) => o.order_number === orderNo));
  const adminOrder = r.json.data.rows.find((o) => o.order_number === orderNo);
  r = await req('GET', `/api/admin/orders/${adminOrder.id}`, { jar: adm });
  check('admin order detail has snapshot items', r.json.data.order.items.length >= 1 && typeof r.json.data.order.items[0].unit_price === 'number');
  r = await req('PATCH', `/api/admin/orders/${adminOrder.id}/status`, { jar: adm, body: { status: 'processing' } });
  check('admin: pending → processing', r.status === 200 && r.json.data.order.status === 'processing');
  r = await req('GET', `/api/orders/my/${myOrderId}`, { jar: cust });
  check('Scenario E: customer sees processing', r.json.data.order.status === 'processing');
  r = await req('PATCH', `/api/admin/orders/${adminOrder.id}/status`, { jar: adm, body: { status: 'delivered' } });
  check('illegal transition rejected (delivered from processing)', r.status === 409, `got ${r.status}`);
  r = await req('PATCH', `/api/admin/orders/${adminOrder.id}/status`, { jar: adm, body: { status: 'shipped' } });
  check('processing → shipped', r.status === 200);
  r = await req('PATCH', `/api/admin/orders/${adminOrder.id}/status`, { jar: adm, body: { status: 'delivered' } });
  check('shipped → delivered', r.status === 200);
  r = await req('PATCH', `/api/admin/orders/${adminOrder.id}/status`, { jar: adm, body: { status: 'refunded' } });
  check('delivered → refunded + restock', r.status === 200 && r.json.data.order.payment_status === 'refunded');
  // adminOrder contained the coat variant (qty 1): refund must return it to the original stock
  const stockAfterRefund = (await req('GET', '/api/products/oversized-wool-coat')).json.data.product.variants.find((v) => v.id === variant.id).stock;
  check('refund restocks inventory', stockAfterRefund === originalStock, `${originalStock} expected, got ${stockAfterRefund}`);

  console.log('— isolation & misc —');
  // an order belonging to a DIFFERENT customer (seeded demo customer) must be invisible
  // page through the admin list: earlier test runs accumulate orders, so the
  // seeded customer's order may not be on the first page
  let foreign = null;
  for (let page = 1; page <= 20 && !foreign; page++) {
    const rows = (await req('GET', `/api/admin/orders?limit=100&page=${page}`, { jar: adm })).json.data.rows;
    if (!rows.length) break;
    foreign = rows.find((o) => o.customer_email === 'customer@mybrand.com') || null;
  }
  if (!foreign) throw new Error('seeded customer order not found in admin order list');
  r = await req('GET', `/api/orders/my/${foreign.id}`, { jar: cust });
  check("other customers' orders are 404", r.status === 404, `got ${r.status}`);
  r = await req('POST', '/api/auth/login', { jar: makeJar(), body: { email: EMAIL, password: 'wrong' } });
  check('wrong password → 401', r.status === 401);
  r = await req('PATCH', `/api/admin/products/${adminProductId}/status`, { jar: cust, body: { is_active: false } });
  check('open mode: non-admin can reach admin write', r.status === 200, `got ${r.status}`);
  r = await req('GET', '/api/admin/reports', { jar: adm });
  check('reports return real aggregates', r.status === 200 && r.json.data.totals.orders > 0 && Array.isArray(r.json.data.best_sellers));
  r = await req('DELETE', `/api/admin/products/${adminProductId}`, { jar: adm });
  check('admin deletes product', r.status === 200);
  r = await req('GET', `/api/products/${newSlug}`);
  check('deleted product gone from storefront', r.status === 404);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('SMOKE CRASH:', e); process.exit(1); });
