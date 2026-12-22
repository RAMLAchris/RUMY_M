'use strict';
/** Auth + profile controllers. Cookies carry the JWT; body never carries secrets. */
const authService = require('../services/authService');
const { asyncHandler } = require('../middleware/errorHandler');
const { COOKIE, cookieOpts } = require('../middleware/auth');

const setAuthCookie = (res, token) => res.cookie(COOKIE, token, cookieOpts);

const register = asyncHandler(async (req, res) => {
  const { user, token } = await authService.register({ ...req.body, guestKey: req.guestKey });
  setAuthCookie(res, token);
  res.status(201).json({ success: true, data: { user, token } });
});

const login = asyncHandler(async (req, res) => {
  const { user, token } = await authService.login({ ...req.body, guestKey: req.guestKey });
  setAuthCookie(res, token);
  res.json({ success: true, data: { user, token } });
});

/** Auto-provisioned session for the open (sign-in-free) storefront. */
const openSession = asyncHandler(async (req, res) => {
  const { user, token } = await authService.openSession({ guestKey: req.guestKey });
  setAuthCookie(res, token);
  res.status(201).json({ success: true, data: { user, token, open: true } });
});

const logout = asyncHandler(async (req, res) => {
  res.clearCookie(COOKIE, { path: '/' });
  res.json({ success: true, data: { message: 'Logged out.' } });
});

const me = asyncHandler(async (req, res) => {
  const user = await authService.me(req.user.id);
  res.json({ success: true, data: { user } });
});

const updateProfile = asyncHandler(async (req, res) => {
  const user = await authService.updateProfile(req.user.id, req.body);
  res.json({ success: true, data: { user } });
});

module.exports = { register, login, openSession, logout, me, updateProfile };
