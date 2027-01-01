'use strict';
/** Admin sign-in controllers (customers have no accounts). Cookies carry the JWT; body never carries secrets. */
const authService = require('../services/authService');
const { asyncHandler } = require('../middleware/errorHandler');
const { COOKIE, cookieOpts } = require('../middleware/auth');

const setAuthCookie = (res, token) => res.cookie(COOKIE, token, cookieOpts);


const login = asyncHandler(async (req, res) => {
  const { user, token } = await authService.login({ ...req.body, guestKey: req.guestKey });
  setAuthCookie(res, token);
  res.json({ success: true, data: { user, token } });
});

/** Auto-provisioned session for the open (sign-in-free) storefront. */

const logout = asyncHandler(async (req, res) => {
  res.clearCookie(COOKIE, { path: '/' });
  res.json({ success: true, data: { message: 'Logged out.' } });
});

const me = asyncHandler(async (req, res) => {
  const user = await authService.me(req.user.id);
  res.json({ success: true, data: { user } });
});


module.exports = { login, logout, me };
