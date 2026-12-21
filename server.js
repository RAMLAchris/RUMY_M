'use strict';
/**
 * MY BRAND — application entry point.
 *
 *   Customer website  →  public/            (HTML/CSS/vanilla JS)
 *   Admin panel       →  public/admin/      (HTML/CSS/vanilla JS)
 *   REST API          →  /api/*             (Express, one backend for both)
 *   Database         →  MySQL (or in-memory DEMO MODE when unconfigured)
 *
 * Start:  npm install  →  npm run seed  →  npm start
 */
const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const cors = require('cors');

const config = require('./src/config');
const { init } = require('./src/db');
const { attachIdentity } = require('./src/middleware/auth');
const api = require('./src/routes');

const app = express();

// ------------------------------------------------------------- middleware
app.disable('x-powered-by');
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(attachIdentity); // resolves req.user (JWT) + req.guestKey (cart cookie)

// --------------------------------------------------------- static assets
app.use('/uploads', express.static(path.join(__dirname, 'public', 'uploads')));
app.use('/shared', express.static(path.join(__dirname, 'public', 'shared')));
app.use('/admin', express.static(path.join(__dirname, 'public', 'admin')));
app.use('/', express.static(path.join(__dirname, 'public', 'customer')));

// ------------------------------------------------------------------ API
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
(async () => {
  await init();
  app.listen(config.port, '0.0.0.0', () => {
    console.log(`──────────────────────────────────────────────`);
    console.log(`  My Brand e-commerce`);
    console.log(`  Storefront : http://localhost:${config.port}/`);
    console.log(`  Admin panel: http://localhost:${config.port}/admin`);
    console.log(`  Database   : ${require('./src/db').mode().toUpperCase()}`);
    console.log(`──────────────────────────────────────────────`);
  });
})().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
