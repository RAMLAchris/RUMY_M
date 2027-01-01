'use strict';
/**
 * Guest checkout service.
 *
 * Customers never register or log in. The bag is tied to the browser (guest key),
 * and checkout only asks for a name and phone number. Everything else is optional:
 * county (sets the delivery fee), landmark, delivery notes and GPS location.
 *
 * Order of operations (all DB work inside ONE transaction):
 *   1. Validate the customer details and the optional location (server-side).
 *   2. Load the server-side bag. Client prices are ignored completely.
 *   3. Validate every line: product active, variant exists, stock sufficient.
 *   4. Compute subtotal from DB prices and add the county delivery fee.
 *   5. Insert the order + snapshot items, decrement stock conditionally
 *      (`AND stock >= ?` → concurrent checkouts cannot oversell), record the
 *      inventory movements and a pending cash-on-delivery payment row.
 *   6. Clear the bag (atomic with the order → a double submit creates no second order).
 */
const { httpError } = require('../errors');
const { getRepo } = require('../db');
const { money } = require('../utils/helpers');
const config = require('../config');
const { getCart } = require('./cartService');

const PAYMENT_METHOD = 'cash_on_delivery';
const PAYMENT_PROVIDER = 'cod';

/** Delivery fee for a county name (case-insensitive). Unknown or missing county → default fee. */
function deliveryFee(county) {
  const key = String(county || '').trim().toLowerCase();
  const fees = config.shipping.countyFees;
  return money(Object.prototype.hasOwnProperty.call(fees, key) ? fees[key] : config.shipping.defaultFee);
}

function cleanText(value, max) {
  return value == null ? '' : String(value).trim().slice(0, max);
}

/**
 * Validates the customer block. Returns a clean object or throws a 400 with
 * per-field messages the storefront shows next to each input.
 */
function validateCustomer(input = {}) {
  const errors = {};
  const name = cleanText(input.customerName, 120);
  const phone = cleanText(input.customerPhone, 40).replace(/[\s()-]/g, '');
  const email = cleanText(input.email, 190);
  const county = cleanText(input.county, 60);
  const town = cleanText(input.town, 120);
  const address = cleanText(input.address, 255);
  const landmark = cleanText(input.landmark, 200);
  const notes = cleanText(input.notes, 500);

  if (name.length < 2) errors.customerName = 'Please enter your full name.';
  if (!/^\+?\d{9,15}$/.test(phone)) errors.customerPhone = 'Enter a valid phone number (for example 0712345678).';
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = 'Enter a valid email or leave it blank.';
  if (!county) errors.county = 'Choose your county.';
  if (!town) errors.town = 'Enter your town.';
  if (!address) errors.address = 'Enter your delivery address.';

  // Optional location. GPS is never required; coordinates must be real and in range.
  let latitude = null;
  let longitude = null;
  let locationSource = null;
  const hasLat = input.latitude !== undefined && input.latitude !== null && input.latitude !== '';
  const hasLng = input.longitude !== undefined && input.longitude !== null && input.longitude !== '';
  if (hasLat || hasLng) {
    const lat = Number(input.latitude);
    const lng = Number(input.longitude);
    if (!hasLat || !hasLng || !Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      errors.location = 'The shared location was not valid. Please try again or continue without it.';
    } else {
      latitude = Number(lat.toFixed(6));
      longitude = Number(lng.toFixed(6));
      locationSource = 'gps';
    }
  }

  if (Object.keys(errors).length) throw httpError(400, 'Please check your details.', errors);
  return {
    name, phone, email, county, town, address, landmark, notes,
    latitude, longitude, locationSource,
  };
}

/** What the checkout page shows before the customer submits. */
async function summary(userId, guestKey) {
  const cart = await getCart(userId, guestKey);
  return {
    cart,
    shipping: deliveryFee(null), // default until a county is chosen on the page
    delivery_fees: config.shipping.countyFees,
    default_delivery_fee: money(config.shipping.defaultFee),
    total: money(cart.subtotal + deliveryFee(null)),
    currency: 'KES',
    payment_methods: [
      { code: PAYMENT_METHOD, label: 'Cash on delivery', available: true },
      { code: 'mpesa', label: 'M-Pesa', available: false },
    ],
  };
}

async function placeOrder(userId, guestKey, body = {}) {
  const customer = validateCustomer(body);
  if (body.paymentMethod && body.paymentMethod !== PAYMENT_METHOD) {
    throw httpError(400, 'That payment method is not available yet.', { paymentMethod: 'Choose cash on delivery.' });
  }
  const repo = getRepo();

  const { order } = await repo.tx(async (t) => {
    const cart = await t.getOrCreateCart({ userId, guestKey });
    const items = await t.getCartItems(cart.id);
    if (!items.length) throw httpError(400, 'Your bag is empty.');
    for (const it of items) {
      if (!it.is_active) throw httpError(409, `${it.product_name} is no longer available.`);
      if (it.stock < it.qty) throw httpError(409, `Only ${it.stock} left of ${it.product_name} (${it.size} / ${it.colour}).`);
      if (!Number.isInteger(it.qty) || it.qty < 1) throw httpError(400, 'Invalid quantity in your bag.');
    }
    const subtotal = money(items.reduce((s, i) => s + i.line_total, 0));
    const shipping = deliveryFee(customer.county);
    const created = await t.createOrder({
      userId,
      guest: {
        name: customer.name,
        phone: customer.phone,
        email: customer.email || null,
        county: customer.county,
        town: customer.town,
        address: customer.address,
        landmark: customer.landmark || null,
        latitude: customer.latitude,
        longitude: customer.longitude,
        locationSource: customer.locationSource,
      },
      subtotal,
      shipping,
      total: money(subtotal + shipping),
      items,
      shippingMethod: 'standard',
      notes: customer.notes || null,
    });
    await t.createPayment({
      orderId: created.id, provider: PAYMENT_PROVIDER, amount: created.total, status: 'pending', method: PAYMENT_METHOD,
    });
    await t.clearCart(cart.id); // duplicate-submit guard
    return { order: created };
  });

  const detail = await repo.getOrderDetail(order.id);
  return { order: detail, payment_status: detail.payment_status, payment_method: PAYMENT_METHOD, ok: true };
}

module.exports = { summary, placeOrder, deliveryFee, validateCustomer };
