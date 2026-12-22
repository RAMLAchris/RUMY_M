'use strict';
/** Authentication service: register / login / session merge of guest data. */
const bcrypt = require('bcryptjs');
const { httpError } = require('../errors');
const { getRepo } = require('../db');
const { sign } = require('../middleware/auth');
const { validEmail } = require('../utils/helpers');

const publicUser = (u) => u && ({ id: u.id, name: u.name, email: u.email, role: u.role, phone: u.phone || null, status: u.status, created_at: u.created_at });

/**
 * After a successful login/registration the guest's anonymous bag and any
 * wishlist intent are merged into the account — one cart per customer.
 */
async function mergeGuestIntoUser(repo, userId, guestKey) {
  if (!guestKey) return;
  const userCart = await repo.getOrCreateCart({ userId });
  const guestCart = await repo.findCart({ guestKey });
  if (guestCart && guestCart.id !== userCart.id) {
    await repo.mergeCarts(guestCart.id, userCart.id);
  } else if (guestCart && guestCart.id === userCart.id) {
    await repo.bindCartToUser(guestCart.id, userId);
  }
}

async function register({ name, email, password, phone, guestKey }) {
  const repo = getRepo();
  if (!validEmail(email)) throw httpError(400, 'Please enter a valid email address.');
  if (!password || String(password).length < 8) throw httpError(400, 'Password must be at least 8 characters.');
  if (!name || String(name).trim().length < 2) throw httpError(400, 'Please enter your name.');

  const user = await repo.createUser({
    name: String(name).trim(), email: String(email).trim().toLowerCase(),
    password_hash: bcrypt.hashSync(String(password), 10),
    phone: phone || null, role: 'customer',
  });
  await repo.getOrCreateWishlist(user.id);
  await mergeGuestIntoUser(repo, user.id, guestKey);
  return { user: publicUser(user), token: sign(user) };
}

async function login({ email, password, guestKey }) {
  const repo = getRepo();
  const user = await repo.findUserByEmail(email);
  if (!user || !bcrypt.compareSync(String(password || ''), user.password_hash)) {
    throw httpError(401, 'Incorrect email or password.');
  }
  if (user.status !== 'active') throw httpError(403, 'This account has been disabled. Contact support.');
  await mergeGuestIntoUser(repo, user.id, guestKey);
  return { user: publicUser(user), token: sign(user) };
}

/**
 * OPEN SESSION — the storefront no longer shows a sign-in page. When a visitor
 * performs an action that needs an identity (wishlist, checkout, orders,
 * account), the client calls this endpoint and receives a ready-made session:
 * a lightweight guest account + JWT cookie + merged guest bag. Register/login
 * endpoints still exist (API clients, tests, admin), but nobody is forced
 * through them on the customer website.
 */
async function openSession({ guestKey, attempt = 0 }) {
  const repo = getRepo();
  const rand = require('crypto').randomBytes(6).toString('hex');
  let user;
  try {
    user = await repo.createUser({
      name: `Guest ${rand.slice(0, 4).toUpperCase()}`,
      email: `open-${rand}@mybrand.local`,
      password_hash: bcrypt.hashSync(require('crypto').randomBytes(24).toString('hex'), 10),
      phone: null, role: 'customer',
    });
  } catch (err) {
    if (err && err.status === 409 && attempt < 2) return openSession({ guestKey, attempt: attempt + 1 });
    throw err;
  }
  await repo.getOrCreateWishlist(user.id);
  await mergeGuestIntoUser(repo, user.id, guestKey);
  return { user: publicUser(user), token: sign(user), open: true };
}

async function me(userId) {
  const repo = getRepo();
  const user = await repo.findUserById(userId);
  if (!user) throw httpError(401, 'Session expired. Please log in again.');
  return publicUser(user);
}

/** Profile update — password change requires the current password. */
async function updateProfile(userId, { name, phone, current_password, new_password }) {
  const repo = getRepo();
  const user = await repo.findUserById(userId);
  if (!user) throw httpError(404, 'User not found.');
  const fields = {};
  if (name !== undefined) {
    if (String(name).trim().length < 2) throw httpError(400, 'Name is too short.');
    fields.name = String(name).trim();
  }
  if (phone !== undefined) fields.phone = phone || null;
  if (new_password) {
    if (!current_password || !bcrypt.compareSync(String(current_password), user.password_hash)) {
      throw httpError(400, 'Current password is incorrect.');
    }
    if (String(new_password).length < 8) throw httpError(400, 'New password must be at least 8 characters.');
    fields.password_hash = bcrypt.hashSync(String(new_password), 10);
  }
  const updated = await repo.updateUser(userId, fields);
  return publicUser(updated);
}

module.exports = { register, login, openSession, me, updateProfile, publicUser, mergeGuestIntoUser };
