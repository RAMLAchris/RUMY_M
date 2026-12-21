'use strict';
/** API router: /api/health, /api/* (storefront) and /api/admin/* (panel). */
const express = require('express');
const publicRoutes = require('./public');
const adminRoutes = require('./admin');
const { notFound, errorHandler } = require('../middleware/errorHandler');
const { mode } = require('../db');
const config = require('../config');

const router = express.Router();

router.get('/health', (req, res) => {
  res.json({
    success: true,
    data: {
      status: 'ok',
      mode: mode(), // 'mysql' or 'demo' — the UI shows this banner
      payment_provider: config.paymentProvider,
      demo_mode: mode() !== 'mysql',
      time: new Date().toISOString(),
    },
  });
});

router.use('/', publicRoutes);
router.use('/admin', adminRoutes);

router.use(notFound);
router.use(errorHandler);

module.exports = router;
