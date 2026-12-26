'use strict';
/** Checkout + customer order controllers. */
const checkout = require('../services/checkoutService');
const orders = require('../services/orderService');
const { asyncHandler } = require('../middleware/errorHandler');

const summary = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await checkout.summary(req.user.id) });
});

const placeOrder = asyncHandler(async (req, res) => {
  const result = await checkout.placeOrder(req.user.id, req.body);
  res.status(201).json({ success: true, data: result });
});

const listMyOrders = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await orders.listMine(req.user.id, req.query) });
});

const myOrderDetail = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { order: await orders.detailMine(req.user.id, req.params.id) } });
});

const trackOrder = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { order: await orders.trackGuestOrder(req.query.orderNumber, req.query.email) } });
});

module.exports = { summary, placeOrder, listMyOrders, myOrderDetail, trackOrder };
