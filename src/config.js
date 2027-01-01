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
    // Fail fast when the host is unreachable (hosted pooler blips) instead of
    // letting a black-holed TCP connect hold every API request open.
    connectTimeoutMs: Number(process.env.PG_CONNECT_TIMEOUT_MS || 10000),
  },
  // Delivery fee (KSh) by county. A customer who doesn't give a county pays the default.
  shipping: {
    countyFees: { nairobi: 200, kiambu: 350, machakos: 350, kajiado: 350 },
    defaultFee: 500,
  },
};

// MySQL mode when DB_HOST + DB_USER + DB_NAME are all configured; PostgreSQL
// when DATABASE_URL (or PGHOST+PGDATABASE) is set. The application requires
// one of the two — there is no demo mode; init() throws if neither works.
config.mysqlEnabled = Boolean(config.db.host && config.db.user && config.db.database);

// PostgreSQL mode (hosted deployment) when DATABASE_URL — or PGHOST+PGDATABASE —
// is configured. Takes precedence over MySQL when both are present.
config.pgEnabled = Boolean(config.pg.url || (config.pg.host && config.pg.database));

// TEMPORARY (user request): the admin panel is OPEN — no login required —
// while authentication is being reworked. Set ADMIN_OPEN=false to restore
// the strict admin login (401/403) everywhere.
config.adminOpen = (process.env.ADMIN_OPEN || 'true').toLowerCase() !== 'false';

module.exports = config;
