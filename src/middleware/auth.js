'use strict';
const jwt = require('jsonwebtoken');
const config = require('../config');
const { httpError } = require('../errors');
const { guestKey } = require('../utils/helpers');

const COOKIE = 'mybrand_token';
const ADMIN_COOKIE = 'mybrand_admin_token';
const GUEST_COOKIE = 'mybrand_guest';

const sign = (user) =>
  jwt.sign({ sub: user.id, role: user.role, email: user.email, name: user.name }, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn,
  });

const verify = (token) => jwt.verify(token, config.jwtSecret);

const cookieOpts = {
  httpOnly: true,
  sameSite: 'lax',
  path: '/',
  maxAge: 7 * 24 * 60 * 60 * 1000,
};

/**
 * Global pre-route middleware:
 *  1. Attaches `req.user` when a valid JWT cookie or Authorization header is
 *     present (does NOT require login).
 *  2. Attaches `req.guestKey` — a stable per-browser key so guests keep their
 *     cart across sessions (cookie is httpOnly and re-generated if missing).
 */
function attachIdentity(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : (req.cookies[COOKIE] || req.cookies[ADMIN_COOKIE]);
  try {
    if (token) {
      const payload = verify(token);
      req.user = { id: Number(payload.sub), role: payload.role, email: payload.email, name: payload.name };
    }
  } catch (e) {
    // expired/tampered token → treat as anonymous; user can log in again
    res.clearCookie(COOKIE, { path: '/' });
    res.clearCookie(ADMIN_COOKIE, { path: '/' });
  }
  if (!req.cookies[GUEST_COOKIE]) {
    req.guestKey = guestKey();
    res.cookie(GUEST_COOKIE, req.guestKey, cookieOpts);
  } else {
    req.guestKey = req.cookies[GUEST_COOKIE];
  }
  next();
}

/** 401 unless a valid login exists. */
function requireAuth(req, res, next) {
  if (!req.user) return next(httpError(401, 'Please log in to continue.'));
  next();
}

/** 401 if anonymous, 403 if logged in but not an admin. */
function requireAdmin(req, res, next) {
  if (!req.user) return next(httpError(401, 'Admin login required.'));
  if (req.user.role !== 'admin') return next(httpError(403, 'Administrator access only.'));
  next();
}

module.exports = { sign, cookieOpts, COOKIE, ADMIN_COOKIE, GUEST_COOKIE, attachIdentity, requireAuth, requireAdmin };
