'use strict';
/**
 * Canonical seed routine — loads seedData into a repository (MySQL in
 * practice; the in-memory driver has its own equivalent bootstrap).
 * Idempotent: skips rows that already exist (by slug/email).
 */
const bcrypt = require('bcryptjs');
const seed = require('../seedData');
const { money } = require('../utils/helpers');

async function seedDatabase(repo) {
  const result = { categories: 0, collections: 0, users: 0, products: 0, addresses: 0, orders: 0 };

  for (const c of seed.CATEGORIES) {
    if (await repo.findCategoryBySlug(c.slug)) continue;
    await repo.createCategory({ ...c });
    result.categories++;
  }
  for (const c of seed.COLLECTIONS) {
    if (await repo.findCollectionBySlug(c.slug)) continue;
    await repo.createCollection({ ...c });
    result.collections++;
  }
  for (const u of seed.USERS) {
    if (await repo.findUserByEmail(u.email)) continue;
    await repo.createUser({
      name: u.name, email: u.email, role: u.role, phone: u.phone || null,
      password_hash: bcrypt.hashSync(u.password, 10),
    });
    result.users++;
  }
  for (const p of seed.PRODUCTS) {
    if (await repo.findProductBySlug(p.slug)) continue;
    const cat = await repo.findCategoryBySlug(p.category);
    const col = await repo.findCollectionBySlug(p.collection);
    await repo.createProduct({
      category_id: cat ? cat.id : null, collection_id: col ? col.id : null,
      name: p.name, slug: p.slug, description: p.description, price: p.price,
      discount_price: p.discount_price ?? null, is_new: !!p.is_new, is_featured: !!p.is_featured,
      images: p.images, variants: p.variants,
    });
    result.products++;
  }
  for (const a of seed.DEMO_ADDRESSES) {
    const u = await repo.findUserByEmail(a.email);
    if (!u) continue;
    const existing = await repo.listAddresses(u.id);
    if (existing.some((x) => x.street === a.street)) continue;
    await repo.createAddress(u.id, { ...a, email: undefined });
    result.addresses++;
  }

  result.orders = await seedDemoOrders(repo);
  return result;
}

/**
 * A handful of historical orders so reports/dashboard charts show real
 * aggregated data. Statuses vary so the admin order workflow is demonstrable.
 */
async function seedDemoOrders(repo) {
  const customer = await repo.findUserByEmail('customer@mybrand.com');
  if (!customer) return 0;
  const existing = await repo.listOrdersByUser(customer.id, { limit: 1 });
  if (existing.total > 0) return 0;

  const address = (await repo.listAddresses(customer.id))[0];
  const specs = [
    { daysAgo: 74, items: [['silk-relaxed-shirt', 'M', 'Ivory', 1], ['essential-cotton-tee', 'L', 'Black', 2]], status: 'delivered' },
    { daysAgo: 52, items: [['straight-leg-jeans', 'S', 'Indigo', 1], ['pleated-midi-dress', 'M', 'Terracotta', 1]], status: 'delivered' },
    { daysAgo: 38, items: [['oversized-wool-coat', 'M', 'Camel', 1]], status: 'delivered' },
    { daysAgo: 24, items: [['lightweight-knit', 'L', 'Ecru', 1], ['essential-cotton-tee', 'M', 'Stone', 1]], status: 'shipped' },
    { daysAgo: 11, items: [['tailored-wool-blazer', 'M', 'Charcoal', 1], ['acetate-sunglasses', 'One Size', 'Tortoise', 1]], status: 'processing' },
    { daysAgo: 3, items: [['leather-sneakers', 'UK 9', 'White', 1], ['minimalist-watch-36mm', 'One Size', 'White', 1]], status: 'pending' },
  ];

  let created = 0;
  for (const spec of specs) {
    const lines = [];
    for (const [slug, size, colour, qty] of spec.items) {
      const p = await repo.getProductBySlug(slug, { includeInactive: true });
      if (!p) continue;
      const v = p.variants.find((x) => x.size === size && x.colour === colour) || p.variants[0];
      if (!v) continue;
      if (v.stock < qty) continue;
      lines.push({
        variant_id: v.id, product_id: p.id, product_name: p.name, sku: v.sku,
        size: v.size, colour: v.colour, qty,
        unit_price: p.discount_price != null ? p.discount_price : p.price,
      });
    }
    if (!lines.length) continue;
    const subtotal = lines.reduce((s, l) => s + l.unit_price * l.qty, 0);
    const shipping = subtotal >= 150 ? 0 : 9.95;
    const order = await repo.tx((t) => t.createOrder({
      userId: customer.id, addressId: address ? address.id : null,
      subtotal, shipping, total: subtotal + shipping, items: lines, shippingMethod: 'standard', notes: null,
    }));
    const paymentStatus = spec.status === 'pending' ? 'pending' : 'paid';
    await repo.updateOrderStatus(order.id, spec.status, paymentStatus);
    if (paymentStatus === 'paid') {
      await repo.createPayment({
        orderId: order.id, provider: 'demo', providerRef: `demo_${order.order_number}`,
        amount: subtotal + shipping, status: 'paid', method: 'card',
      });
    }
    await backdateOrder(repo, order.id, spec.daysAgo);
    created++;
  }
  return created;
}

/** Give seeded orders a realistic historical timestamp (MySQL/PostgreSQL only). */
async function backdateOrder(repo, orderId, daysAgo) {
  if (!['mysql', 'postgres'].includes(repo.mode) || !repo._run) return;
  const stamp = new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 19).replace('T', ' ');
  await repo._run('UPDATE orders SET created_at = ?, updated_at = ? WHERE id = ?', [stamp, stamp, orderId]);
  await repo._run('UPDATE payments SET created_at = ?, updated_at = ? WHERE order_id = ?', [stamp, stamp, orderId]);
}

module.exports = { seedDatabase };
