'use strict';
/**
 * MY BRAND — application entry point.
 *
 *   Customer website  →  public/            (HTML/CSS/vanilla JS)
 *   Admin panel       →  public/admin/      (HTML/CSS/vanilla JS)
 *   REST API          →  /api/*             (Express, one backend for both)
 *   Database         →  PostgreSQL or MySQL (required — no demo mode)
 *
 * Start:  npm install  →  npm run seed  →  npm start
 */
const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const cors = require('cors');

const config = require('./src/config');
const { ensureReady } = require('./src/db');
const { httpError } = require('./src/errors');
const { attachIdentity } = require('./src/middleware/auth');
const api = require('./src/routes');

const app = express();

// Start connecting to the database immediately (local boot AND serverless
// cold starts). API routes below wait for it; static files do not need it.
// Warm-up only — failures are retried per request by ensureReady (below).
ensureReady().catch(() => {});

// ------------------------------------------------------------- middleware
app.disable('x-powered-by');
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(attachIdentity); // resolves req.user (JWT) + req.guestKey (cart cookie)

// --------------------------------------------------------- static assets
// Code assets (JS/CSS) are never cached: browsers must re-fetch them on every
// load so a redeploy (e.g. removing the demo banner) is visible immediately
// instead of a stale cached bundle keep showing removed UI.
const noStoreCode = {
  setHeaders: (res, filePath) => {
    if (/\.(js|css|map)$/.test(filePath)) res.setHeader('Cache-Control', 'no-store');
  },
};
app.use('/uploads', express.static(path.join(__dirname, 'public', 'uploads')));
app.use('/shared', express.static(path.join(__dirname, 'public', 'shared'), noStoreCode));
app.use('/admin', express.static(path.join(__dirname, 'public', 'admin'), noStoreCode));
app.use('/', express.static(path.join(__dirname, 'public', 'customer'), noStoreCode));

// ------------------------------------------------------------------ API
// API gate: wait for the database, but never forever. A failed attempt is
// retried on the next request (ensureReady does not memoise failures), and
// every request races a short timeout so clients get a clean 503 JSON during
// a hosted-database blip instead of a hung request or a generic 500.
// /api/health is exempt so diagnostics keep answering while the DB is down.
const GATE_MS = Number(process.env.API_GATE_TIMEOUT_MS || 12000);
app.use('/api', (req, res, next) => {
  if (req.path === '/health') return next();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(httpError(503, 'Database is starting — please retry in a few seconds.')), GATE_MS);
  });
  Promise.race([
    ensureReady().catch(() => { throw httpError(503, 'Database temporarily unavailable — please retry in a few seconds.'); }),
    timeout,
  ])
    .then(() => next(), next)
    .finally(() => clearTimeout(timer));
});
app.use('/api', api);

// SPA fallbacks (only non-/api, non-file GETs)
app.get(['/admin', '/admin/*'], (req, res, next) => {
  if (req.path.startsWith('/admin/') && path.extname(req.path)) return next();
  res.sendFile(path.join(__dirname, 'public', 'admin', 'index.html'));
});
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api') || path.extname(req.path)) return next();
  res.sendFile(path.join(__dirname, 'public', 'customer', 'index.html'));
});

app.use((req, res) => res.status(404).json({ success: false, error: 'Not found' }));

// ------------------------------------------------------------------ boot
// Local run (`node server.js`) listens on a port; on Vercel the exported app
// IS the serverless function (require.main !== module there).
module.exports = app;

if (require.main === module) {
  ensureReady()
    .then(() => {
      app.listen(config.port, '0.0.0.0', () => {
        console.log(`──────────────────────────────────────────────`);
        console.log(`  My Brand e-commerce`);
        console.log(`  Storefront : http://localhost:${config.port}/`);
        console.log(`  Admin panel: http://localhost:${config.port}/admin`);
        console.log(`  Database   : ${require('./src/db').mode().toUpperCase()}`);
        console.log(`──────────────────────────────────────────────`);
      });
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}
