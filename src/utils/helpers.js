'use strict';
const crypto = require('crypto');

/** Round money to 2 decimals to avoid floating-point drift. */
const money = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** URL-safe slug from a product/category name. */
const slugify = (str) =>
  String(str || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

/** Order numbers like MB-20261221-8F3K2Q (readable + unique). */
const orderNumber = () => {
  const d = new Date();
  const ymd = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  const rand = crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 6);
  return `MB-${ymd}-${rand}`;
};

/** Random guest key for anonymous carts. */
const guestKey = () => `gk_${crypto.randomBytes(16).toString('hex')}`;

/** Parse "page=2&limit=24" into clamped pagination params. */
const pagination = (query, { defaultLimit = 24, maxLimit = 60 } = {}) => {
  let page = Math.max(1, parseInt(query.page, 10) || 1);
  let limit = Math.min(maxLimit, Math.max(1, parseInt(query.limit, 10) || defaultLimit));
  return { page, limit, offset: (page - 1) * limit };
};

/** Extract a whitelisted subset of a request body (rejects unknown fields). */
const pick = (obj, keys) => {
  const out = {};
  for (const k of keys) if (obj && obj[k] !== undefined) out[k] = obj[k];
  return out;
};

const validEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || ''));

module.exports = { money, slugify, orderNumber, guestKey, pagination, pick, validEmail };
