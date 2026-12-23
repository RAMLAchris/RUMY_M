'use strict';
require('dotenv').config();

const config = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  jwtSecret: process.env.JWT_SECRET || 'dev-only-insecure-secret-change-me',
  jwtExpiresIn: '7d',
  paymentProvider: (process.env.PAYMENT_PROVIDER || 'demo').toLowerCase(),
  stripeSecretKey: process.env.STRIPE_SECRET_KEY || '',
  db: {
    host: process.env.DB_HOST || '',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || '',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || '',
  },
  pg: {
    // Hosted deployments (Vercel + Supabase) supply DATABASE_URL;
    // local Postgres can use PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE.
    url: process.env.DATABASE_URL || '',
    host: process.env.PGHOST || '',
    port: Number(process.env.PGPORT || 5432),
    user: process.env.PGUSER || '',
    password: process.env.PGPASSWORD || '',
    database: process.env.PGDATABASE || '',
  },
  shipping: {
    freeOver: 150, // free standard shipping on orders over $150
    standard: 9.95,
    express: 24.95,
  },
};

// MySQL mode only when DB_HOST + DB_USER + DB_NAME are all configured.
// Otherwise the server runs in DEMO MODE (in-memory data) so the system can be
// explored before MySQL is set up. Demo mode is always labelled in the UI.
config.mysqlEnabled = Boolean(config.db.host && config.db.user && config.db.database);

// PostgreSQL mode (hosted deployment) when DATABASE_URL — or PGHOST+PGDATABASE —
// is configured. Takes precedence over MySQL when both are present.
config.pgEnabled = Boolean(config.pg.url || (config.pg.host && config.pg.database));

module.exports = config;
