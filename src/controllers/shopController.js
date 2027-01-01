'use strict';
/**
 * Storefront controllers: catalogue and bag.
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

module.exports = {
  listCategories, listCollections, listProducts, getProduct,
  getCart, addCartItem, updateCartItem, removeCartItem,
};
