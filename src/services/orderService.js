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

/**
 * Guest order tracking: order number + the email used at checkout.
 * Returns status only (no address, no payment or account details).
 * Unknown order and wrong email give the same 404, so the lookup can't be used to test emails.
 */
async function trackGuestOrder(orderNumber, phone) {
  const repo = getRepo();
  const on = String(orderNumber || '').trim();
  const digits = String(phone || '').replace(/[\s()-]/g, '');
  const notFound = () => httpError(404, 'No order matches those details.');
  const row = on ? await repo.findOrderByNumber(on) : null;
  if (!row) throw notFound();
  // Phone on the order (guest details) or, for a signed-in order, the account phone.
  const orderPhone = String(row.customer_phone || '').replace(/[\s()-]/g, '');
  const user = row.user_id ? await repo.findUserById(row.user_id) : null;
  const accountPhone = user ? String(user.phone || '').replace(/[\s()-]/g, '') : '';
  if (!digits || (digits !== orderPhone && digits !== accountPhone)) throw notFound();
  const order = await repo.getOrderDetail(row.id);
  return {
    order_number: order.order_number,
    status: order.status,
    payment_status: order.payment_status,
    created_at: order.created_at,
    total: order.total,
    items: (order.items || []).map((i) => ({ product_name: i.product_name, qty: i.qty })),
  };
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
  // Cash on delivery: the money is collected on delivery, so a delivered COD order becomes paid.
  const collectsOnDelivery = status === 'delivered' && order.payment_status === 'pending';
  const paymentStatus = status === 'cancelled' || status === 'refunded'
    ? (order.payment_status === 'paid' ? 'refunded' : order.payment_status)
    : (collectsOnDelivery ? 'paid' : order.payment_status);

  const updated = await repo.tx(async (t) => {
    if (shouldRestock) await t.restockOrder(order.id, actorId, status === 'cancelled' ? 'cancel' : 'return');
    const o = await t.updateOrderStatus(order.id, status, paymentStatus);
    if (collectsOnDelivery) {
      const cod = await t.findPaymentByOrder(order.id);
      if (cod && cod.status === 'pending') await t.updatePayment(cod.id, { status: 'paid' });
    }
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

module.exports = { listMine, detailMine, trackGuestOrder, listAdmin, detailAdmin, updateStatus, TRANSITIONS };
