'use strict';
/** Delivery address book controllers (per-customer, ownership enforced in repo). */
const { getRepo } = require('../db');
const { httpError } = require('../errors');
const { asyncHandler } = require('../middleware/errorHandler');

function normalize(body) {
  const data = {};
  for (const f of ['label', 'full_name', 'street', 'city', 'state', 'postal_code', 'country', 'phone']) {
    if (body[f] !== undefined) data[f] = String(body[f]).trim().slice(0, 255);
  }
  if (body.is_default !== undefined) data.is_default = !!body.is_default;
  if (!data.full_name || data.full_name.length < 2) throw httpError(400, 'Validation failed.', { full_name: 'Full name is required.' });
  if (!data.street || data.street.length < 3) throw httpError(400, 'Validation failed.', { street: 'Street address is required.' });
  if (!data.city || data.city.length < 2) throw httpError(400, 'Validation failed.', { city: 'City is required.' });
  return data;
}

const list = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { addresses: await getRepo().listAddresses(req.user.id) } });
});
const create = asyncHandler(async (req, res) => {
  const address = await getRepo().createAddress(req.user.id, normalize(req.body));
  res.status(201).json({ success: true, data: { address } });
});
const update = asyncHandler(async (req, res) => {
  const address = await getRepo().updateAddress(req.params.id, req.user.id, normalize(req.body));
  res.json({ success: true, data: { address } });
});
const remove = asyncHandler(async (req, res) => {
  await getRepo().deleteAddress(req.params.id, req.user.id);
  res.json({ success: true, data: { message: 'Address removed.' } });
});

module.exports = { list, create, update, remove };
