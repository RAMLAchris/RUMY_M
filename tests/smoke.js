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
 *   F guest checkout → no account; order tracked by number + phone
 */
const BASE = process.env.BASE || 'http://localhost:3000';
const TS = Date.now().toString(36);              // unique per run → test is repeatable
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
  // Shared test database: restock this product through the admin API first, so repeated
  // runs (each places several orders) never drain it and make the checkout tests fail.
  const restockJar = makeJar();
  await req('POST', '/api/auth/login', { jar: restockJar, body: { email: 'admin@mybrand.com', password: 'Admin123!' } });
  for (const v of detail.variants) await req('PATCH', `/api/admin/inventory/${v.id}`, { jar: restockJar, body: { stock: 50 } });
  const variant = (await req('GET', '/api/products/oversized-wool-coat')).json.data.product.variants.find((v) => v.stock > 3);
  const originalStock = variant.stock;

  console.log('— F: guest shopper (no account, no sign-in) —');
  const cust = makeJar(); // guest browser: bag + checkout identified by a cookie only
  r = await req('POST', '/api/cart/items', { jar: cust, body: { variantId: variant.id, qty: 2 } });
  check('guest adds to bag (no account)', r.status === 201 && r.json.data.cart.count === 2, JSON.stringify(r.json).slice(0, 140));
  r = await req('PATCH', `/api/cart/items/${variant.id}`, { jar: cust, body: { qty: 1 } });
  check('guest updates qty', r.status === 200 && r.json.data.cart.items[0].qty === 1);
  r = await req('POST', '/api/cart/items', { jar: cust, body: { variantId: variant.id, qty: 99 } });
  check('qty clamp / stock guard', r.status >= 400, `got ${r.status}`);

  console.log('— D: checkout (success payment) —');
  r = await req('GET', '/api/checkout/summary', { jar: cust });
  check('checkout summary (server-computed totals)', r.status === 200 && r.json.data.cart.subtotal > 0 && typeof r.json.data.total === 'number');
  r = await req('POST', '/api/checkout', { jar: cust, body: { customerName: 'E2E Customer', customerPhone: '0712345678', county: 'Nairobi', town: 'Westlands', address: '10 Test Lane' } });
  check('order placed (cash on delivery, pending)', r.status === 201 && r.json.data.payment_status === 'pending', JSON.stringify(r.json).slice(0, 200));
  const orderNo = r.json.data.order.order_number;
  r = await req('GET', '/api/cart', { jar: cust });
  check('bag cleared after order (duplicate-submit guard)', r.json.data.cart.count === 0);
  r = await req('GET', '/api/products/oversized-wool-coat');
  check('stock decremented in DB', r.json.data.product.variants.find((v) => v.id === variant.id).stock === originalStock - 1,
    `expected ${originalStock - 1}`);
  r = await req('POST', '/api/checkout', { jar: cust, body: { customerName: 'E2E Customer', customerPhone: '0712345678', county: 'Nairobi', town: 'Westlands', address: '10 Test Lane' } });
  check('second checkout from empty bag rejected', r.status >= 400, `got ${r.status}`);
  r = await req('GET', `/api/orders/track?orderNumber=${orderNo}&phone=0712345678`);
  check('guest tracks order by number + phone', r.status === 200 && r.json.data.order.order_number === orderNo, JSON.stringify(r.json).slice(0, 120));
  r = await req('GET', `/api/orders/track?orderNumber=${orderNo}&phone=0700000000`);
  check('wrong phone cannot track the order', r.status === 404, `got ${r.status}`);

  console.log('— D2: guest checkout validation —');
  r = await req('POST', '/api/cart/items', { jar: cust, body: { variantId: variant.id, qty: 1 } });
  r = await req('POST', '/api/checkout', { jar: cust, body: { customerName: 'A', customerPhone: '12' } });
  check('checkout rejects missing name/phone (400)', r.status === 400 && r.json.error && r.json.details && r.json.details.customerName && r.json.details.customerPhone, JSON.stringify(r.json).slice(0, 160));
  r = await req('POST', '/api/checkout', { jar: cust, body: { customerName: 'E2E Customer', customerPhone: '0712345678', latitude: 120, longitude: 36 } });
  check('checkout rejects out-of-range coordinates (400)', r.status === 400 && r.json.details && r.json.details.location, JSON.stringify(r.json).slice(0, 160));
  r = await req('GET', '/api/cart', { jar: cust });
  check('bag kept after rejected checkout', r.json.data.cart.count === 1, `count=${r.json.data.cart.count}`);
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
  r = await req('POST', '/api/checkout', { jar: cust, body: { customerName: 'E2E Customer', customerPhone: '0712345678', county: 'Nairobi', town: 'Westlands', address: '10 Test Lane' } });
  check('checkout takes last stock atomically', r.status === 201 && r.json.data.order.total > 0, JSON.stringify(r.json).slice(0, 140));
  r = await req('GET', `/api/products/${newSlug}`);
  check('stock now 0', r.json.data.product.variants.find((v) => v.size === 'M').stock === 0);
  // add L variant to bag, then admin zeroes its stock → checkout must fail & keep the bag
  const lVariant = (await req('GET', `/api/products/${newSlug}`)).json.data.product.variants.find((v) => v.size === 'L');
  r = await req('POST', '/api/cart/items', { jar: cust, body: { variantId: lVariant.id, qty: 1 } });
  check('add L variant to bag', r.status === 201, `got ${r.status}`);
  r = await req('PATCH', `/api/admin/inventory/${lVariant.id}`, { jar: adm, body: { stock: 0 } });
  check('admin zeroes L stock', r.status === 200 && r.json.data.variant.stock === 0);
  r = await req('POST', '/api/checkout', { jar: cust, body: { customerName: 'E2E Customer', customerPhone: '0712345678', county: 'Nairobi', town: 'Westlands', address: '10 Test Lane' } });
  check('checkout blocked when stock vanished (409)', r.status === 409, `got ${r.status}: ${JSON.stringify(r.json).slice(0, 120)}`);
  r = await req('GET', '/api/cart', { jar: cust });
  check('bag kept after stock-blocked checkout', r.json.data.cart.count === 1);
  r = await req('DELETE', `/api/cart/items/${lVariant.id}`, { jar: cust });

  console.log('— E: admin order workflow —');
  r = await req('GET', '/api/admin/orders?q=' + orderNo, { jar: adm });
  check('admin sees customer order (Scenario D: admin view)', r.json.data.rows.some((o) => o.order_number === orderNo));
  const adminOrder = r.json.data.rows.find((o) => o.order_number === orderNo);
  r = await req('GET', `/api/admin/orders/${adminOrder.id}`, { jar: adm });
  check('admin order detail has snapshot items', r.json.data.order.items.length >= 1 && typeof r.json.data.order.items[0].unit_price === 'number');
  r = await req('PATCH', `/api/admin/orders/${adminOrder.id}/status`, { jar: adm, body: { status: 'processing' } });
  check('admin: pending → processing', r.status === 200 && r.json.data.order.status === 'processing');
  r = await req('GET', `/api/orders/track?orderNumber=${orderNo}&phone=0712345678`);
  check('Scenario E: guest sees processing', r.json.data.order.status === 'processing');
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

  console.log('— G: GPS location is optional, stored, and admin-only —');
  r = await req('POST', '/api/cart/items', { jar: cust, body: { variantId: variant.id, qty: 1 } });
  r = await req('POST', '/api/checkout', { jar: cust, body: { customerName: 'Phone Only', customerPhone: '0722000444' } });
  check('name + phone only is enough to order', r.status === 201, JSON.stringify(r.json).slice(0, 160));
  check('phone-only order uses the default delivery fee (KSh 500)', r.status === 201 && Number(r.json.data.order.shipping) === 500, `shipping=${r.json.data.order && r.json.data.order.shipping}`);
  r = await req('POST', '/api/cart/items', { jar: cust, body: { variantId: variant.id, qty: 1 } });
  r = await req('POST', '/api/checkout', { jar: cust, body: { customerName: 'Name Only' } });
  check('phone still required', r.status === 400 && r.json.details && r.json.details.customerPhone, JSON.stringify(r.json).slice(0, 140));
  r = await req('GET', '/api/cart', { jar: cust });
  check('bag kept after missing-phone attempt', r.json.data.cart.count === 1, `count=${r.json.data.cart.count}`);
  r = await req('DELETE', `/api/cart/items/${variant.id}`, { jar: cust });
  r = await req('POST', '/api/cart/items', { jar: cust, body: { variantId: variant.id, qty: 1 } });
  r = await req('POST', '/api/checkout', { jar: cust, body: { customerName: 'Half Coords', customerPhone: '0722000333', county: 'Nairobi', town: 'CBD', address: 'Tom Mboya St', latitude: -1.28 } });
  check('latitude without longitude rejected', r.status === 400 && r.json.details && r.json.details.location, JSON.stringify(r.json).slice(0, 140));
  r = await req('POST', '/api/checkout', { jar: cust, body: { customerName: 'Bad Coords', customerPhone: '0722000333', county: 'Nairobi', town: 'CBD', address: 'Tom Mboya St', latitude: 'north', longitude: 36.8 } });
  check('non-numeric coordinates rejected', r.status === 400, `got ${r.status}`);
  r = await req('GET', '/api/cart', { jar: cust });
  check('bag kept after invalid GPS attempts', r.json.data.cart.count === 1, `count=${r.json.data.cart.count}`);
  r = await req('POST', '/api/cart/items', { jar: cust, body: { variantId: variant.id, qty: 1 } });
  r = await req('POST', '/api/checkout', { jar: cust, body: { customerName: 'GPS Shopper', customerPhone: '0722000111', county: 'Kiambu', town: 'Ruiru', address: 'Kamiti Road', latitude: -1.1467, longitude: 36.9601 } });
  check('order with shared GPS accepted', r.status === 201, JSON.stringify(r.json).slice(0, 160));
  const gpsOrderNo = r.json.data.order.order_number;
  const gpsOrderRows = (await req('GET', `/api/admin/orders?q=${gpsOrderNo}`, { jar: adm })).json.data.rows;
  const gpsOrder = gpsOrderRows.find((o) => o.order_number === gpsOrderNo);
  r = await req('GET', `/api/admin/orders/${gpsOrder.id}`, { jar: adm });
  const go = r.json.data.order;
  check('admin sees GPS coords + GPS source', Math.abs(Number(go.delivery_latitude) + 1.1467) < 1e-6 && go.location_source === 'gps', JSON.stringify(go).slice(0, 200));
  check('admin sees county/town/address', go.delivery_county === 'Kiambu' && go.delivery_town === 'Ruiru' && go.delivery_address === 'Kamiti Road');
  r = await req('GET', `/api/orders/track?orderNumber=${gpsOrderNo}&phone=0722000111`);
  check('public tracking never exposes coordinates', r.status === 200 && !('delivery_latitude' in r.json.data.order) && !('latitude' in r.json.data.order));
  r = await req('POST', '/api/cart/items', { jar: cust, body: { variantId: variant.id, qty: 1 } });
  r = await req('POST', '/api/checkout', { jar: cust, body: { customerName: 'Manual Shopper', customerPhone: '0722000222', county: 'Nairobi', town: 'CBD', address: 'Moi Avenue' } });
  check('manual address order (no GPS) accepted', r.status === 201, `got ${r.status}`);
  const manualNo = r.json.data.order.order_number;
  const manualRow = (await req('GET', `/api/admin/orders?q=${manualNo}`, { jar: adm })).json.data.rows.find((o) => o.order_number === manualNo);
  r = await req('GET', `/api/admin/orders/${manualRow.id}`, { jar: adm });
  check('manual order is labelled non-GPS', r.json.data.order.location_source === null && r.json.data.order.delivery_latitude === null, JSON.stringify(r.json.data.order).slice(0, 160));

  console.log('— isolation & misc —');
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
