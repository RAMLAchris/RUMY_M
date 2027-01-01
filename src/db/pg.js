'use strict';
/**
 * MySQL repository — the real database driver.
 *
 * Rules enforced here:
 *  - Every query uses bound parameters (prepared statements) → no SQL injection.
 *  - Multi-step writes run inside `tx()` transactions → no partial records.
 *  - Stock decrements use conditional UPDATE (`AND stock >= ?`) so two
 *    concurrent checkouts can never oversell a variant.
 *  - Client-sent prices are never written to orders; `unit_price` comes from
 *    the products table at purchase time.
 */
const { execute, getPool, withTransaction, withLock, runOn } = require('../pgPool');
const { httpError } = require('../errors');
const { money, pagination, orderNumber, slugify } = require('../utils/helpers');

const effPriceSQL = 'COALESCE(p.discount_price, p.price)';

let NEWSLETTER_READY = false;

class PgRepo {
  constructor(conn = null) {
    this.mode = 'postgres';
    this.conn = conn;
  }

  async _run(sql, params = []) {
    if (this.conn) {
      const [result] = await this.conn.execute(sql, params);
      return result;
    }
    return execute(sql, params);
  }

  async _get(sql, params = []) {
    const rows = await this._run(sql, params);
    return rows[0] || null;
  }

  async ping() { await getPool().query('SELECT 1'); return true; }

  /** Fresh (empty) database → load canonical seed data once. */
  async ensureSeeded() {
    const row = await this._get('SELECT COUNT(*) AS c FROM users');
    if (Number(row.c) === 0) {
      const { seedDatabase } = require('./seedCore');
      console.log('[db] Empty database detected — loading seed data...');
      await seedDatabase(this);
    }
  }

  /** Atomic unit of work. Nested calls reuse the same connection. */
  async tx(fn) {
    if (this.conn) return fn(this);
    return withTransaction((conn) => fn(new PgRepo(conn)));
  }

  /**
   * Serverless-safe bootstrap: under a session advisory lock, create the
   * schema when missing and load seed data when empty. Concurrent cold
   * starts serialise here, so two lambdas can never double-seed.
   */
  async ensureReady() {
    // Fast path: if schema + seed data already exist, skip the advisory lock.
    const fast = await getPool().query("SELECT to_regclass('public.products') AS t");
    if (fast.rows[0].t) {
      const cnt = await getPool().query('SELECT 1 FROM categories LIMIT 1');
      if (cnt.rowCount > 0) return;
    }
    await withLock(async (client) => {
      // Run everything on the locked client. Using the shared pool here would
      // wait forever on Vercel (max 1 connection, already held by this lock).
      const scoped = new PgRepo({ execute: async (sql, params = []) => [await runOn(client, sql, params)] });
      const reg = await client.query("SELECT to_regclass('public.products') AS t");
      if (!reg.rows[0].t) {
        const fs = require('fs');
        const path = require('path');
        const ddl = fs.readFileSync(path.join(__dirname, '..', '..', 'db', 'schema.pg.sql'), 'utf8');
        console.log('[db] Empty database — applying db/schema.pg.sql ...');
        await client.query(ddl);
      }
      await scoped.ensureSeeded();
    });
  }

  // ------------------------------------------------------------------ users
  // NOTE: these return the raw row including password_hash — the auth service
  // needs it to verify logins. Never return these objects straight to a
  // client: controllers go through authService.publicUser() (field allow-list).
  async findUserByEmail(email) {
    return this._get('SELECT * FROM users WHERE email = ? LIMIT 1', [email]);
  }
  async findUserById(id) {
    return this._get('SELECT * FROM users WHERE id = ? LIMIT 1', [Number(id)]);
  }
  async createUser(data) {
    try {
      const res = await this._run(
        'INSERT INTO users (name, email, password_hash, role, phone, status) VALUES (?, ?, ?, ?, ?, ?)',
        [data.name, data.email, data.password_hash, data.role || 'customer', data.phone || null, 'active']
      );
      return this.findUserById(res.insertId);
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') throw httpError(409, 'An account with this email already exists.');
      throw err;
    }
  }
  async updateUser(id, fields) {
    const keys = Object.keys(fields);
    if (!keys.length) return this.findUserById(id);
    const sql = `UPDATE users SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`;
    await this._run(sql, [...keys.map((k) => fields[k]), Number(id)]);
    return this.findUserById(id);
  }
  async listUsers({ q = '', role = '', page = 1, limit = 20 } = {}) {
    const where = ['1=1']; const params = [];
    if (role) { where.push('role = ?'); params.push(role); }
    if (q) { where.push('(name ILIKE ? OR email ILIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
    const w = where.join(' AND ');
    const total = Number((await this._get(`SELECT COUNT(*) AS c FROM users WHERE ${w}`, params)).c);
    const { offset, limit: lim } = pagination({ page, limit }, { defaultLimit: 20, maxLimit: 60 });
    const rows = await this._run(
      `SELECT id, name, email, role, phone, status, created_at, updated_at FROM users WHERE ${w}
       ORDER BY id DESC LIMIT ${lim} OFFSET ${offset}`, params
    );
    return { rows, total, page: Number(page) || 1, limit: lim };
  }

  // ------------------------------------------------------------- addresses
  async listAddresses(userId) {
    return this._run('SELECT * FROM addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC', [Number(userId)]);
  }
  async findAddress(id, userId) {
    const a = await this._get('SELECT * FROM addresses WHERE id = ? AND user_id = ?', [Number(id), Number(userId)]);
    if (!a) throw httpError(404, 'Address not found.');
    return a;
  }
  async createAddress(userId, data) {
    if (data.is_default) await this._run('UPDATE addresses SET is_default = 0 WHERE user_id = ?', [Number(userId)]);
    const existing = await this._get('SELECT COUNT(*) AS c FROM addresses WHERE user_id = ?', [Number(userId)]);
    const makeDefault = data.is_default || Number(existing.c) === 0 ? 1 : 0;
    const res = await this._run(
      `INSERT INTO addresses (user_id, label, full_name, street, city, state, postal_code, country, phone, is_default)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [Number(userId), data.label || 'Home', data.full_name, data.street, data.city, data.state || '',
       data.postal_code || '', data.country || '', data.phone || null, makeDefault]
    );
    return this._get('SELECT * FROM addresses WHERE id = ?', [res.insertId]);
  }
  async updateAddress(id, userId, data) {
    await this.findAddress(id, userId);
    if (data.is_default) await this._run('UPDATE addresses SET is_default = 0 WHERE user_id = ?', [Number(userId)]);
    const fields = ['label', 'full_name', 'street', 'city', 'state', 'postal_code', 'country', 'phone'];
    const sets = []; const params = [];
    for (const f of fields) if (data[f] !== undefined) { sets.push(`${f} = ?`); params.push(data[f]); }
    if (data.is_default !== undefined) { sets.push('is_default = ?'); params.push(data.is_default ? 1 : 0); }
    if (sets.length) await this._run(`UPDATE addresses SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`, [...params, Number(id), Number(userId)]);
    return this._get('SELECT * FROM addresses WHERE id = ?', [Number(id)]);
  }
  async deleteAddress(id, userId) {
    await this.findAddress(id, userId);
    await this._run('DELETE FROM addresses WHERE id = ? AND user_id = ?', [Number(id), Number(userId)]);
    return true;
  }

  // ----------------------------------------------------------- categories
  async listCategories() { return this._run('SELECT * FROM categories ORDER BY sort_order, id'); }
  async findCategoryBySlug(slug) { return this._get('SELECT * FROM categories WHERE slug = ?', [slug]); }
  async findCategoryById(id) { return this._get('SELECT * FROM categories WHERE id = ?', [Number(id)]); }
  async createCategory(data) {
    try {
      const res = await this._run(
        'INSERT INTO categories (name, slug, description, image_url, sort_order) VALUES (?, ?, ?, ?, ?)',
        [data.name, data.slug, data.description || null, data.image_url || null, data.sort_order || 0]
      );
      return this.findCategoryById(res.insertId);
    } catch (err) { if (err.code === 'ER_DUP_ENTRY') throw httpError(409, 'Category slug already exists.'); throw err; }
  }
  async updateCategory(id, data) {
    const c = await this.findCategoryById(id); if (!c) throw httpError(404, 'Category not found.');
    await this._run(
      'UPDATE categories SET name = ?, slug = ?, description = ?, image_url = ?, sort_order = ? WHERE id = ?',
      [data.name ?? c.name, data.slug ?? c.slug, data.description ?? c.description, data.image_url ?? c.image_url, data.sort_order ?? c.sort_order, Number(id)]
    );
    return this.findCategoryById(id);
  }
  async deleteCategory(id) {
    const c = await this.findCategoryById(id); if (!c) throw httpError(404, 'Category not found.');
    await this._run('DELETE FROM categories WHERE id = ?', [Number(id)]); // products.category_id → SET NULL
    return true;
  }

  // ---------------------------------------------------------- collections
  async listCollections() { return this._run('SELECT * FROM collections ORDER BY id'); }
  async findCollectionById(id) { return this._get('SELECT * FROM collections WHERE id = ?', [Number(id)]); }
  async findCollectionBySlug(slug) { return this._get('SELECT * FROM collections WHERE slug = ?', [slug]); }
  async createCollection(data) {
    const res = await this._run('INSERT INTO collections (name, slug, description, image_url) VALUES (?, ?, ?, ?)',
      [data.name, data.slug, data.description || null, data.image_url || null]);
    return this.findCollectionById(res.insertId);
  }
  async updateCollection(id, data) {
    const c = await this.findCollectionById(id); if (!c) throw httpError(404, 'Collection not found.');
    await this._run('UPDATE collections SET name = ?, slug = ?, description = ?, image_url = ? WHERE id = ?',
      [data.name ?? c.name, data.slug ?? c.slug, data.description ?? c.description, data.image_url ?? c.image_url, Number(id)]);
    return this.findCollectionById(id);
  }
  async deleteCollection(id) {
    const c = await this.findCollectionById(id); if (!c) throw httpError(404, 'Collection not found.');
    await this._run('DELETE FROM collections WHERE id = ?', [Number(id)]);
    return true;
  }

  // -------------------------------------------------------------- products
  _cardSelect() {
    return `SELECT p.id, p.name, p.slug, p.price, p.discount_price, p.is_new, p.is_featured, p.is_active,
      p.category_id, p.collection_id, p.rating, p.review_count, p.created_at, p.updated_at,
      cat.slug AS category_slug, cat.name AS category_name,
      (SELECT url FROM product_images pi WHERE pi.product_id = p.id ORDER BY pi.is_primary DESC, pi.sort_order ASC, pi.id ASC LIMIT 1) AS primary_image,
      ${effPriceSQL} AS effective_price,
      (SELECT COALESCE(SUM(v.stock), 0) FROM product_variants v WHERE v.product_id = p.id) AS total_stock
    FROM products p LEFT JOIN categories cat ON cat.id = p.category_id`;
  }

  async listProducts(filters = {}) {
    const {
      q = '', category = '', collection = '', minPrice, maxPrice,
      size = [], colour = [], inStock = false, isNew = false, isFeatured = false,
      sort = 'newest', includeInactive = false, ids = null,
    } = filters;
    const where = []; const params = [];
    if (!includeInactive) where.push('p.is_active = 1');
    if (ids && ids.length) { where.push(`p.id IN (${ids.map(() => '?').join(',')})`); params.push(...ids.map(Number)); }
    if (q) { where.push('(p.name ILIKE ? OR p.description ILIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
    if (category) { where.push('cat.slug = ?'); params.push(category); }
    if (collection) { where.push('p.collection_id = (SELECT id FROM collections WHERE slug = ?)'); params.push(collection); }
    if (minPrice !== undefined && minPrice !== '' && minPrice != null) { where.push(`${effPriceSQL} >= ?`); params.push(Number(minPrice)); }
    if (maxPrice !== undefined && maxPrice !== '' && maxPrice != null) { where.push(`${effPriceSQL} <= ?`); params.push(Number(maxPrice)); }
    if (size.length) { where.push(`EXISTS (SELECT 1 FROM product_variants vs WHERE vs.product_id = p.id AND vs.size IN (${size.map(() => '?').join(',')}))`); params.push(...size); }
    if (colour.length) { where.push(`EXISTS (SELECT 1 FROM product_variants vc WHERE vc.product_id = p.id AND vc.colour IN (${colour.map(() => '?').join(',')}))`); params.push(...colour); }
    if (inStock) where.push('EXISTS (SELECT 1 FROM product_variants vi WHERE vi.product_id = p.id AND vi.stock > 0)');
    if (isNew) where.push('p.is_new = 1');
    if (isFeatured) where.push('p.is_featured = 1');
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const total = Number((await this._get(`SELECT COUNT(*) AS c FROM products p LEFT JOIN categories cat ON cat.id = p.category_id ${w}`, params)).c);
    const orderBy = {
      newest: 'p.created_at DESC, p.id DESC',
      price_asc: 'effective_price ASC, p.id ASC',
      price_desc: 'effective_price DESC, p.id DESC',
      name: 'p.name ASC',
    }[sort] || 'p.created_at DESC, p.id DESC';
    const { page, limit, offset } = pagination(filters, { defaultLimit: 24, maxLimit: 60 });
    const rows = await this._run(`${this._cardSelect()} ${w} ORDER BY ${orderBy} LIMIT ${limit} OFFSET ${offset}`, params);
    return { rows, total, page, limit };
  }

  async _detailFromRow(p) {
    if (!p) return null;
    const images = await this._run('SELECT id, url, alt_text, sort_order, is_primary FROM product_images WHERE product_id = ? ORDER BY is_primary DESC, sort_order ASC, id ASC', [p.id]);
    const variants = await this._run('SELECT id, sku, size, colour, stock, low_stock_threshold FROM product_variants WHERE product_id = ? ORDER BY colour, size', [p.id]);
    const extra = await this._get(
      `SELECT cat.slug AS category_slug, cat.name AS category_name, col.slug AS collection_slug, col.name AS collection_name
       FROM products p LEFT JOIN categories cat ON cat.id = p.category_id LEFT JOIN collections col ON col.id = p.collection_id WHERE p.id = ?`, [p.id]);
    return {
      ...p, price: money(p.price), discount_price: p.discount_price != null ? money(p.discount_price) : null,
      effective_price: money(p.discount_price != null ? p.discount_price : p.price),
      rating: Number(p.rating) || 0, is_new: !!p.is_new, is_featured: !!p.is_featured, is_active: !!p.is_active,
      ...extra,
      images: images.map((i) => ({ ...i, is_primary: !!i.is_primary })),
      variants,
      colours: [...new Set(variants.map((v) => v.colour))],
      sizes: [...new Set(variants.map((v) => v.size))],
      total_stock: variants.reduce((s, v) => s + v.stock, 0),
    };
  }

  async getProductById(id, { includeInactive = false } = {}) {
    const p = await this._get(`SELECT p.*, ${effPriceSQL} AS effective_price FROM products p WHERE p.id = ? ${includeInactive ? '' : 'AND p.is_active = 1'}`, [Number(id)]);
    return this._detailFromRow(p);
  }
  async getProductBySlug(slug, { includeInactive = false } = {}) {
    const p = await this._get(`SELECT p.*, ${effPriceSQL} AS effective_price FROM products p WHERE p.slug = ? ${includeInactive ? '' : 'AND p.is_active = 1'}`, [slug]);
    return this._detailFromRow(p);
  }
  async relatedProducts(product, limit = 4) {
    const { rows } = await this.listProducts({ category: product.category_slug || '', limit: 10 });
    return rows.filter((p) => p.id !== product.id).slice(0, limit);
  }
  async findProductBySlug(slug) { return this._get('SELECT * FROM products WHERE slug = ?', [slug]); }
  async findProductById(id) { return this._get('SELECT * FROM products WHERE id = ?', [Number(id)]); }

  async createProduct(data) {
    const { images = [], variants = [], ...fields } = data;
    try {
      const res = await this._run(
        `INSERT INTO products (category_id, collection_id, name, slug, description, price, discount_price, is_new, is_featured, is_active, rating, review_count)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 0)`,
        [fields.category_id || null, fields.collection_id || null, fields.name, fields.slug, fields.description || null,
         fields.price, fields.discount_price ?? null, fields.is_new ? 1 : 0, fields.is_featured ? 1 : 0]
      );
      const productId = res.insertId;
      for (let i = 0; i < images.length; i++) {
        await this._run('INSERT INTO product_images (product_id, url, alt_text, sort_order, is_primary) VALUES (?, ?, ?, ?, ?)',
          [productId, images[i].url ?? images[i], images[i].alt_text || fields.name, i, i === 0 ? 1 : 0]);
      }
      for (const v of variants) await this.createVariant(productId, v);
      return this.getProductById(productId);
    } catch (err) { if (err.code === 'ER_DUP_ENTRY') throw httpError(409, 'Product slug or SKU already exists.'); throw err; }
  }

  async updateProduct(id, data) {
    const { images, variants, ...fields } = data;
    const p = await this.findProductById(id); if (!p) throw httpError(404, 'Product not found.');
    const map = {
      category_id: 'category_id', collection_id: 'collection_id', name: 'name', slug: 'slug',
      description: 'description', price: 'price', discount_price: 'discount_price',
      is_new: 'is_new', is_featured: 'is_featured', is_active: 'is_active',
    };
    const sets = []; const params = [];
    for (const [k, col] of Object.entries(map)) {
      if (fields[k] !== undefined) {
        sets.push(`${col} = ?`);
        params.push(typeof fields[k] === 'boolean' ? (fields[k] ? 1 : 0) : fields[k]);
      }
    }
    if (sets.length) await this._run(`UPDATE products SET ${sets.join(', ')} WHERE id = ?`, [...params, Number(id)]);

    if (Array.isArray(images)) {
      await this._run('DELETE FROM product_images WHERE product_id = ?', [Number(id)]);
      for (let i = 0; i < images.length; i++) {
        await this._run('INSERT INTO product_images (product_id, url, alt_text, sort_order, is_primary) VALUES (?, ?, ?, ?, ?)',
          [Number(id), images[i].url ?? images[i], images[i].alt_text || p.name, i, i === 0 ? 1 : 0]);
      }
    }
    if (Array.isArray(variants)) {
      const keep = variants.filter((v) => v.id).map((v) => Number(v.id));
      if (keep.length) await this._run(`DELETE FROM product_variants WHERE product_id = ? AND id NOT IN (${keep.map(() => '?').join(',')})`, [Number(id), ...keep]);
      else await this._run('DELETE FROM product_variants WHERE product_id = ?', [Number(id)]);
      for (const v of variants) {
        if (v.id) await this.updateVariant(v.id, { size: v.size, colour: v.colour, stock: v.stock, low_stock_threshold: v.low_stock_threshold, sku: v.sku });
        else await this.createVariant(id, v);
      }
    }
    return this.getProductById(id);
  }
  async archiveProduct(id, isActive) {
    const p = await this.findProductById(id); if (!p) throw httpError(404, 'Product not found.');
    await this._run('UPDATE products SET is_active = ? WHERE id = ?', [isActive ? 1 : 0, Number(id)]);
    return this.getProductById(id, { includeInactive: true });
  }
  async deleteProduct(id) {
    const p = await this.findProductById(id); if (!p) throw httpError(404, 'Product not found.');
    await this._run('DELETE FROM products WHERE id = ?', [Number(id)]);
    return true;
  }

  // --------------------------------------------------------------- images
  async addProductImage(productId, { url, alt_text = null, is_primary = false }) {
    const count = Number((await this._get('SELECT COUNT(*) AS c FROM product_images WHERE product_id = ?', [Number(productId)])).c);
    const res = await this._run('INSERT INTO product_images (product_id, url, alt_text, sort_order, is_primary) VALUES (?, ?, ?, ?, ?)',
      [Number(productId), url, alt_text, count, (is_primary || count === 0) ? 1 : 0]);
    if (is_primary) await this.setPrimaryImage(productId, res.insertId);
    return this._get('SELECT * FROM product_images WHERE id = ?', [res.insertId]);
  }
  async deleteProductImage(id) {
    const img = await this._get('SELECT * FROM product_images WHERE id = ?', [Number(id)]);
    if (!img) throw httpError(404, 'Image not found.');
    await this._run('DELETE FROM product_images WHERE id = ?', [Number(id)]);
    const any = await this._get('SELECT id FROM product_images WHERE product_id = ? ORDER BY sort_order, id LIMIT 1', [img.product_id]);
    if (any && !await this._get('SELECT id FROM product_images WHERE product_id = ? AND is_primary = 1', [img.product_id])) {
      await this._run('UPDATE product_images SET is_primary = 1 WHERE id = ?', [any.id]);
    }
    return true;
  }
  async setPrimaryImage(productId, imageId) {
    await this._run('UPDATE product_images SET is_primary = 0 WHERE product_id = ?', [Number(productId)]);
    await this._run('UPDATE product_images SET is_primary = 1 WHERE id = ? AND product_id = ?', [Number(imageId), Number(productId)]);
    return true;
  }

  // ------------------------------------------------------------- variants
  async listVariants(productId) { return this._run('SELECT * FROM product_variants WHERE product_id = ? ORDER BY colour, size', [Number(productId)]); }
  async findVariant(id) { return this._get('SELECT * FROM product_variants WHERE id = ?', [Number(id)]); }
  async createVariant(productId, v) {
    try {
      const sku = v.sku || `SKU-${productId}-${slugify(v.size || 'one')}-${slugify(v.colour || 'nat')}-${Math.random().toString(36).slice(2, 6)}`;
      const res = await this._run(
        'INSERT INTO product_variants (product_id, sku, size, colour, stock, low_stock_threshold) VALUES (?, ?, ?, ?, ?, ?)',
        [Number(productId), sku, v.size || 'One Size', v.colour || 'Natural', Number(v.stock) || 0, v.low_stock_threshold ?? 5]
      );
      return this.findVariant(res.insertId);
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') throw httpError(409, 'A variant with this size/colour already exists.');
      throw err;
    }
  }
  async updateVariant(id, fields) {
    const v = await this.findVariant(id); if (!v) throw httpError(404, 'Variant not found.');
    const cols = ['sku', 'size', 'colour', 'stock', 'low_stock_threshold'];
    const sets = []; const params = [];
    for (const c of cols) if (fields[c] !== undefined) { sets.push(`${c} = ?`); params.push(fields[c]); }
    if (sets.length) await this._run(`UPDATE product_variants SET ${sets.join(', ')} WHERE id = ?`, [...params, Number(id)]);
    const after = await this.findVariant(id);
    if (after.stock < 0) { await this._run('UPDATE product_variants SET stock = 0 WHERE id = ?', [Number(id)]); after.stock = 0; }
    return after;
  }
  async deleteVariant(id) {
    const v = await this.findVariant(id); if (!v) throw httpError(404, 'Variant not found.');
    await this._run('DELETE FROM product_variants WHERE id = ?', [Number(id)]); // cart_items → CASCADE
    return true;
  }

  /** Conditional decrement — the anti-overselling guard. */
  async decrementStock(variantId, qty) {
    const res = await this._run(
      'UPDATE product_variants SET stock = stock - ? WHERE id = ? AND stock >= ?',
      [qty, Number(variantId), qty]
    );
    if (!res.affectedRows) {
      const v = await this.findVariant(variantId);
      if (!v) throw httpError(400, 'Product variant no longer exists.');
      throw httpError(409, `Insufficient stock for ${v.sku} (only ${v.stock} left).`);
    }
    return this.findVariant(variantId);
  }
  async adjustStock(variantId, delta, reason, actorId = null, orderId = null) {
    const v = await this.findVariant(variantId); if (!v) throw httpError(404, 'Variant not found.');
    if (v.stock + delta < 0) throw httpError(409, 'Stock cannot go below zero.');
    await this._run('UPDATE product_variants SET stock = stock + ? WHERE id = ?', [delta, Number(variantId)]);
    await this._run('INSERT INTO inventory_movements (variant_id, order_id, change_qty, reason, actor_id) VALUES (?, ?, ?, ?, ?)',
      [Number(variantId), orderId ? Number(orderId) : null, delta, reason, actorId ? Number(actorId) : null]);
    return this.findVariant(variantId);
  }
  async listVariantsAdmin({ q = '', lowStock = false, page = 1, limit = 24 } = {}) {
    const where = ['1=1']; const params = [];
    if (q) { where.push('(v.sku ILIKE ? OR v.size ILIKE ? OR v.colour ILIKE ? OR p.name ILIKE ?)'); params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`); }
    if (lowStock) where.push('v.stock <= v.low_stock_threshold');
    const w = where.join(' AND ');
    const total = Number((await this._get(`SELECT COUNT(*) AS c FROM product_variants v JOIN products p ON p.id = v.product_id WHERE ${w}`, params)).c);
    const { offset, limit: lim } = pagination({ page, limit }, { defaultLimit: 24, maxLimit: 60 });
    const rows = await this._run(
      `SELECT v.*, p.name AS product_name, p.slug AS product_slug, (v.stock <= v.low_stock_threshold) AS is_low
       FROM product_variants v JOIN products p ON p.id = v.product_id WHERE ${w}
       ORDER BY v.stock ASC, v.id ASC LIMIT ${lim} OFFSET ${offset}`, params);
    return { rows: rows.map((r) => ({ ...r, is_low: !!r.is_low })), total, page: Number(page) || 1, limit: lim };
  }
  async lowStockVariants(limit = 20) {
    return this._run(
      `SELECT v.*, p.name AS product_name FROM product_variants v JOIN products p ON p.id = v.product_id
       WHERE v.stock <= v.low_stock_threshold ORDER BY v.stock ASC LIMIT ${Number(limit) || 20}`);
  }
  async listMovements({ page = 1, limit = 24 } = {}) {
    const total = Number((await this._get('SELECT COUNT(*) AS c FROM inventory_movements')).c);
    const { offset, limit: lim } = pagination({ page, limit }, { defaultLimit: 24, maxLimit: 60 });
    const rows = await this._run(
      `SELECT m.*, v.sku, p.name AS product_name FROM inventory_movements m
       LEFT JOIN product_variants v ON v.id = m.variant_id
       LEFT JOIN products p ON p.id = v.product_id
       ORDER BY m.id DESC LIMIT ${lim} OFFSET ${offset}`);
    return { rows, total, page: Number(page) || 1, limit: lim };
  }

  // ----------------------------------------------------------------- cart
  async findCart({ userId = null, guestKey = null }) {
    if (userId) {
      const c = await this._get('SELECT * FROM carts WHERE user_id = ?', [Number(userId)]);
      if (c) return c;
    }
    if (guestKey) return this._get('SELECT * FROM carts WHERE guest_key = ?', [guestKey]);
    return null;
  }
  async getOrCreateCart({ userId = null, guestKey = null }) {
    const existing = await this.findCart({ userId, guestKey });
    if (existing) return existing;
    const res = await this._run('INSERT INTO carts (user_id, guest_key) VALUES (?, ?)',
      [userId ? Number(userId) : null, guestKey || null]);
    return this._get('SELECT * FROM carts WHERE id = ?', [res.insertId]);
  }
  async getCartItems(cartId) {
    const rows = await this._run(
      `SELECT ci.id, ci.cart_id, ci.variant_id, ci.qty,
        p.id AS product_id, p.name AS product_name, p.slug AS product_slug, p.is_active,
        (SELECT url FROM product_images pi WHERE pi.product_id = p.id ORDER BY pi.is_primary DESC, pi.sort_order ASC, pi.id ASC LIMIT 1) AS image,
        v.size, v.colour, v.sku, v.stock,
        COALESCE(p.discount_price, p.price) AS unit_price, p.price AS list_price
       FROM cart_items ci
       JOIN product_variants v ON v.id = ci.variant_id
       JOIN products p ON p.id = v.product_id
       WHERE ci.cart_id = ? ORDER BY ci.id`, [Number(cartId)]);
    return rows.map((r) => ({
      ...r, is_active: !!r.is_active,
      unit_price: money(r.unit_price), list_price: money(r.list_price),
      line_total: money(r.unit_price * r.qty),
    }));
  }
  async findCartItem(cartId, variantId) {
    return this._get('SELECT * FROM cart_items WHERE cart_id = ? AND variant_id = ?', [Number(cartId), Number(variantId)]);
  }
  async addCartItem(cartId, variantId, qty) {
    const existing = await this.findCartItem(cartId, variantId);
    if (existing) {
      await this._run('UPDATE cart_items SET qty = qty + ? WHERE id = ?', [qty, existing.id]);
      return this._get('SELECT * FROM cart_items WHERE id = ?', [existing.id]);
    }
    const res = await this._run('INSERT INTO cart_items (cart_id, variant_id, qty) VALUES (?, ?, ?)',
      [Number(cartId), Number(variantId), qty]);
    return this._get('SELECT * FROM cart_items WHERE id = ?', [res.insertId]);
  }
  async updateCartItem(itemId, qty) {
    if (qty <= 0) return this.removeCartItem(itemId);
    const res = await this._run('UPDATE cart_items SET qty = ? WHERE id = ?', [qty, Number(itemId)]);
    if (!res.affectedRows) throw httpError(404, 'Cart item not found.');
    return this._get('SELECT * FROM cart_items WHERE id = ?', [Number(itemId)]);
  }
  async removeCartItem(itemId) {
    await this._run('DELETE FROM cart_items WHERE id = ?', [Number(itemId)]);
    return true;
  }
  async clearCart(cartId) {
    await this._run('DELETE FROM cart_items WHERE cart_id = ?', [Number(cartId)]);
    return true;
  }
  async mergeCarts(sourceCartId, targetCartId) {
    if (Number(sourceCartId) === Number(targetCartId)) return;
    const items = await this.getCartItems(sourceCartId);
    for (const it of items) await this.addCartItem(targetCartId, it.variant_id, it.qty);
    await this.clearCart(sourceCartId);
    await this._run('DELETE FROM carts WHERE id = ?', [Number(sourceCartId)]);
  }
  async bindCartToUser(cartId, userId) {
    const dup = await this._get('SELECT * FROM carts WHERE user_id = ? AND id <> ?', [Number(userId), Number(cartId)]);
    if (dup) { await this.mergeCarts(cartId, dup.id); return dup; }
    try {
      await this._run('UPDATE carts SET user_id = ? WHERE id = ?', [Number(userId), Number(cartId)]);
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') { const other = await this._get('SELECT * FROM carts WHERE user_id = ?', [Number(userId)]); await this.mergeCarts(cartId, other.id); return other; }
      throw err;
    }
    return this._get('SELECT * FROM carts WHERE id = ?', [Number(cartId)]);
  }

  // ------------------------------------------------------------- wishlist
  async getOrCreateWishlist(userId) {
    let wl = await this._get('SELECT * FROM wishlists WHERE user_id = ?', [Number(userId)]);
    if (!wl) { await this._run('INSERT INTO wishlists (user_id) VALUES (?)', [Number(userId)]); wl = await this._get('SELECT * FROM wishlists WHERE user_id = ?', [Number(userId)]); }
    return wl;
  }
  async getWishlistItems(wishlistId) {
    const rows = await this._run(
      `SELECT p.id, p.name, p.slug, p.price, p.discount_price, p.is_new, p.is_featured, p.is_active,
        p.category_id, p.rating, p.review_count, p.created_at,
        cat.slug AS category_slug, cat.name AS category_name,
        (SELECT url FROM product_images pi WHERE pi.product_id = p.id ORDER BY pi.is_primary DESC, pi.sort_order ASC, pi.id ASC LIMIT 1) AS primary_image,
        COALESCE(p.discount_price, p.price) AS effective_price,
        (SELECT COALESCE(SUM(v.stock), 0) FROM product_variants v WHERE v.product_id = p.id) AS total_stock
       FROM wishlist_items w JOIN products p ON p.id = w.product_id
       LEFT JOIN categories cat ON cat.id = p.category_id
       WHERE w.wishlist_id = ? ORDER BY w.id DESC`, [Number(wishlistId)]);
    return rows.map((r) => ({
      ...r, price: money(r.price), discount_price: r.discount_price != null ? money(r.discount_price) : null,
      effective_price: money(r.effective_price), rating: Number(r.rating) || 0,
      is_new: !!r.is_new, is_featured: !!r.is_featured, is_active: !!r.is_active,
    }));
  }
  async addWishlistItem(wishlistId, productId) {
    try {
      const res = await this._run('INSERT INTO wishlist_items (wishlist_id, product_id) VALUES (?, ?)',
        [Number(wishlistId), Number(productId)]);
      return this._get('SELECT * FROM wishlist_items WHERE id = ?', [res.insertId]);
    } catch (err) { if (err.code === 'ER_DUP_ENTRY') return this._get('SELECT * FROM wishlist_items WHERE wishlist_id = ? AND product_id = ?', [Number(wishlistId), Number(productId)]); throw err; }
  }
  async removeWishlistItem(wishlistId, productId) {
    await this._run('DELETE FROM wishlist_items WHERE wishlist_id = ? AND product_id = ?', [Number(wishlistId), Number(productId)]);
    return true;
  }

  // --------------------------------------------------------------- orders
  async findOrderByNumber(on) { return this._get('SELECT * FROM orders WHERE order_number = ?', [on]); }
  /** Newsletter signup. The table is created on first use, so no manual migration is needed. */
  async addNewsletterSubscriber(email) {
    if (!NEWSLETTER_READY) {
      await this._run("CREATE TABLE IF NOT EXISTS newsletter_subscribers (id BIGSERIAL PRIMARY KEY, email VARCHAR(190) NOT NULL UNIQUE, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)");
      NEWSLETTER_READY = true;
    }
    await this._run("INSERT INTO newsletter_subscribers (email) VALUES (?) ON CONFLICT (email) DO NOTHING", [email]);
    return true;
  }
  async findOrderById(id) { return this._get('SELECT * FROM orders WHERE id = ?', [Number(id)]); }
  async getOrderItems(orderId) {
    return this._run('SELECT * FROM order_items WHERE order_id = ? ORDER BY id', [Number(orderId)]);
  }

  /** Creates order + items + stock decrements + movement rows, atomically. */
  async createOrder({ userId = null, guest = {}, subtotal, shipping, total, items, shippingMethod, notes }) {
    const res = await this._run(
      `INSERT INTO orders (order_number, user_id, customer_name, customer_phone, customer_email, delivery_county, delivery_town, delivery_address, landmark, delivery_latitude, delivery_longitude, location_source, subtotal, shipping, total, status, payment_status, shipping_method, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'pending', ?, ?)`,
      [orderNumber(), userId ? Number(userId) : null, guest.name || null, guest.phone || null, guest.email || null,
       guest.county || null, guest.town || null, guest.address || null, guest.landmark || null,
       guest.latitude ?? null, guest.longitude ?? null, guest.locationSource || null,
       money(subtotal), money(shipping), money(total), shippingMethod || 'standard', notes || null]
    );
    const orderId = res.insertId;
    for (const it of items) {
      await this.decrementStock(it.variant_id, it.qty); // throws → whole tx rolls back
      await this._run(
        `INSERT INTO order_items (order_id, product_id, variant_id, product_name, sku, size, colour, unit_price, qty, line_total)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [orderId, it.product_id, it.variant_id, it.product_name, it.sku, it.size, it.colour, money(it.unit_price), it.qty, money(it.unit_price * it.qty)]
      );
      await this._run('INSERT INTO inventory_movements (variant_id, order_id, change_qty, reason, actor_id) VALUES (?, ?, ?, ?, ?)',
        [it.variant_id, orderId, -it.qty, 'sale', userId ? Number(userId) : null]);
    }
    return this.findOrderById(orderId);
  }

  _orderSelect() {
    return `SELECT o.*,
      COALESCE(o.customer_name, u.name) AS customer_name, COALESCE(o.customer_email, u.email) AS customer_email, COALESCE(o.customer_phone, u.phone) AS customer_phone,
      a.label AS a_label, a.full_name AS a_full_name, a.street AS a_street, a.city AS a_city,
      a.state AS a_state, a.postal_code AS a_postal_code, a.country AS a_country, a.phone AS a_phone
      FROM orders o LEFT JOIN users u ON u.id = o.user_id LEFT JOIN addresses a ON a.id = o.address_id`;
  }
  _orderView(r) {
    if (!r) return null;
    const address = r.a_street ? {
      label: r.a_label, full_name: r.a_full_name, street: r.a_street, city: r.a_city,
      state: r.a_state, postal_code: r.a_postal_code, country: r.a_country, phone: r.a_phone,
    } : null;
    const { a_label, a_full_name, a_street, a_city, a_state, a_postal_code, a_country, a_phone, ...order } = r;
    return { ...order, subtotal: money(r.subtotal), shipping: money(r.shipping), total: money(r.total), address };
  }
  async _attachPayments(orders) {
    if (!orders.length) return orders;
    const ids = orders.map((o) => o.id);
    const pays = await this._run(`SELECT * FROM payments WHERE order_id IN (${ids.map(() => '?').join(',')})`, ids);
    const byOrder = new Map(pays.map((p) => [p.order_id, p]));
    return orders.map((o) => ({ ...o, payment: byOrder.get(o.id) ? { ...byOrder.get(o.id), amount: money(byOrder.get(o.id).amount) } : null }));
  }
  async _attachItems(orders) {
    if (!orders.length) return orders;
    const ids = orders.map((o) => o.id);
    const items = await this._run(`SELECT * FROM order_items WHERE order_id IN (${ids.map(() => '?').join(',')}) ORDER BY id`, ids);
    const byOrder = new Map();
    for (const it of items) { if (!byOrder.has(it.order_id)) byOrder.set(it.order_id, []); byOrder.get(it.order_id).push(it); }
    return orders.map((o) => ({ ...o, items: byOrder.get(o.id) || [] }));
  }
  async getOrderDetail(id) {
    const r = await this._get(`${this._orderSelect()} WHERE o.id = ?`, [Number(id)]);
    if (!r) return null;
    let [order] = await this._attachPayments([this._orderView(r)]);
    [order] = await this._attachItems([order]);
    return order;
  }
  async listOrdersByUser(userId, { page = 1, limit = 10 } = {}) {
    const total = Number((await this._get('SELECT COUNT(*) AS c FROM orders WHERE user_id = ?', [Number(userId)])).c);
    const { offset, limit: lim } = pagination({ page, limit }, { defaultLimit: 10, maxLimit: 60 });
    let rows = (await this._run(`${this._orderSelect()} WHERE o.user_id = ? ORDER BY o.id DESC LIMIT ${lim} OFFSET ${offset}`, [Number(userId)])).map((r) => this._orderView(r));
    rows = await this._attachPayments(rows);
    rows = await this._attachItems(rows);
    return { rows, total, page: Number(page) || 1, limit: lim };
  }
  async listOrdersAdmin({ status = '', q = '', page = 1, limit = 20 } = {}) {
    const where = ['1=1']; const params = [];
    if (status) { where.push('o.status = ?'); params.push(status); }
    if (q) { where.push('(o.order_number ILIKE ? OR o.customer_name ILIKE ? OR o.customer_phone ILIKE ? OR u.name ILIKE ? OR u.email ILIKE ?)'); params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`); }
    const w = where.join(' AND ');
    const total = Number((await this._get(`SELECT COUNT(*) AS c FROM orders o LEFT JOIN users u ON u.id = o.user_id WHERE ${w}`, params)).c);
    const { offset, limit: lim } = pagination({ page, limit }, { defaultLimit: 20, maxLimit: 60 });
    let rows = (await this._run(`${this._orderSelect()} WHERE ${w} ORDER BY o.id DESC LIMIT ${lim} OFFSET ${offset}`, params)).map((r) => this._orderView(r));
    rows = await this._attachPayments(rows);
    const ids = rows.map((o) => o.id);
    if (ids.length) {
      const counts = await this._run(`SELECT order_id, SUM(qty) AS item_count FROM order_items WHERE order_id IN (${ids.map(() => '?').join(',')}) GROUP BY order_id`, ids);
      const m = new Map(counts.map((c) => [c.order_id, Number(c.item_count)]));
      rows = rows.map((o) => ({ ...o, item_count: m.get(o.id) || 0 }));
    }
    return { rows, total, page: Number(page) || 1, limit: lim };
  }
  async updateOrderStatus(id, status, paymentStatus) {
    if (paymentStatus) await this._run('UPDATE orders SET status = ?, payment_status = ? WHERE id = ?', [status, paymentStatus, Number(id)]);
    else await this._run('UPDATE orders SET status = ? WHERE id = ?', [status, Number(id)]);
    return this.findOrderById(id);
  }
  async restockOrder(orderId, actorId, reason) {
    const items = await this.getOrderItems(orderId);
    for (const it of items) {
      if (it.variant_id) await this.adjustStock(it.variant_id, it.qty, reason, actorId, orderId);
    }
    return items.length;
  }

  // ------------------------------------------------------------- payments
  async createPayment({ orderId, provider, providerRef = null, amount, currency = 'USD', method = null, status = 'pending' }) {
    const res = await this._run(
      'INSERT INTO payments (order_id, provider, provider_ref, amount, currency, status, method) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [Number(orderId), provider, providerRef, money(amount), currency, status, method]);
    return this._get('SELECT * FROM payments WHERE id = ?', [res.insertId]);
  }
  async findPaymentByOrder(orderId) { return this._get('SELECT * FROM payments WHERE order_id = ? LIMIT 1', [Number(orderId)]); }
  async updatePayment(id, fields) {
    const cols = ['provider', 'provider_ref', 'amount', 'currency', 'status', 'method'];
    const sets = []; const params = [];
    for (const c of cols) if (fields[c] !== undefined) { sets.push(`${c} = ?`); params.push(fields[c]); }
    if (sets.length) await this._run(`UPDATE payments SET ${sets.join(', ')} WHERE id = ?`, [...params, Number(id)]);
    return this._get('SELECT * FROM payments WHERE id = ?', [Number(id)]);
  }

  // -------------------------------------------------- dashboard & reports
  async dashboardStats() {
    const [products, customers, orders, pending, revenue, lowStock] = await Promise.all([
      this._get('SELECT COUNT(*) AS c FROM products'),
      this._get("SELECT COUNT(*) AS c FROM users WHERE role = 'customer'"),
      this._get('SELECT COUNT(*) AS c FROM orders'),
      this._get("SELECT COUNT(*) AS c FROM orders WHERE status = 'pending'"),
      this._get("SELECT COALESCE(SUM(total), 0) AS s FROM orders WHERE payment_status = 'paid'"),
      this._get('SELECT COUNT(*) AS c FROM product_variants v WHERE v.stock <= v.low_stock_threshold'),
    ]);
    let recent = (await this._run(`${this._orderSelect()} ORDER BY o.id DESC LIMIT 8`)).map((r) => this._orderView(r));
    recent = await this._attachPayments(recent);
    const ids = recent.map((o) => o.id);
    if (ids.length) {
      const counts = await this._run(`SELECT order_id, SUM(qty) AS item_count FROM order_items WHERE order_id IN (${ids.map(() => '?').join(',')}) GROUP BY order_id`, ids);
      const m = new Map(counts.map((c) => [c.order_id, Number(c.item_count)]));
      recent = recent.map((o) => ({ ...o, item_count: m.get(o.id) || 0 }));
    }
    return {
      total_products: Number(products.c), total_customers: Number(customers.c), total_orders: Number(orders.c),
      revenue: money(revenue.s), pending_orders: Number(pending.c), low_stock_count: Number(lowStock.c),
      recent_orders: recent,
    };
  }
  async salesByMonth(months = 6) {
    const rows = await this._run(
      `SELECT to_char(created_at, 'YYYY-MM') AS month, SUM(total) AS revenue, COUNT(*) AS cnt
       FROM orders WHERE payment_status = 'paid' AND created_at >= (CURRENT_DATE - make_interval(months => $1))
       GROUP BY month ORDER BY month`, [Number(months)]);
    const map = new Map(rows.map((r) => [r.month, { revenue: money(r.revenue), orders: Number(r.cnt) }]));
    const buckets = [];
    const d = new Date();
    for (let i = months - 1; i >= 0; i--) {
      const dt = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1));
      const key = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
      const hit = map.get(key) || { revenue: 0, orders: 0 };
      buckets.push({ month: key, label: dt.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }), ...hit });
    }
    return buckets;
  }
  async bestSellers(limit = 8) {
    return this._run(
      `SELECT oi.product_name, SUM(oi.qty) AS qty, SUM(oi.line_total) AS revenue
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE o.payment_status = 'paid'
       GROUP BY oi.product_name ORDER BY qty DESC LIMIT ${Number(limit) || 8}`);
  }
  async inventoryReport() {
    const rows = await this._run(
      `SELECT v.*, p.name AS product_name, p.slug AS product_slug,
        COALESCE(p.discount_price, p.price) AS unit_price,
        (v.stock <= v.low_stock_threshold) AS is_low
       FROM product_variants v JOIN products p ON p.id = v.product_id ORDER BY v.stock ASC`);
    const out = rows.map((r) => ({ ...r, is_low: !!r.is_low, unit_price: money(r.unit_price) }));
    return {
      rows: out,
      total_units: out.reduce((s, v) => s + v.stock, 0),
      stock_value: money(out.reduce((s, v) => s + v.unit_price * v.stock, 0)),
    };
  }
}

module.exports = { PgRepo };
