'use strict';
/** Admin-only services: dashboard, customers, inventory, reports. */
const { httpError } = require('../errors');
const { getRepo } = require('../db');
const { money } = require('../utils/helpers');

// ------------------------------------------------------------- dashboard
async function dashboard() {
  const repo = getRepo();
  const [stats, sales, best, lowStock] = await Promise.all([
    repo.dashboardStats(),
    repo.salesByMonth(6),
    repo.bestSellers(6),
    repo.lowStockVariants(8),
  ]);
  return { ...stats, sales_by_month: sales, best_sellers: best, low_stock: lowStock };
}

// ------------------------------------------------------------- customers
async function listCustomers(query = {}) {
  return getRepo().listUsers({ q: query.q || '', role: 'customer', page: query.page, limit: query.limit });
}

async function customerDetail(id) {
  const repo = getRepo();
  const user = await repo.findUserById(id);
  if (!user || user.role !== 'customer') throw httpError(404, 'Customer not found.');
  const orders = await repo.listOrdersByUser(id, { limit: 50 });
  const addresses = await repo.listAddresses(id);
  const { password_hash, ...safe } = user;
  return { ...safe, orders: orders.rows, addresses };
}

async function setCustomerStatus(id, status) {
  const repo = getRepo();
  const user = await repo.findUserById(id);
  if (!user || user.role !== 'customer') throw httpError(404, 'Customer not found.');
  if (!['active', 'disabled'].includes(status)) throw httpError(400, 'Invalid status.');
  const updated = await repo.updateUser(id, { status });
  const { password_hash, ...safe } = updated;
  return safe;
}

// ------------------------------------------------------------- inventory
async function listInventory(query = {}) {
  return getRepo().listVariantsAdmin({
    q: query.q || '', lowStock: query.lowStock === 'true' || query.lowStock === '1',
    page: query.page, limit: query.limit,
  });
}

async function adjustInventory(variantId, { delta, stock, reason = 'adjustment' }, actorId) {
  const repo = getRepo();
  const variant = await repo.findVariant(variantId);
  if (!variant) throw httpError(404, 'Variant not found.');
  let change;
  if (stock !== undefined) {
    const target = Number(stock);
    if (!Number.isInteger(target) || target < 0) throw httpError(400, 'Stock must be 0 or more.');
    change = target - variant.stock;
  } else if (delta !== undefined) {
    change = Number(delta);
    if (!Number.isInteger(change) || change === 0) throw httpError(400, 'Delta must be a non-zero whole number.');
  } else {
    throw httpError(400, 'Provide either delta or stock.');
  }
  if (!['adjustment', 'restock', 'return'].includes(reason)) reason = 'adjustment';
  if (change === 0) return variant;
  return repo.adjustStock(variantId, change, reason, actorId, null);
}

async function movements(query = {}) {
  return getRepo().listMovements({ page: query.page, limit: query.limit });
}

// --------------------------------------------------------------- reports
async function reports() {
  const repo = getRepo();
  const [sales, best, inventory, stats] = await Promise.all([
    repo.salesByMonth(12),
    repo.bestSellers(10),
    repo.inventoryReport(),
    repo.dashboardStats(),
  ]);
  return {
    sales_by_month: sales,
    best_sellers: best,
    inventory: { rows: inventory.rows.slice(0, 50), total_units: inventory.total_units, stock_value: money(inventory.stock_value), total_variants: inventory.rows.length },
    totals: {
      revenue: stats.revenue, orders: stats.total_orders, products: stats.total_products,
      customers: stats.total_customers, pending_orders: stats.pending_orders, low_stock: stats.low_stock_count,
    },
  };
}

module.exports = { dashboard, listCustomers, customerDetail, setCustomerStatus, listInventory, adjustInventory, movements, reports };
