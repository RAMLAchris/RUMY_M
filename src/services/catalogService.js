'use strict';
/**
 * Catalogue service — products, categories, collections.
 * Shared by the storefront (read) and the admin panel (write): this is the
 * single code path that guarantees both interfaces see the same data.
 */
const { httpError } = require('../errors');
const { getRepo } = require('../db');
const { slugify, money } = require('../utils/helpers');

const asList = (v) => (v === undefined || v === '' || v === null ? [] : (Array.isArray(v) ? v : String(v).split(',')).map(String).filter(Boolean));

// ------------------------------------------------------------------ reads
async function listCategories() { return getRepo().listCategories(); }
async function listCollections() { return getRepo().listCollections(); }

async function listProducts(query) {
  const repo = getRepo();
  return repo.listProducts({
    q: query.q || '',
    category: query.category || '',
    collection: query.collection || '',
    minPrice: query.minPrice,
    maxPrice: query.maxPrice,
    size: asList(query.size),
    colour: asList(query.colour),
    inStock: query.inStock === 'true' || query.inStock === '1',
    isNew: query.new === 'true' || query.new === '1',
    isFeatured: query.featured === 'true' || query.featured === '1',
    sort: query.sort || 'newest',
    page: query.page,
    limit: query.limit,
    includeInactive: false,
  });
}

async function listProductsAdmin(query) {
  return getRepo().listProducts({
    q: query.q || '', category: query.category || '', sort: query.sort || 'newest',
    page: query.page, limit: query.limit, includeInactive: true,
    inStock: query.inStock === 'true', isNew: query.new === 'true', isFeatured: query.featured === 'true',
  });
}

async function getProductDetail(slug) {
  const repo = getRepo();
  const product = await repo.getProductBySlug(slug);
  if (!product) throw httpError(404, 'Product not found.');
  const related = await repo.relatedProducts(product, 4);
  return { ...product, related };
}

async function getProductAdmin(id) {
  const product = await getRepo().getProductById(id, { includeInactive: true });
  if (!product) throw httpError(404, 'Product not found.');
  return product;
}

// ----------------------------------------------------------------- writes
/** Normalise/validate the shared product payload (admin forms). */
function normalizeProductPayload(body, { isUpdate = false, existing = null } = {}) {
  const out = {};
  const name = body.name !== undefined ? String(body.name).trim() : existing?.name;
  if (!isUpdate || body.name !== undefined) {
    if (!name || name.length < 2) throw httpError(400, 'Validation failed.', { name: 'Product name is required.' });
    out.name = name;
  }
  out.slug = body.slug !== undefined && String(body.slug).trim()
    ? slugify(body.slug)
    : (isUpdate ? existing?.slug : (out.name ? slugify(out.name) : undefined));

  if (body.price !== undefined || !isUpdate) {
    const price = Number(body.price);
    if (!Number.isFinite(price) || price <= 0) throw httpError(400, 'Validation failed.', { price: 'Price must be a number greater than 0.' });
    out.price = money(price);
  }
  if (body.discount_price !== undefined || !isUpdate) {
    const raw = body.discount_price;
    const dp = raw === '' || raw === null || raw === undefined ? null : Number(raw);
    if (dp !== null && (!Number.isFinite(dp) || dp <= 0)) throw httpError(400, 'Validation failed.', { discount_price: 'Sale price must be a number greater than 0.' });
    const finalPrice = out.price !== undefined ? out.price : existing?.price;
    if (dp !== null && finalPrice !== undefined && dp >= finalPrice) {
      throw httpError(400, 'Validation failed.', { discount_price: 'Sale price must be lower than the regular price.' });
    }
    out.discount_price = dp !== null ? money(dp) : null;
  }
  if (body.description !== undefined) out.description = body.description ? String(body.description).slice(0, 5000) : null;
  if (body.category_id !== undefined) out.category_id = body.category_id ? Number(body.category_id) : null;
  if (body.collection_id !== undefined) out.collection_id = body.collection_id ? Number(body.collection_id) : null;
  if (body.is_new !== undefined) out.is_new = body.is_new ? 1 : 0;
  if (body.is_featured !== undefined) out.is_featured = body.is_featured ? 1 : 0;
  if (body.is_active !== undefined) out.is_active = body.is_active ? 1 : 0;

  if (body.images !== undefined) {
    if (!Array.isArray(body.images)) throw httpError(400, 'Validation failed.', { images: 'Images must be a list.' });
    out.images = body.images.map((img) => (typeof img === 'string' ? { url: img } : img)).filter((i) => i && i.url);
  }
  if (body.variants !== undefined) {
    if (!Array.isArray(body.variants) || !body.variants.length) {
      throw httpError(400, 'Validation failed.', { variants: 'At least one size/colour variant is required.' });
    }
    out.variants = body.variants.map((v, i) => {
      const stock = Number(v.stock);
      if (!v.size || !v.colour) throw httpError(400, 'Validation failed.', { [`variants[${i}]`]: 'Each variant needs a size and a colour.' });
      if (!Number.isInteger(stock) || stock < 0) throw httpError(400, 'Validation failed.', { [`variants[${i}].stock`]: 'Stock must be 0 or more.' });
      return {
        id: v.id || undefined, size: String(v.size).trim(), colour: String(v.colour).trim(),
        stock, sku: v.sku || undefined, low_stock_threshold: v.low_stock_threshold !== undefined ? Number(v.low_stock_threshold) : 5,
      };
    });
  }
  return out;
}

async function createProduct(body) {
  const repo = getRepo();
  const payload = normalizeProductPayload(body);
  if (await repo.findProductBySlug(payload.slug)) throw httpError(409, 'A product with this slug already exists.');
  return repo.createProduct(payload);
}

async function updateProduct(id, body) {
  const repo = getRepo();
  const existing = await repo.findProductById(id);
  if (!existing) throw httpError(404, 'Product not found.');
  const payload = normalizeProductPayload(body, { isUpdate: true, existing });
  if (payload.slug && payload.slug !== existing.slug && await repo.findProductBySlug(payload.slug)) {
    throw httpError(409, 'A product with this slug already exists.');
  }
  return repo.updateProduct(id, payload);
}

async function setProductStatus(id, isActive) { return getRepo().archiveProduct(id, isActive); }
async function deleteProduct(id) { return getRepo().deleteProduct(id); }

async function addProductImage(productId, { url, alt_text, is_primary }) {
  const repo = getRepo();
  const p = await repo.findProductById(productId);
  if (!p) throw httpError(404, 'Product not found.');
  if (!url) throw httpError(400, 'Image URL is required.');
  return repo.addProductImage(productId, { url, alt_text: alt_text || p.name, is_primary: !!is_primary });
}
async function deleteProductImage(imageId) { return getRepo().deleteProductImage(imageId); }

async function addVariant(productId, body) {
  const payload = normalizeProductPayload({ name: 'variant', price: 1, discount_price: '', variants: [body] }).variants[0];
  return getRepo().createVariant(productId, payload);
}
async function updateVariant(variantId, body) {
  const fields = {};
  if (body.size !== undefined) fields.size = String(body.size);
  if (body.colour !== undefined) fields.colour = String(body.colour);
  if (body.sku !== undefined) fields.sku = String(body.sku);
  if (body.stock !== undefined) {
    const s = Number(body.stock);
    if (!Number.isInteger(s) || s < 0) throw httpError(400, 'Stock must be 0 or more.');
    fields.stock = s;
  }
  if (body.low_stock_threshold !== undefined) fields.low_stock_threshold = Number(body.low_stock_threshold);
  return getRepo().updateVariant(variantId, fields);
}
async function deleteVariant(variantId) { return getRepo().deleteVariant(variantId); }

// ----------------------------------------------------- categories & collections
async function createCategory(body) {
  const repo = getRepo();
  const name = String(body.name || '').trim();
  if (!name) throw httpError(400, 'Validation failed.', { name: 'Category name is required.' });
  const slug = body.slug ? slugify(body.slug) : slugify(name);
  if (await repo.findCategoryBySlug(slug)) throw httpError(409, 'A category with this slug already exists.');
  return repo.createCategory({ name, slug, description: body.description || null, image_url: body.image_url || null, sort_order: Number(body.sort_order) || 0 });
}
async function updateCategory(id, body) {
  const repo = getRepo();
  const existing = await repo.findCategoryById(id);
  if (!existing) throw httpError(404, 'Category not found.');
  return repo.updateCategory(id, {
    name: body.name !== undefined ? String(body.name).trim() : existing.name,
    slug: body.slug !== undefined ? slugify(body.slug) : existing.slug,
    description: body.description !== undefined ? body.description : existing.description,
    image_url: body.image_url !== undefined ? body.image_url : existing.image_url,
    sort_order: body.sort_order !== undefined ? Number(body.sort_order) : existing.sort_order,
  });
}
async function deleteCategory(id) { return getRepo().deleteCategory(id); }

async function createCollection(body) {
  const repo = getRepo();
  const name = String(body.name || '').trim();
  if (!name) throw httpError(400, 'Validation failed.', { name: 'Collection name is required.' });
  const slug = body.slug ? slugify(body.slug) : slugify(name);
  return repo.createCollection({ name, slug, description: body.description || null, image_url: body.image_url || null });
}
async function updateCollection(id, body) {
  const repo = getRepo();
  const existing = await repo.findCollectionById(id);
  if (!existing) throw httpError(404, 'Collection not found.');
  return repo.updateCollection(id, {
    name: body.name !== undefined ? String(body.name).trim() : existing.name,
    slug: body.slug !== undefined ? slugify(body.slug) : existing.slug,
    description: body.description !== undefined ? body.description : existing.description,
    image_url: body.image_url !== undefined ? body.image_url : existing.image_url,
  });
}
async function deleteCollection(id) { return getRepo().deleteCollection(id); }

module.exports = {
  listCategories, listCollections, listProducts, listProductsAdmin, getProductDetail, getProductAdmin,
  createProduct, updateProduct, setProductStatus, deleteProduct,
  addProductImage, deleteProductImage, addVariant, updateVariant, deleteVariant,
  createCategory, updateCategory, deleteCategory, createCollection, updateCollection, deleteCollection,
  normalizeProductPayload,
};
