'use strict';
/**
 * Order service — customer tracking + admin management.
 *
 * Status workflow (enforced server-side; illegal transitions are rejected):
 *
 *   pending ──► processing ──► shipped ──► delivered
 *      │            │             │            │
 *      └─► cancelled (restock) ◄──┘            └─► refunded (restock)
 *
 * Stock was already decremented when the order was created, so cancelling or
 * refunding must RESTOCK — that keeps inventory consistent. Payment status
 * moves in lockstep: cancelling a paid order marks the payment refunded.
 */
const { httpError } = require('../errors');
const { getRepo } = require('../db');
const payments = require('./paymentProvider');

const TRANSITIONS = {
  pending: ['processing', 'cancelled'],
  processing: ['shipped', 'cancelled'],
  shipped: ['delivered', 'refunded'],
  delivered: ['refunded'],
  cancelled: [],
  refunded: [],
};

const RESTOCK_ON = ['cancelled', 'refunded'];

// ------------------------------------------------------------ customer side
async function listMine(userId, query = {}) {
  return getRepo().listOrdersByUser(userId, { page: query.page, limit: query.limit });
}

/** 404 (not 403) for other customers' orders — existence is not leaked. */
async function detailMine(userId, orderId) {
  const order = await getRepo().getOrderDetail(orderId);
  if (!order || Number(order.user_id) !== Number(userId)) throw httpError(404, 'Order not found.');
  return order;
}

// -------------------------------------------------------------- admin side
async function listAdmin(query = {}) {
  return getRepo().listOrdersAdmin({
    status: query.status || '', q: query.q || '', page: query.page, limit: query.limit,
  });
}
async function detailAdmin(orderId) {
  const order = await getRepo().getOrderDetail(orderId);
  if (!order) throw httpError(404, 'Order not found.');
  return order;
}

async function updateStatus(orderId, status, actorId) {
  const repo = getRepo();
  const order = await repo.findOrderById(orderId);
  if (!order) throw httpError(404, 'Order not found.');
  const allowed = TRANSITIONS[order.status] || [];
  if (!allowed.includes(status)) {
    throw httpError(409, `Cannot move an order from "${order.status}" to "${status}".`);
  }

  const shouldRestock = RESTOCK_ON.includes(status);
  const paymentStatus = status === 'cancelled' || status === 'refunded'
    ? (order.payment_status === 'paid' ? 'refunded' : order.payment_status)
    : order.payment_status;

  const updated = await repo.tx(async (t) => {
    if (shouldRestock) await t.restockOrder(order.id, actorId, status === 'cancelled' ? 'cancel' : 'return');
    const o = await t.updateOrderStatus(order.id, status, paymentStatus);
    if (status === 'refunded' || (status === 'cancelled' && order.payment_status === 'paid')) {
      const p = await t.findPaymentByOrder(order.id);
      if (p && p.status === 'paid') {
        await t.updatePayment(p.id, { status: 'refunded' });
        const r = await payments.refund({ amount: p.amount, providerRef: p.provider_ref, provider: p.provider });
        if (r.status === 'refund_failed') throw httpError(502, `Refund could not be completed: ${r.error}`);
      }
    }
    return o;
  });

  return repo.getOrderDetail(updated.id);
}

module.exports = { listMine, detailMine, listAdmin, detailAdmin, updateStatus, TRANSITIONS };
