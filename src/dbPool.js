'use strict';
/**
 * MySQL connection pool (mysql2). ALL queries go through `query()` /
 * `execute()` with bound parameters (prepared statements) — user input is
 * never concatenated into SQL, which prevents SQL injection.
 */
const mysql = require('mysql2/promise');
const config = require('./config');

let pool = null;

function getPool() {
  if (!pool) {
    pool = mysql.createPool({
      host: config.db.host,
      port: config.db.port,
      user: config.db.user,
      password: config.db.password,
      database: config.db.database,
      waitForConnections: true,
      connectTimeout: 8000, // fail fast on unreachable MySQL (no hung requests)
      connectionLimit: 10,
      queueLimit: 0,
      dateStrings: true,
      decimalNumbers: true,
      charset: 'utf8mb4_general_ci',
    });
  }
  return pool;
}

/** Prepared-statement query. Returns rows (SELECT) or the result header. */
async function execute(sql, params = []) {
  const [result] = await getPool().execute(sql, params);
  return result;
}

/** Run `fn(conn)` inside a transaction; commit on success, rollback on error. */
async function withTransaction(fn) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function ping() {
  await getPool().query('SELECT 1');
  return true;
}

module.exports = { getPool, execute, withTransaction, ping };
