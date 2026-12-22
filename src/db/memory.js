'use strict';
/**
 * In-memory repository — the DEMO MODE driver. Implements the exact same
 * interface as MysqlRepo (see src/db/mysql.js). Used only when MySQL is not
 * configured; the API responses are shaped identically.
 */
const seed = require('../seedData');
const { money, slugify, orderNumber, pagination } = require('../utils/helpers');
const { httpError } = require('../errors');
const bcrypt = require('bcryptjs');

const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const effPrice = (p) => (p.discount_price != null ? p.discount_price : p.price);

class MemoryRepo {
  constructor() {
    this.mode = 'demo';
    this.d = null;
  }

  async init() {
    const d = {
      seq: {},
      users: [], addresses: [], categories: [], collections: [],
      products: [], product_images: [], product_variants: [],
      carts: [], cart_items: [], wishlists: [], wishlist_items: [],
      orders: [], order_items: [], payments: [], inventory_movements: [],
    };
    this.d = d;

    for (const c of seed.CATEGORIES) this.insert('categories', { ...c });
    for (const c of seed.COLLECTIONS) this.insert('collections', { ...c });
    for (const u of seed.USERS) {
      this.insert('users', {
        name: u.name, email: u.email, password_hash: bcrypt.hashSync(u.password, 10),
        role: u.role, phone: u.phone || null, status: 'active',
      });
    }
    for (const p of seed.PRODUCTS) {
      const cat = this.d.categories.find((c) => c.slug === p.category);
      const col = this.d.collections.find((c) => c.slug === p.collection);
      const product = this.insert('products', {
        category_id: cat ? cat.id : null, collection_id: col ? col.id : null,
        name: p.name, slug: p.slug, description: p.description, price: p.price,
        discount_price: p.discount_price ?? null, is_new: !!p.is_new, is_featured: !!p.is_featured,
        is_active: 1, rating: p.rating || 0, review_count: p.review_count || 0,
      });
      p.images.forEach((url, i) => this.insert('product_images', {
        product_id: product.id, url, alt_text: p.name, sort_order: i, is_primary: i === 0 ? 1 : 0,
      }));
      for (const v of p.variants) this.insert('product_variants', {
        product_id: product.id, sku: v.sku, size: v.size, colour: v.colour,
        stock: v.stock, low_stock_threshold: v.low_stock_threshold ?? 5,
      });
    }
    for (const a of seed.DEMO_ADDRESSES) {
      const u = this.d.users.find((x) => x.email === a.email);
      if (u) this.insert('addresses', { ...a, user_id: u.id, email: undefined });
    }
    this.buildDemoOrders();
    return this;
  }

  /** Small helper: assign id + timestamps and push. */
  insert(table, obj) {
    const row = { ...obj };
    if (!row.id) {
      dseq(this.d, table);
      row.id = this.d.seq[table];
    }
    if (!('created_at' in row)) row.created_at = now();
    if (!('updated_at' in row) && table !== 'product_images' && table !== 'inventory_movements') row.updated_at = now();
    this.d[table].push(row);
    return row;
  }

  async tx(fn) { return fn(this); }
  async ping() { return true; }
  async ensureSeeded() {}

  // ------------------------------------------------------------------ users
  async findUserByEmail(email) {
    return this.d.users.find((u) => u.email.toLowerCase() === String(email).toLowerCase()) || null;
  }
  async findUserById(id) {
    return this.d.users.find((u) => u.id === Number(id)) || null;
  }
  async createUser(data) {
    if (await this.findUserByEmail(data.email)) throw httpError(409, 'An account with this email already exists.');
    return this.insert('users', { status: 'active', phone: null, role: 'customer', ...data });
  }
  async updateUser(id, fields) {
    const u = await this.findUserById(id);
    if (!u) throw httpError(404, 'User not found.');
    Object.assign(u, fields, { updated_at: now() });
    return u;
  }
  async listUsers({ q = '', role = '', page = 1, limit = 20 } = {}) {
    let rows = this.d.users.slice();
    if (role) rows = rows.filter((u) => u.role === role);
    if (q) {
      const s = q.toLowerCase();
      rows = rows.filter((u) => u.name.toLowerCase().includes(s) || u.email.toLowerCase().includes(s));
    }
    rows.sort((a, b) => b.id - a.id);
    const total = rows.length;
    const { offset, limit: lim } = pagination({ page, limit }, { defaultLimit: 20, maxLimit: 60 });
    return { rows: rows.slice(offset, offset + lim).map(stripHash), total };
  }

  // ------------------------------------------------------------- addresses
  async listAddresses(userId) {
    return this.d.addresses.filter((a) => a.user_id === Number(userId))
      .sort((a, b) => (b.is_default - a.is_default) || (b.id - a.id));
  }
  async findAddress(id, userId) {
    const a = this.d.addresses.find((x) => x.id === Number(id) && x.user_id === Number(userId));
    if (!a) throw httpError(404, 'Address not found.');
    return a;
  }
  async createAddress(userId, data) {
    if (data.is_default) this.d.addresses.filter((a) => a.user_id === userId).forEach((a) => { a.is_default = 0; });
    if (!(await this.listAddresses(userId)).length) data.is_default = true;
    return this.insert('addresses', { ...data, user_id: Number(userId) });
  }
  async updateAddress(id, userId, data) {
    const a = await this.findAddress(id, userId);
    if (data.is_default) this.d.addresses.filter((x) => x.user_id === userId).forEach((x) => { x.is_default = 0; });
    Object.assign(a, data, { updated_at: now() });
    return a;
  }
  async deleteAddress(id, userId) { await this.findAddress(id, userId); this.d.addresses = this.d.addresses.filter((a) => a.id !== Number(id)); }

  // ----------------------------------------------------------- categories
  async listCategories() { return this.d.categories.slice().sort((a, b) => a.sort_order - b.sort_order || a.id - b.id); }
  async findCategoryBySlug(slug) { return this.d.categories.find((c) => c.slug === slug) || null; }
  async findCategoryById(id) { return this.d.categories.find((c) => c.id === Number(id)) || null; }
  async createCategory(data) {
    if (await this.findCategoryBySlug(data.slug)) throw httpError(409, 'Category slug already exists.');
    return this.insert('categories', { sort_order: 0, description: null, image_url: null, ...data });
  }
  async updateCategory(id, data) {
    const c = await this.findCategoryById(id); if (!c) throw httpError(404, 'Category not found.');
    Object.assign(c, data, { updated_at: now() }); return c;
  }
  async deleteCategory(id) {
    const c = await this.findCategoryById(id); if (!c) throw httpError(404, 'Category not found.');
    this.d.products.forEach((p) => { if (p.category_id === c.id) p.category_id = null; });
    this.d.categories = this.d.categories.filter((x) => x.id !== c.id);
    return true;
  }

  // ---------------------------------------------------------- collections
  async listCollections() { return this.d.collections.slice().sort((a, b) => a.id - b.id); }
  async findCollectionById(id) { return this.d.collections.find((c) => c.id === Number(id)) || null; }
  async findCollectionBySlug(slug) { return this.d.collections.find((c) => c.slug === slug) || null; }
  async createCollection(data) { return this.insert('collections', { description: null, image_url: null, ...data }); }
  async updateCollection(id, data) {
    const c = await this.findCollectionById(id); if (!c) throw httpError(404, 'Collection not found.');
    Object.assign(c, data, { updated_at: now() }); return c;
  }
  async deleteCollection(id) {
    const c = await this.findCollectionById(id); if (!c) throw httpError(404, 'Collection not found.');
    this.d.products.forEach((p) => { if (p.collection_id === c.id) p.collection_id = null; });
    this.d.collections = this.d.collections.filter((x) => x.id !== c.id);
    return true;
  }

  // -------------------------------------------------------------- products
  async listProducts(filters = {}) {
    const {
      q = '', category = '', collection = '', minPrice, maxPrice,
      size = [], colour = [], inStock = false, isNew = false, isFeatured = false,
      sort = 'newest', includeInactive = false, ids = null,
    } = filters;
    let rows = this.d.products.slice();
    if (!includeInactive) rows = rows.filter((p) => p.is_active === 1);
    if (ids) { const set = new Set(ids.map(Number)); rows = rows.filter((p) => set.has(p.id)); }
    if (q) {
      const s = q.toLowerCase();
      rows = rows.filter((p) => p.name.toLowerCase().includes(s) || (p.description || '').toLowerCase().includes(s));
    }
    if (category) rows = rows.filter((p) => catSlug(this.d, p) === category);
    if (collection) rows = rows.filter((p) => colSlug(this.d, p) === collection);
    if (minPrice !== undefined && minPrice !== '' && minPrice != null) rows = rows.filter((p) => effPrice(p) >= Number(minPrice));
    if (maxPrice !== undefined && maxPrice !== '' && maxPrice != null) rows = rows.filter((p) => effPrice(p) <= Number(maxPrice));
    if (size.length) rows = rows.filter((p) => this.d.product_variants.some((v) => v.product_id === p.id && size.includes(v.size)));
    if (colour.length) rows = rows.filter((p) => this.d.product_variants.some((v) => v.product_id === p.id && colour.includes(v.colour)));
    if (inStock) rows = rows.filter((p) => this.d.product_variants.some((v) => v.product_id === p.id && v.stock > 0));
    if (isNew) rows = rows.filter((p) => !!p.is_new);
    if (isFeatured) rows = rows.filter((p) => !!p.is_featured);

    const cmp = {
      newest: (a, b) => (b.created_at + b.id).localeCompare(a.created_at + a.id) || b.id - a.id,
      price_asc: (a, b) => effPrice(a) - effPrice(b) || a.id - b.id,
      price_desc: (a, b) => effPrice(b) - effPrice(a) || a.id - b.id,
      name: (a, b) => a.name.localeCompare(b.name),
    }[sort] || ((a, b) => b.id - a.id);
    rows.sort(cmp);

    const total = rows.length;
    const { page, limit, offset } = pagination(filters, { defaultLimit: 24, maxLimit: 60 });
    const pageRows = rows.slice(offset, offset + limit).map((p) => this.productCard(p));
    return { rows: pageRows, total, page, limit };
  }

  productCard(p) {
    const images = this.d.product_images.filter((i) => i.product_id === p.id)
      .sort((a, b) => (b.is_primary - a.is_primary) || (a.sort_order - b.sort_order) || (a.id - b.id));
    const variants = this.d.product_variants.filter((v) => v.product_id === p.id);
    const cat = this.d.categories.find((c) => c.id === p.category_id);
    return {
      id: p.id, name: p.name, slug: p.slug, price: money(p.price), discount_price: p.discount_price != null ? money(p.discount_price) : null,
      effective_price: money(effPrice(p)), is_new: !!p.is_new, is_featured: !!p.is_featured, is_active: !!p.is_active,
      category_id: p.category_id, category_slug: cat ? cat.slug : null, category_name: cat ? cat.name : null,
      primary_image: images[0] ? images[0].url : null,
      total_stock: variants.reduce((s, v) => s + v.stock, 0),
      rating: Number(p.rating) || 0, review_count: p.review_count || 0, created_at: p.created_at,
    };
  }

  async getProductById(id, { includeInactive = false } = {}) {
    const p = this.d.products.find((x) => x.id === Number(id));
    if (!p || (!includeInactive && p.is_active !== 1)) return null;
    return this.productDetail(p);
  }
  async getProductBySlug(slug, { includeInactive = false } = {}) {
    const p = this.d.products.find((x) => x.slug === slug);
    if (!p || (!includeInactive && p.is_active !== 1)) return null;
    return this.productDetail(p);
  }
  productDetail(p) {
    const images = this.d.product_images.filter((i) => i.product_id === p.id)
      .sort((a, b) => (b.is_primary - a.is_primary) || (a.sort_order - b.sort_order) || (a.id - b.id))
      .map(({ id, url, alt_text, sort_order, is_primary }) => ({ id, url, alt_text, sort_order, is_primary: !!is_primary }));
    const variants = this.d.product_variants.filter((v) => v.product_id === p.id)
      .sort((a, b) => a.colour.localeCompare(b.colour) || a.size.localeCompare(b.size))
      .map((v) => ({ id: v.id, sku: v.sku, size: v.size, colour: v.colour, stock: v.stock, low_stock_threshold: v.low_stock_threshold }));
    const cat = this.d.categories.find((c) => c.id === p.category_id);
    const col = this.d.collections.find((c) => c.id === p.collection_id);
    return {
      ...this.productCard(p),
      description: p.description,
      collection_id: p.collection_id, collection_slug: col ? col.slug : null, collection_name: col ? col.name : null,
      images, variants,
      colours: [...new Set(variants.map((v) => v.colour))],
      sizes: [...new Set(variants.map((v) => v.size))],
      total_stock: variants.reduce((s, v) => s + v.stock, 0),
    };
  }
  async relatedProducts(product, limit = 4) {
    return (await this.listProducts({ category: product.category_slug || '', limit: 10 }))
      .rows.filter((p) => p.id !== product.id).slice(0, limit);
  }

  async createProduct(data) {
    const { images = [], variants = [], ...fields } = data;
    if (await this.findProductBySlug(fields.slug)) throw httpError(409, 'Product slug already exists.');
    const p = this.insert('products', { is_active: 1, discount_price: null, description: null, ...fields });
    images.forEach((url, i) => this.insert('product_images', {
      product_id: p.id, url, alt_text: p.name, sort_order: i, is_primary: i === 0 ? 1 : 0,
    }));
    for (const v of variants) this.addVariant(p.id, v);
    return this.productDetail(p);
  }
  async findProductBySlug(slug) { return this.d.products.find((p) => p.slug === slug) || null; }
  async findProductById(id) { return this.d.products.find((p) => p.id === Number(id)) || null; }

  async updateProduct(id, data) {
    const { images, variants, ...fields } = data;
    const p = await this.findProductById(id); if (!p) throw httpError(404, 'Product not found.');
    Object.assign(p, fields, { updated_at: now() });
    if (Array.isArray(images)) {
      this.d.product_images = this.d.product_images.filter((i) => i.product_id !== p.id);
      images.forEach((url, i) => this.insert('product_images', { product_id: p.id, url, alt_text: p.name, sort_order: i, is_primary: i === 0 ? 1 : 0 }));
    }
    if (Array.isArray(variants)) {
      const keep = new Set(variants.filter((v) => v.id).map((v) => Number(v.id)));
      this.d.product_variants = this.d.product_variants.filter((v) => v.product_id !== p.id || keep.has(v.id));
      for (const v of variants) { if (v.id) await this.updateVariant(v.id, v); else this.addVariant(p.id, v); }
    }
    return this.productDetail(p);
  }
  async archiveProduct(id, isActive) {
    const p = await this.findProductById(id); if (!p) throw httpError(404, 'Product not found.');
    p.is_active = isActive ? 1 : 0; p.updated_at = now();
    return this.productDetail(p);
  }
  async deleteProduct(id) {
    const p = await this.findProductById(id); if (!p) throw httpError(404, 'Product not found.');
    this.d.products = this.d.products.filter((x) => x.id !== p.id);
    this.d.product_images = this.d.product_images.filter((i) => i.product_id !== p.id);
    this.d.product_variants = this.d.product_variants.filter((v) => v.product_id !== p.id);
    return true;
  }

  // --------------------------------------------------------------- images
  async addProductImage(productId, { url, alt_text = null, is_primary = false }) {
    const count = this.d.product_images.filter((i) => i.product_id === productId).length;
    return this.insert('product_images', {
      product_id: productId, url, alt_text, sort_order: count,
      is_primary: is_primary || count === 0 ? 1 : 0,
    });
  }
  async deleteProductImage(id) {
    const img = this.d.product_images.find((i) => i.id === Number(id));
    if (!img) throw httpError(404, 'Image not found.');
    this.d.product_images = this.d.product_images.filter((i) => i.id !== img.id);
    return true;
  }
  async setPrimaryImage(productId, imageId) {
    this.d.product_images.forEach((i) => { if (i.product_id === Number(productId)) i.is_primary = i.id === Number(imageId) ? 1 : 0; });
    return true;
  }

  // ------------------------------------------------------------- variants
  async listVariants(productId) { return this.d.product_variants.filter((v) => v.product_id === Number(productId)); }
  async findVariant(id) { return this.d.product_variants.find((v) => v.id === Number(id)) || null; }
  addVariant(productId, v) {
    const dup = this.d.product_variants.find((x) => x.product_id === productId && x.size === v.size && x.colour === v.colour);
    if (dup) { dup.stock = v.stock ?? dup.stock; return dup; }
    return this.insert('product_variants', {
      product_id: productId, sku: v.sku || `SKU-${productId}-${slugify(v.size)}-${slugify(v.colour)}`,
      size: v.size || 'One Size', colour: v.colour || 'Natural', stock: Number(v.stock) || 0, low_stock_threshold: v.low_stock_threshold ?? 5,
    });
  }
  async createVariant(productId, v) {
    const p = await this.findProductById(productId); if (!p) throw httpError(404, 'Product not found.');
    return this.addVariant(productId, v);
  }
  async updateVariant(id, fields) {
    const v = await this.findVariant(id); if (!v) throw httpError(404, 'Variant not found.');
    Object.assign(v, fields, { updated_at: now() });
    if (v.stock < 0) v.stock = 0;
    return v;
  }
  async deleteVariant(id) {
    const v = await this.findVariant(id); if (!v) throw httpError(404, 'Variant not found.');
    this.d.product_variants = this.d.product_variants.filter((x) => x.id !== v.id);
    this.d.cart_items = this.d.cart_items.filter((ci) => ci.variant_id !== v.id);
    return true;
  }

  /** Atomic stock decrement — refuses if insufficient stock (no overselling). */
  async decrementStock(variantId, qty) {
    const v = await this.findVariant(variantId);
    if (!v) throw httpError(400, 'Product variant no longer exists.');
    if (v.stock < qty) throw httpError(409, `Insufficient stock for ${v.sku} (only ${v.stock} left).`);
    v.stock -= qty;
    v.updated_at = now();
    return v;
  }
  async adjustStock(variantId, delta, reason, actorId = null, orderId = null) {
    const v = await this.findVariant(variantId);
    if (!v) throw httpError(404, 'Variant not found.');
    const next = v.stock + delta;
    if (next < 0) throw httpError(409, 'Stock cannot go below zero.');
    v.stock = next; v.updated_at = now();
    this.insert('inventory_movements', { variant_id: v.id, order_id: orderId, change_qty: delta, reason, actor_id: actorId });
    return v;
  }
  async listVariantsAdmin({ q = '', lowStock = false, page = 1, limit = 24 } = {}) {
    let rows = this.d.product_variants.slice();
    if (q) {
      const s = q.toLowerCase();
      rows = rows.filter((v) => {
        const p = this.d.products.find((x) => x.id === v.product_id);
        return v.sku.toLowerCase().includes(s) || v.size.toLowerCase().includes(s) || v.colour.toLowerCase().includes(s) || (p && p.name.toLowerCase().includes(s));
      });
    }
    if (lowStock) rows = rows.filter((v) => v.stock <= v.low_stock_threshold);
    rows.sort((a, b) => a.stock - b.stock || a.id - b.id);
    const total = rows.length;
    const { offset, limit: lim } = pagination({ page, limit }, { defaultLimit: 24, maxLimit: 60 });
    const pageRows = rows.slice(offset, offset + lim).map((v) => {
      const p = this.d.products.find((x) => x.id === v.product_id);
      return { ...v, product_id: v.product_id, product_name: p ? p.name : null, product_slug: p ? p.slug : null, is_low: v.stock <= v.low_stock_threshold };
    });
    return { rows: pageRows, total, page, limit: lim };
  }
  async lowStockVariants(limit = 20) {
    return this.d.product_variants.filter((v) => v.stock <= v.low_stock_threshold)
      .sort((a, b) => a.stock - b.stock).slice(0, limit)
      .map((v) => {
        const p = this.d.products.find((x) => x.id === v.product_id);
        return { ...v, product_name: p ? p.name : null };
      });
  }
  async listMovements({ page = 1, limit = 24 } = {}) {
    const rows = this.d.inventory_movements.slice().sort((a, b) => b.id - a.id);
    const total = rows.length;
    const { offset, limit: lim } = pagination({ page, limit }, { defaultLimit: 24, maxLimit: 60 });
    return { rows: rows.slice(offset, offset + lim).map((m) => {
      const v = this.d.product_variants.find((x) => x.id === m.variant_id);
      const p = v && this.d.products.find((x) => x.id === v.product_id);
      return { ...m, sku: v ? v.sku : null, product_name: p ? p.name : null };
    }), total, page, limit: lim };
  }

  // ----------------------------------------------------------------- cart
  async findCart({ userId = null, guestKey = null }) {
    if (userId) {
      const c = this.d.carts.find((x) => x.user_id === Number(userId));
      if (c) return c;
    }
    if (guestKey) return this.d.carts.find((x) => x.guest_key === guestKey) || null;
    return null;
  }
  async getOrCreateCart({ userId = null, guestKey = null }) {
    let cart = userId ? this.d.carts.find((c) => c.user_id === Number(userId)) : null;
    if (!cart && guestKey) cart = this.d.carts.find((c) => c.guest_key === guestKey);
    if (!cart) {
      cart = this.insert('carts', { user_id: userId ? Number(userId) : null, guest_key: guestKey || null });
    } else if (userId && cart.user_id == null && guestKey && !cart.guest_key) {
      cart.guest_key = guestKey;
    }
    return cart;
  }
  async getCartItems(cartId) {
    return this.d.cart_items.filter((ci) => ci.cart_id === Number(cartId)).map((ci) => {
      const v = this.d.product_variants.find((x) => x.id === ci.variant_id);
      const p = v && this.d.products.find((x) => x.id === v.product_id);
      if (!v || !p) return null;
      const img = this.d.product_images.filter((i) => i.product_id === p.id)
        .sort((a, b) => (b.is_primary - a.is_primary) || (a.sort_order - b.sort_order))[0];
      return {
        id: ci.id, cart_id: ci.cart_id, variant_id: v.id, qty: ci.qty,
        product_id: p.id, product_name: p.name, product_slug: p.slug, image: img ? img.url : null,
        size: v.size, colour: v.colour, sku: v.sku, stock: v.stock,
        unit_price: money(effPrice(p)), list_price: money(p.price),
        line_total: money(effPrice(p) * ci.qty), is_active: !!p.is_active,
      };
    }).filter(Boolean);
  }
  async findCartItem(cartId, variantId) {
    return this.d.cart_items.find((ci) => ci.cart_id === Number(cartId) && ci.variant_id === Number(variantId)) || null;
  }
  async addCartItem(cartId, variantId, qty) {
    const existing = await this.findCartItem(cartId, variantId);
    if (existing) { existing.qty += qty; existing.updated_at = now(); return existing; }
    return this.insert('cart_items', { cart_id: Number(cartId), variant_id: Number(variantId), qty });
  }
  async updateCartItem(itemId, qty) {
    const ci = this.d.cart_items.find((x) => x.id === Number(itemId));
    if (!ci) throw httpError(404, 'Cart item not found.');
    if (qty <= 0) return this.removeCartItem(itemId);
    ci.qty = qty; ci.updated_at = now();
    return ci;
  }
  async removeCartItem(itemId) {
    this.d.cart_items = this.d.cart_items.filter((ci) => ci.id !== Number(itemId));
    return true;
  }
  async clearCart(cartId) {
    this.d.cart_items = this.d.cart_items.filter((ci) => ci.cart_id !== Number(cartId));
    return true;
  }
  async mergeCarts(sourceCartId, targetCartId) {
    if (Number(sourceCartId) === Number(targetCartId)) return;
    const items = await this.getCartItems(sourceCartId);
    for (const it of items) await this.addCartItem(targetCartId, it.variant_id, it.qty);
    await this.clearCart(sourceCartId);
    this.d.carts = this.d.carts.filter((c) => c.id !== Number(sourceCartId));
  }
  /** Bind an existing cart to a user after login/registration. */
  async bindCartToUser(cartId, userId) {
    const dup = this.d.carts.find((c) => c.user_id === Number(userId) && c.id !== Number(cartId));
    if (dup) { await this.mergeCarts(cartId, dup.id); return dup; }
    const cart = this.d.carts.find((c) => c.id === Number(cartId));
    if (cart) { cart.user_id = Number(userId); }
    return cart;
  }

  // ------------------------------------------------------------- wishlist
  async getOrCreateWishlist(userId) {
    let wl = this.d.wishlists.find((w) => w.user_id === Number(userId));
    if (!wl) wl = this.insert('wishlists', { user_id: Number(userId) });
    return wl;
  }
  async getWishlistItems(wishlistId) {
    return this.d.wishlist_items.filter((w) => w.wishlist_id === Number(wishlistId))
      .map((w) => {
        const p = this.d.products.find((x) => x.id === w.product_id);
        return p ? this.productCard(p) : null;
      }).filter(Boolean);
  }
  async addWishlistItem(wishlistId, productId) {
    const exists = this.d.wishlist_items.find((w) => w.wishlist_id === Number(wishlistId) && w.product_id === Number(productId));
    if (exists) return exists;
    return this.insert('wishlist_items', { wishlist_id: Number(wishlistId), product_id: Number(productId) });
  }
  async removeWishlistItem(wishlistId, productId) {
    this.d.wishlist_items = this.d.wishlist_items.filter(
      (w) => !(w.wishlist_id === Number(wishlistId) && w.product_id === Number(productId))
    );
    return true;
  }

  // --------------------------------------------------------------- orders
  async findOrderByNumber(orderNumber) { return this.d.orders.find((o) => o.order_number === orderNumber) || null; }
  async findOrderById(id) { return this.d.orders.find((o) => o.id === Number(id)) || null; }

  async createOrder({ userId, addressId, subtotal, shipping, total, items, shippingMethod, notes }) {
    const order = this.insert('orders', {
      order_number: orderNumber(), user_id: Number(userId), address_id: addressId || null,
      subtotal: money(subtotal), shipping: money(shipping), total: money(total),
      status: 'pending', payment_status: 'pending', shipping_method: shippingMethod || 'standard', notes: notes || null,
    });
    for (const it of items) {
      await this.decrementStock(it.variant_id, it.qty);
      this.insert('order_items', {
        order_id: order.id, product_id: it.product_id, variant_id: it.variant_id,
        product_name: it.product_name, sku: it.sku, size: it.size, colour: it.colour,
        unit_price: money(it.unit_price), qty: it.qty, line_total: money(it.unit_price * it.qty),
      });
      this.insert('inventory_movements', { variant_id: it.variant_id, order_id: order.id, change_qty: -it.qty, reason: 'sale', actor_id: userId });
    }
    return order;
  }
  async getOrderItems(orderId) { return this.d.order_items.filter((i) => i.order_id === Number(orderId)); }

  orderView(o) {
    const u = this.d.users.find((x) => x.id === o.user_id);
    const a = this.d.addresses.find((x) => x.id === o.address_id);
    const payment = this.d.payments.find((p) => p.order_id === o.id) || null;
    return {
      ...o, subtotal: money(o.subtotal), shipping: money(o.shipping), total: money(o.total),
      customer_name: u ? u.name : null, customer_email: u ? u.email : null, customer_phone: u ? u.phone : null,
      address: a ? { label: a.label, full_name: a.full_name, street: a.street, city: a.city, state: a.state, postal_code: a.postal_code, country: a.country, phone: a.phone } : null,
      payment: payment ? { ...payment, amount: money(payment.amount) } : null,
    };
  }
  async getOrderDetail(id) {
    const o = await this.findOrderById(id); if (!o) return null;
    return { ...this.orderView(o), items: await this.getOrderItems(o.id) };
  }
  async listOrdersByUser(userId, { page = 1, limit = 10 } = {}) {
    let rows = this.d.orders.filter((o) => o.user_id === Number(userId)).sort((a, b) => b.id - a.id);
    const total = rows.length;
    const { offset, limit: lim } = pagination({ page, limit }, { defaultLimit: 10, maxLimit: 60 });
    const items = await Promise.all(rows.slice(offset, offset + lim).map(async (o) => ({ ...this.orderView(o), items: await this.getOrderItems(o.id) })));
    return { rows: items, total, page, limit: lim };
  }
  async listOrdersAdmin({ status = '', q = '', page = 1, limit = 20 } = {}) {
    let rows = this.d.orders.slice();
    if (status) rows = rows.filter((o) => o.status === status);
    if (q) {
      const s = q.toLowerCase();
      rows = rows.filter((o) => {
        const u = this.d.users.find((x) => x.id === o.user_id);
        return o.order_number.toLowerCase().includes(s) || (u && (u.name.toLowerCase().includes(s) || u.email.toLowerCase().includes(s)));
      });
    }
    rows.sort((a, b) => b.id - a.id);
    const total = rows.length;
    const { offset, limit: lim } = pagination({ page, limit }, { defaultLimit: 20, maxLimit: 60 });
    const pageRows = rows.slice(offset, offset + lim).map((o) => {
      const v = this.orderView(o);
      v.item_count = this.d.order_items.filter((i) => i.order_id === o.id).reduce((s, i) => s + i.qty, 0);
      return v;
    });
    return { rows: pageRows, total, page, limit: lim };
  }
  async updateOrderStatus(id, status, paymentStatus) {
    const o = await this.findOrderById(id); if (!o) throw httpError(404, 'Order not found.');
    o.status = status; o.updated_at = now();
    if (paymentStatus) o.payment_status = paymentStatus;
    return o;
  }
  /** Compensating restock used by cancel/refund flows. */
  async restockOrder(orderId, actorId, reason) {
    const items = await this.getOrderItems(orderId);
    for (const it of items) {
      if (it.variant_id && this.d.product_variants.some((v) => v.id === it.variant_id)) {
        await this.adjustStock(it.variant_id, it.qty, reason, actorId, orderId);
      }
    }
    return items.length;
  }

  // ------------------------------------------------------------- payments
  async createPayment({ orderId, provider, providerRef = null, amount, currency = 'USD', method = null, status = 'pending' }) {
    return this.insert('payments', { order_id: orderId, provider, provider_ref: providerRef, amount: money(amount), currency, status, method });
  }
  async findPaymentByOrder(orderId) { return this.d.payments.find((p) => p.order_id === Number(orderId)) || null; }
  async updatePayment(id, fields) {
    const p = this.d.payments.find((x) => x.id === Number(id)); if (!p) throw httpError(404, 'Payment not found.');
    Object.assign(p, fields, { updated_at: now() });
    return p;
  }

  // -------------------------------------------------- dashboard & reports
  async dashboardStats() {
    const paid = this.d.orders.filter((o) => o.payment_status === 'paid' || o.payment_status === 'refunded');
    const revenue = paid.reduce((s, o) => s + (o.payment_status === 'refunded' ? 0 : money(o.total)), 0);
    const recent = this.d.orders.slice().sort((a, b) => b.id - a.id).slice(0, 8).map((o) => {
      const v = this.orderView(o);
      v.item_count = this.d.order_items.filter((i) => i.order_id === o.id).reduce((s, i) => s + i.qty, 0);
      return v;
    });
    return {
      total_products: this.d.products.length,
      total_customers: this.d.users.filter((u) => u.role === 'customer').length,
      total_orders: this.d.orders.length,
      revenue: money(revenue),
      pending_orders: this.d.orders.filter((o) => o.status === 'pending').length,
      low_stock_count: this.d.product_variants.filter((v) => v.stock <= v.low_stock_threshold).length,
      recent_orders: recent,
    };
  }
  async salesByMonth(months = 6) {
    const buckets = [];
    const d = new Date();
    for (let i = months - 1; i >= 0; i--) {
      const dt = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1));
      buckets.push({ month: `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`, label: dt.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }), revenue: 0, orders: 0 });
    }
    for (const o of this.d.orders) {
      if (o.payment_status !== 'paid') continue;
      const key = String(o.created_at).slice(0, 7);
      const b = buckets.find((x) => x.month === key);
      if (b) { b.revenue = money(b.revenue + o.total); b.orders += 1; }
    }
    return buckets;
  }
  async bestSellers(limit = 8) {
    const map = new Map();
    for (const it of this.d.order_items) {
      const cur = map.get(it.product_name) || { product_name: it.product_name, qty: 0, revenue: 0 };
      cur.qty += it.qty; cur.revenue = money(cur.revenue + it.line_total);
      map.set(it.product_name, cur);
    }
    return [...map.values()].sort((a, b) => b.qty - a.qty).slice(0, limit);
  }
  async inventoryReport() {
    const rows = this.d.product_variants.map((v) => {
      const p = this.d.products.find((x) => x.id === v.product_id);
      return { ...v, product_name: p ? p.name : null, product_slug: p ? p.slug : null, is_low: v.stock <= v.low_stock_threshold };
    }).sort((a, b) => a.stock - b.stock);
    const value = rows.reduce((s, v) => {
      const p = this.d.products.find((x) => x.id === v.product_id);
      return s + (p ? effPrice(p) * v.stock : 0);
    }, 0);
    return { rows, total_units: rows.reduce((s, v) => s + v.stock, 0), stock_value: money(value) };
  }

  // ------------------------------------------------------ demo order seed
  buildDemoOrders() {
    const customer = this.d.users.find((u) => u.role === 'customer');
    if (!customer) return;
    const variants = this.d.product_variants.filter((v) => v.stock > 6);
    const statuses = ['delivered', 'delivered', 'shipped', 'processing', 'pending', 'delivered'];
    const d = new Date();
    for (let i = 0; i < 6; i++) {
      const created = new Date(d.getTime() - (i * 17 + 4) * 86400000);
      const items = [variants[(i * 3) % variants.length], variants[(i * 5 + 2) % variants.length]].filter(Boolean)
        .map((v, idx) => {
          const p = this.d.products.find((x) => x.id === v.product_id);
          const qty = idx === 0 ? 1 : 2;
          return { variant: v, product: p, qty };
        });
      const subtotal = items.reduce((s, it) => s + effPrice(it.product) * it.qty, 0);
      const shipping = subtotal >= 150 ? 0 : 9.95;
      const order = this.insert('orders', {
        order_number: orderNumber(), user_id: customer.id, address_id: this.d.addresses.find((a) => a.user_id === customer.id)?.id || null,
        subtotal: money(subtotal), shipping: money(shipping), total: money(subtotal + shipping),
        status: statuses[i], payment_status: statuses[i] === 'pending' ? 'pending' : 'paid',
        shipping_method: 'standard', notes: null, created_at: now().slice(0, 10) === now().slice(0, 10) ? isoAgo(created) : isoAgo(created), updated_at: isoAgo(created),
      });
      let lineTotal = 0;
      for (const it of items) {
        const unit = effPrice(it.product);
        lineTotal += unit * it.qty;
        this.insert('order_items', {
          order_id: order.id, product_id: it.product.id, variant_id: it.variant.id,
          product_name: it.product.name, sku: it.variant.sku, size: it.variant.size, colour: it.variant.colour,
          unit_price: money(unit), qty: it.qty, line_total: money(unit * it.qty),
        });
        if (order.payment_status === 'paid') {
          this.insert('inventory_movements', { variant_id: it.variant.id, order_id: order.id, change_qty: -it.qty, reason: 'sale', actor_id: customer.id, created_at: isoAgo(created) });
        }
      }
      if (order.payment_status === 'paid') {
        this.insert('payments', {
          order_id: order.id, provider: 'demo', provider_ref: `demo_${order.order_number}`,
          amount: money(subtotal + shipping), currency: 'USD', status: 'paid', method: 'card',
          created_at: isoAgo(created), updated_at: isoAgo(created),
        });
      }
    }
  }
}

// ------------------------------------------------------------------ utils
function dseq(d, table) { d.seq[table] = (d.seq[table] || 0) + 1; }
function stripHash(u) { const { password_hash, ...rest } = u; return rest; }
function catSlug(d, p) { const c = d.categories.find((x) => x.id === p.category_id); return c ? c.slug : null; }
function colSlug(d, p) { const c = d.collections.find((x) => x.id === p.collection_id); return c ? c.slug : null; }
function isoAgo(date) { return date.toISOString().replace('T', ' ').slice(0, 19); }

module.exports = { MemoryRepo };
