'use strict';
/**
 * CLI seeder for MySQL:
 *   npm run seed            → apply db/schema.sql (if needed) + load seed data
 *   npm run seed -- --force → insert missing seed rows even if partially seeded
 *
 * Idempotent: existing categories/products/users (by slug/email) are skipped.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const config = require('../src/config');

async function main() {
  if (!config.mysqlEnabled) {
    console.log('MySQL is not configured (DB_HOST / DB_USER / DB_NAME empty in .env).');
    console.log('This seeder targets MySQL; for PostgreSQL the schema and seed');
    console.log('apply automatically at server startup (src/db/pg.js → ensureReady).');
    return;
  }
  const force = process.argv.includes('--force');

  // 1) ensure schema
  const conn = await mysql.createConnection({
    host: config.db.host, port: config.db.port, user: config.db.user,
    password: config.db.password, multipleStatements: true,
  });
  const schema = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
  await conn.query(schema);
  console.log('[seed] Schema ensured (db/schema.sql).');
  await conn.end();

  // 2) load data
  const { MysqlRepo } = require('../src/db/mysql');
  const { seedDatabase } = require('../src/db/seedCore');
  const repo = new MysqlRepo();
  const check = await repo._get('SELECT COUNT(*) AS c FROM users');
  if (Number(check.c) > 0 && !force) {
    console.log('[seed] Database already has users — skipping (use --force to top up missing rows).');
    return;
  }
  const r = await seedDatabase(repo);
  console.log('[seed] Done:', JSON.stringify(r));
  console.log('[seed] Admin login:   admin@mybrand.com / Admin123!');
  console.log('[seed] Customer login: customer@mybrand.com / Customer123!');
}

main().then(() => process.exit(0)).catch((err) => { console.error('[seed] FAILED:', err.message); process.exit(1); });
