'use strict';
/**
 * Shopping bag service — works for guests (browser cookie key) and for
 * logged-in accounts. Every price shown is computed from the database, never
 * from the client. Stock is re-validated on every mutation and again at
 * checkout.
 */
const { httpError } = require('../errors');
const { getRepo } = require('../db');
const { money } = require('../utils/helpers');

const MAX_QTY_PER_ITEM = 10;

async function getCart(userId, guestKey) {
  const repo = getRepo();
  const cart = await repo.getOrCreateCart({ userId, guestKey });
  const items = await repo.getCartItems(cart.id);
  const issues = [];
  for (const it of items) {
    if (!it.is_active) issues.push(`${it.product_name} is no longer available.`);
    else if (it.stock < it.qty) issues.push(`Only ${it.stock} left of ${it.product_name} (${it.size} / ${it.colour}).`);
  }
  const subtotal = money(items.reduce((s, i) => s + i.line_total, 0));
  return {
    id: cart.id,
    items: items.map((i) => ({ ...i, available: i.is_active && i.stock >= i.qty })),
    subtotal,
    count: items.reduce((s, i) => s + i.qty, 0),
    issues,
    valid: issues.length === 0 && items.length > 0,
  };
}

async function assertVariantSellable(variantId) {
  const repo = getRepo();
  const v = await repo.findVariant(variantId);
  if (!v) throw httpError(404, 'That size/colour is no longer available.');
  const product = await repo.findProductById(v.product_id);
  if (!product || product.is_active !== 1) throw httpError(404, 'This product is no longer available.');
  return { variant: v, product };
}

async function addItem(userId, guestKey, { variantId, qty }) {
  const repo = getRepo();
  const quantity = Math.max(1, Math.min(MAX_QTY_PER_ITEM, Number(qty) || 1));
  const { variant } = await assertVariantSellable(variantId);
  if (variant.stock < quantity) throw httpError(409, variant.stock === 0 ? 'This item is out of stock.' : `Only ${variant.stock} left in stock.`);

  const cart = await repo.getOrCreateCart({ userId, guestKey });
  const existing = await repo.findCartItem(cart.id, variantId);
  const nextQty = (existing ? existing.qty : 0) + quantity;
  if (nextQty > Math.min(MAX_QTY_PER_ITEM, variant.stock)) {
    throw httpError(409, `You can add at most ${Math.min(MAX_QTY_PER_ITEM, variant.stock)} of this item.`);
  }
  await repo.addCartItem(cart.id, variantId, quantity);
  return getCart(userId, guestKey);
}

async function updateItem(userId, guestKey, variantId, qty) {
  const repo = getRepo();
  const cart = await repo.getOrCreateCart({ userId, guestKey });
  const item = await repo.findCartItem(cart.id, variantId);
  if (!item) throw httpError(404, 'Item not found in your bag.');
  const quantity = Number(qty);
  if (quantity <= 0) {
    await repo.removeCartItem(item.id);
    return getCart(userId, guestKey);
  }
  if (!Number.isInteger(quantity) || quantity > MAX_QTY_PER_ITEM) throw httpError(400, `Quantity must be between 1 and ${MAX_QTY_PER_ITEM}.`);
  const { variant } = await assertVariantSellable(variantId);
  if (variant.stock < quantity) throw httpError(409, `Only ${variant.stock} left in stock.`);
  await repo.updateCartItem(item.id, quantity);
  return getCart(userId, guestKey);
}

async function removeItem(userId, guestKey, variantId) {
  const repo = getRepo();
  const cart = await repo.getOrCreateCart({ userId, guestKey });
  const item = await repo.findCartItem(cart.id, variantId);
  if (item) await repo.removeCartItem(item.id);
  return getCart(userId, guestKey);
}

module.exports = { getCart, addItem, updateItem, removeItem, MAX_QTY_PER_ITEM };
