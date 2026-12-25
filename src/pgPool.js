'use strict';
/**
 * PostgreSQL connection pool (pg) exposing the SAME surface as dbPool.js
 * (mysql2), so the repository layer runs unchanged against either database:
 *
 *   execute(sql, params)        → rows[] (SELECT) | {insertId, affectedRows}
 *   withTransaction(fn)         → fn receives a conn whose execute() returns
 *                                 the mysql2-style [result] tuple
 *   withLock(fn)                → session advisory lock (idempotent bootstrap)
 *
 * All queries use bound parameters ($1, $2, … converted from ? placeholders)
 * — user input is never concatenated into SQL, which prevents SQL injection.
 */
const { Pool, types } = require('pg');
const config = require('./config');

// Match the value shapes mysql2 produces (dateStrings + decimalNumbers), so
// services/controllers see identical data on both databases:
//   numeric/decimal → JS number, bigint (COUNT/SUM) → JS number,
//   timestamps      → 'YYYY-MM-DD HH:MM:SS' strings (never JS Date).
types.setTypeParser(20, (v) => Number(v));      // int8 / bigint
types.setTypeParser(1700, (v) => parseFloat(v)); // numeric
types.setTypeParser(1114, (v) => v);            // timestamp
types.setTypeParser(1184, (v) => v);            // timestamptz

let pool = null;

function getPool() {
  if (!pool) {
    const opts = {
      max: process.env.VERCEL ? 1 : 5,
      idleTimeoutMillis: process.env.VERCEL ? 5000 : 30000,
      // Bounded connect time: an unreachable pooler fails the attempt instead
      // of hanging the request (init retries, the API gate answers 503 fast).
      connectionTimeoutMillis: config.pg.connectTimeoutMs,
    };
    // With a connection string everything (host, sslmode, …) comes from it;
    // otherwise pg natively reads PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE.
    if (config.pg.url) opts.connectionString = config.pg.url;
    pool = new Pool(opts);
    pool.on('error', (err) => console.error('[pg] idle client error:', err.message));
  }
  return pool;
}

/** Replace ? placeholders with pg's $1, $2, … (SQL contains no literal ?). */
function toParams(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

/** mysql2-compatible result mapping on top of pg. */
async function runOn(client, sql, params = []) {
  const isInsert = /^\s*insert\b/i.test(sql);
  const text = (isInsert && !/\breturning\b/i.test(sql) ? `${toParams(sql)} RETURNING id` : toParams(sql));
  try {
    const res = await client.query(text, params);
    if (isInsert) {
      return { insertId: res.rows[0] ? res.rows[0].id : undefined, affectedRows: res.rows.length };
    }
    if (/^\s*(update|delete)\b/i.test(sql)) return { affectedRows: res.rowCount };
    return res.rows;
  } catch (err) {
    // Unique-violation → same error code the repo layer already handles.
    if (err && err.code === '23505') err.code = 'ER_DUP_ENTRY';
    throw err;
  }
}

/** Prepared-statement query. Returns rows (SELECT) or the result header. */
async function execute(sql, params = []) {
  return runOn(getPool(), sql, params);
}

/** Run `fn(conn)` inside a transaction; commit on success, rollback on error. */
async function withTransaction(fn) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const conn = { execute: async (sql, params = []) => [await runOn(client, sql, params)] };
    const result = await fn(conn);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Run `fn(client)` while holding a session advisory lock — serialises the
 * schema/seed bootstrap across concurrent serverless cold starts.
 */
async function withLock(fn) {
  // Transaction-scoped lock: safe behind Supabase's transaction pooler (6543),
  // where session-level advisory locks are not pinned to one backend. The lock
  // is released automatically on COMMIT/ROLLBACK.
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(842151)');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }
    throw err;
  } finally {
    client.release();
  }
}

async function ping() {
  await getPool().query('SELECT 1');
  return true;
}

module.exports = { getPool, execute, withTransaction, withLock, ping, runOn };
