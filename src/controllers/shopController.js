'use strict';
/**
 * Storefront controllers: catalogue, bag, wishlist.
 * Thin layer — validates shape via middleware, delegates to services.
 */
const catalog = require('../services/catalogService');
const cart = require('../services/cartService');
const { getRepo } = require('../db');
const { httpError } = require('../errors');
const { asyncHandler } = require('../middleware/errorHandler');

// ------------------------------------------------------------ catalogue
const listCategories = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { categories: await catalog.listCategories() } });
});
const listCollections = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { collections: await catalog.listCollections() } });
});
const listProducts = asyncHandler(async (req, res) => {
  const result = await catalog.listProducts(req.query);
  res.json({ success: true, data: result });
});
const getProduct = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { product: await catalog.getProductDetail(req.params.slug) } });
});

// ---------------------------------------------------------------- bag
const identity = (req) => ({ userId: req.user ? req.user.id : null, guestKey: req.user ? null : req.guestKey });

const getCart = asyncHandler(async (req, res) => {
  const { userId, guestKey } = identity(req);
  res.json({ success: true, data: { cart: await cart.getCart(userId, guestKey) } });
});
const addCartItem = asyncHandler(async (req, res) => {
  const { userId, guestKey } = identity(req);
  const { variantId, qty } = req.body;
  if (!variantId) throw httpError(400, 'variantId is required.');
  const data = await cart.addItem(userId, guestKey, { variantId: Number(variantId), qty });
  res.status(201).json({ success: true, data: { cart: data } });
});
const updateCartItem = asyncHandler(async (req, res) => {
  const { userId, guestKey } = identity(req);
  const data = await cart.updateItem(userId, guestKey, Number(req.params.variantId), req.body.qty);
  res.json({ success: true, data: { cart: data } });
});
const removeCartItem = asyncHandler(async (req, res) => {
  const { userId, guestKey } = identity(req);
  const data = await cart.removeItem(userId, guestKey, Number(req.params.variantId));
  res.json({ success: true, data: { cart: data } });
});

// ------------------------------------------------------------- wishlist
const getWishlist = asyncHandler(async (req, res) => {
  const repo = getRepo();
  const wl = await repo.getOrCreateWishlist(req.user.id);
  res.json({ success: true, data: { items: await repo.getWishlistItems(wl.id) } });
});
const addWishlistItem = asyncHandler(async (req, res) => {
  const repo = getRepo();
  const { productId } = req.body;
  if (!productId) throw httpError(400, 'productId is required.');
  const product = await repo.findProductById(productId);
  if (!product || product.is_active !== 1) throw httpError(404, 'Product not found.');
  const wl = await repo.getOrCreateWishlist(req.user.id);
  await repo.addWishlistItem(wl.id, product.id);
  res.status(201).json({ success: true, data: { items: await repo.getWishlistItems(wl.id) } });
});
const removeWishlistItem = asyncHandler(async (req, res) => {
  const repo = getRepo();
  const wl = await repo.getOrCreateWishlist(req.user.id);
  await repo.removeWishlistItem(wl.id, Number(req.params.productId));
  res.json({ success: true, data: { items: await repo.getWishlistItems(wl.id) } });
});

module.exports = {
  listCategories, listCollections, listProducts, getProduct,
  getCart, addCartItem, updateCartItem, removeCartItem,
  getWishlist, addWishlistItem, removeWishlistItem,
};
