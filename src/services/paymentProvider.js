'use strict';
/**
 * Payment provider abstraction.
 *
 *  - "demo"   (default): a clearly-labelled simulator that returns
 *    paid / pending / failed outcomes so the whole order workflow can be
 *    exercised end-to-end without a real PSP. The `simulate` field is a demo
 *    control ONLY and is ignored by real providers.
 *  - "stripe": server-to-server Charge call (set PAYMENT_PROVIDER=stripe and
 *    STRIPE_SECRET_KEY in .env). Never exposes keys to the browser.
 *
 * Providers NEVER trust client-sent amounts: the caller passes the total that
 * the server computed from the database.
 */
const crypto = require('crypto');
const config = require('../config');

async function charge({ amount, currency = 'USD', method = 'card', simulate = null, orderNumber }) {
  if (config.paymentProvider === 'stripe' && config.stripeSecretKey) {
    return stripeCharge({ amount, currency, method, orderNumber });
  }
  return demoCharge({ amount, currency, method, simulate, orderNumber });
}

async function refund({ amount, currency = 'USD', providerRef, provider = 'demo' }) {
  if (provider === 'stripe' && config.stripeSecretKey && providerRef) {
    try {
      const res = await fetch('https://api.stripe.com/v1/refunds', {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.stripeSecretKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ payment_intent: String(providerRef), amount: String(Math.round(amount * 100)) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ? data.error.message : 'Stripe refund failed');
      return { status: 'refunded', providerRef: data.id };
    } catch (err) {
      return { status: 'refund_failed', error: err.message };
    }
  }
  return { status: 'refunded', providerRef: providerRef || `demo_refund_${crypto.randomBytes(4).toString('hex')}` };
}

/** DEMO simulator — NOT a real payment. Clearly labelled everywhere. */
function demoCharge({ amount, simulate, orderNumber }) {
  const ref = `demo_pay_${crypto.randomBytes(6).toString('hex')}`;
  if (simulate === 'failure') return { status: 'failed', provider: 'demo', providerRef: ref, message: 'Simulated card decline.' };
  if (simulate === 'pending') return { status: 'pending', provider: 'demo', providerRef: ref, message: 'Simulated payment awaiting confirmation.' };
  return { status: 'paid', provider: 'demo', providerRef: ref, method: 'card', message: `Simulated payment of ${amount} ${'USD'} for ${orderNumber}.` };
}

/** Real Stripe charge (server-side only). */
async function stripeCharge({ amount, currency, method, orderNumber }) {
  try {
    const res = await fetch('https://api.stripe.com/v1/charges', {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.stripeSecretKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        amount: String(Math.round(amount * 100)),
        currency: currency.toLowerCase(),
        description: `My Brand order ${orderNumber}`,
        source: method || 'tok_visa', // in production use PaymentIntents + client tokens
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      return { status: 'failed', provider: 'stripe', providerRef: null, message: data.error ? data.error.message : 'Payment failed.' };
    }
    return { status: data.status === 'succeeded' ? 'paid' : 'pending', provider: 'stripe', providerRef: data.id, method: data.payment_method_details ? 'card' : 'card' };
  } catch (err) {
    return { status: 'failed', provider: 'stripe', providerRef: null, message: `Payment provider unreachable: ${err.message}` };
  }
}

module.exports = { charge, refund };
