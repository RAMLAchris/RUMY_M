'use strict';
/**
 * Checkout service — the most safety-critical flow.
 *
 * Order of operations (all DB work inside ONE transaction):
 *   1. Load the SERVER-SIDE cart (client prices are ignored completely).
 *   2. Validate every line: product active, variant exists, stock sufficient.
 *   3. Compute subtotal from DB prices; add shipping per config.
 *   4. Insert order + snapshot order_items + decrement stock conditionally
 *      (`AND stock >= ?` → concurrent checkouts cannot oversell).
 *   5. Record inventory movements (audit trail) and a pending payment row.
 *   6. Clear the bag (atomic with order creation → double-submit creates no
 *      second order).
 * Outside the transaction the payment provider is called; on failure a
 * compensating transaction restocks the items, cancels the order and restores
 * the customer's bag.
 */
const { httpError } = require('../errors');
const { getRepo } = require('../db');
const { money } = require('../utils/helpers');
const config = require('../config');
const payments = require('./paymentProvider');
const { getCart } = require('./cartService');

const SHIPPING_METHODS = ['standard', 'express'];

function shippingCost(method, subtotal) {
  if (method === 'express') return money(config.shipping.express);
  return subtotal >= config.shipping.freeOver ? 0 : money(config.shipping.standard);
}

function shippingOptions(subtotal) {
  return [
    { code: 'standard', label: 'Standard delivery (3–5 days)', cost: shippingCost('standard', subtotal) },
    { code: 'express', label: 'Express delivery (1–2 days)', cost: shippingCost('express', subtotal) },
  ];
}

/** What the checkout page renders before the customer submits. */
async function summary(userId) {
  const repo = getRepo();
  const cart = await getCart(userId, null);
  const addresses = await repo.listAddresses(userId);
  const options = shippingOptions(cart.subtotal);
  const chosen = options[0];
  return {
    cart, addresses, shipping_options: options,
    shipping: chosen.cost, total: money(cart.subtotal + chosen.cost),
    currency: 'USD',
    payment_provider: config.paymentProvider,
  };
}

async function placeOrder(userId, { addressId, shippingMethod = 'standard', payment = {}, notes }) {
  const repo = getRepo();
  if (!SHIPPING_METHODS.includes(shippingMethod)) throw httpError(400, 'Invalid shipping method.');
  const address = addressId ? await repo.findAddress(addressId, userId) : null; // ownership enforced
  if (!address) throw httpError(400, 'Please select a delivery address.', { addressId: 'Choose one of your saved addresses.' });

  // ---- TRANSACTION 1: create order atomically ----
  const { order, lines } = await repo.tx(async (t) => {
    const cart = await t.getOrCreateCart({ userId });
    const items = await t.getCartItems(cart.id);
    if (!items.length) throw httpError(400, 'Your bag is empty.');
    for (const it of items) {
      if (!it.is_active) throw httpError(409, `${it.product_name} is no longer available.`);
      if (it.stock < it.qty) throw httpError(409, `Only ${it.stock} left of ${it.product_name} (${it.size} / ${it.colour}).`);
      if (!Number.isInteger(it.qty) || it.qty < 1) throw httpError(400, 'Invalid quantity in your bag.');
    }
    const subtotal = money(items.reduce((s, i) => s + i.line_total, 0));
    const shipping = shippingCost(shippingMethod, subtotal);
    const created = await t.createOrder({
      userId, addressId: address.id, subtotal, shipping, total: money(subtotal + shipping),
      items, shippingMethod, notes: notes ? String(notes).slice(0, 500) : null,
    });
    await t.createPayment({
      orderId: created.id, provider: config.paymentProvider, amount: created.total, status: 'pending', method: 'card',
    });
    await t.clearCart(cart.id); // duplicate-submit guard
    return { order: created, lines: items };
  });

  // ---- PAYMENT (outside the tx — external call) ----
  const result = await payments.charge({
    amount: order.total, currency: 'USD', method: 'card',
    simulate: payment.simulate || null, orderNumber: order.order_number,
  });

  if (result.status === 'paid' || result.status === 'pending') {
    const paymentStatus = result.status === 'paid' ? 'paid' : 'pending';
    await repo.tx(async (t) => {
      const p = await t.findPaymentByOrder(order.id);
      if (p) await t.updatePayment(p.id, { status: paymentStatus, provider: result.provider, provider_ref: result.providerRef });
      if (paymentStatus === 'paid') await t.updateOrderStatus(order.id, order.status, 'paid');
    });
  } else {
    // ---- COMPENSATING TRANSACTION: payment failed ----
    await repo.tx(async (t) => {
      await t.restockOrder(order.id, userId, 'cancel');
      await t.updateOrderStatus(order.id, 'cancelled', 'failed');
      const p = await t.findPaymentByOrder(order.id);
      if (p) await t.updatePayment(p.id, { status: 'failed', provider: result.provider, provider_ref: result.providerRef });
      const restoreCart = await t.getOrCreateCart({ userId });
      for (const it of lines) await t.addCartItem(restoreCart.id, it.variant_id, it.qty);
    });
  }

  const detail = await repo.getOrderDetail(order.id);
  return {
    order: detail,
    payment_status: detail.payment_status,
    payment_message: result.message || null,
    ok: result.status !== 'failed',
  };
}

module.exports = { summary, placeOrder, shippingOptions };
