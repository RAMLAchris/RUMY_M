'use strict';
/** Checkout + customer order controllers. */
const checkout = require('../services/checkoutService');
const orders = require('../services/orderService');
const { asyncHandler } = require('../middleware/errorHandler');

// Guest checkout: identity is the browser's guest key. A signed-in user (if any) uses their id.
const identity = (req) => ({ userId: req.user ? req.user.id : null, guestKey: req.user ? null : req.guestKey });

const summary = asyncHandler(async (req, res) => {
  const { userId, guestKey } = identity(req);
  res.json({ success: true, data: await checkout.summary(userId, guestKey) });
});

const placeOrder = asyncHandler(async (req, res) => {
  const { userId, guestKey } = identity(req);
  const result = await checkout.placeOrder(userId, guestKey, req.body);
  res.status(201).json({ success: true, data: result });
});

const listMyOrders = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await orders.listMine(req.user.id, req.query) });
});

const myOrderDetail = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { order: await orders.detailMine(req.user.id, req.params.id) } });
});

const trackOrder = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { order: await orders.trackGuestOrder(req.query.orderNumber, req.query.phone) } });
});

module.exports = { summary, placeOrder, listMyOrders, myOrderDetail, trackOrder };
