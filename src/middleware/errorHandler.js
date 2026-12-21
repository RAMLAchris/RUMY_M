'use strict';
const { HttpError } = require('../errors');
const config = require('../config');

/** 404 for unknown API routes. */
function notFound(req, res) {
  res.status(404).json({ success: false, error: 'Not found' });
}

/**
 * Central error handler — the ONLY place that formats errors for the client.
 * Controllers/services just `throw httpError(400, '...')`.
 */
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ success: false, error: err.message, details: err.details });
  }
  // Multer file-size etc.
  if (err && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ success: false, error: 'File too large (max 5 MB).' });
  }
  console.error(`[error] ${req.method} ${req.path}:`, err);
  res.status(500).json({
    success: false,
    error: config.nodeEnv === 'production' ? 'Internal server error' : String(err.message || err),
  });
}

/** Wrap async route handlers so rejected promises reach errorHandler. */
const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

module.exports = { notFound, errorHandler, asyncHandler };
