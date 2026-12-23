'use strict';
/**
 * Data-access layer facade.
 *
 *   mode === 'postgres' → real PostgreSQL (hosted deployment: Supabase)
 *   mode === 'mysql'    → real MySQL (local development, docker-compose)
 *
 * Both drivers implement the SAME repository interface, so every service,
 * controller and route is identical against either database. There is NO
 * demo/in-memory mode: the application refuses to start without a real
 * database, so every read and write in the UI always goes through SQL.
 *
 * Transactional flows use `repo.tx(async (t) => ...)` where `t` is a
 * repository bound to one connection (atomic commit/rollback).
 */
const config = require('../config');
const { HttpError, httpError } = require('../errors');

let repo = null;
// Last initialisation failure, surfaced by /api/health so a hosted deployment
// can be diagnosed without server logs (e.g. Vercel).
let lastInitError = null;

async function init() {
  if (repo) return repo;
  if (config.pgEnabled) {
    // Hosted poolers (Supavisor) can be cold on a project's first connections:
    // the tenant pool or metadata lookup may take a few seconds or fail once.
    // Retry with backoff before giving up, and label the failing phase so
    // /api/health shows WHERE it failed (ping = TCP+auth, ready = schema+seed).
    const attempts = 3;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      let phase = 'ping';
      try {
        const { PgRepo } = require('./pg');
        const candidate = new PgRepo();
        await candidate.ping();
        phase = 'ready';
        await candidate.ensureReady();
        repo = candidate;
        lastInitError = null;
        const target = config.pg.url
          ? config.pg.url.replace(/:[^:@/]*@/, ':***@')
          : `${config.pg.host}:${config.pg.port}/${config.pg.database}`;
        console.log(`[db] PostgreSQL mode → ${target}`);
        return repo;
      } catch (err) {
        lastInitError = `postgres(${phase} attempt ${attempt}/${attempts}): ${err.message}`;
        console.error(`[db] PostgreSQL ${phase} failed (attempt ${attempt}/${attempts}):`, err.message);
        if (attempt < attempts) {
          await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
        }
      }
    }
    console.error('[db] PostgreSQL failed after retries.');
  }
  if (config.mysqlEnabled) {
    try {
      const { MysqlRepo } = require('./mysql');
      const candidate = new MysqlRepo();
      await candidate.ping();
      await candidate.ensureSeeded();
      repo = candidate;
      lastInitError = null;
      console.log(`[db] MySQL mode → ${config.db.host}:${config.db.port}/${config.db.database}`);
      return repo;
    } catch (err) {
      lastInitError = `mysql: ${err.message}`;
      console.error('[db] MySQL connection failed:', err.message);
    }
  }
  // No demo mode: without a real database the application does not start.
  const why = config.pgEnabled || config.mysqlEnabled
    ? 'every configured database failed to connect'
    : 'no database configured (set DATABASE_URL for PostgreSQL, or DB_* for MySQL)';
  const err = new Error(`Database unavailable — ${why}. This application has no demo mode.`);
  lastInitError = err.message;
  throw err;
}

function getRepo() {
  if (!repo) throw new Error('Database not initialised — call init() first.');
  return repo;
}

/**
 * HTTP-layer gate: resolves once a repository is ready.
 *
 * Failures are NOT memoised — after a rejected attempt the next call starts
 * a fresh one, so a serverless instance heals itself the moment the database
 * is reachable again (a one-shot promise would leave the instance erroring
 * for the rest of its life). Concurrent callers share one in-flight attempt,
 * so a burst of requests during an outage produces a single connection try.
 */
let inflight = null;
function ensureReady() {
  if (repo) return Promise.resolve(repo);
  if (inflight) return inflight;
  inflight = init().then(
    (r) => { inflight = null; return r; },
    (e) => { inflight = null; throw e; }
  );
  return inflight;
}

const mode = () => (repo && repo.mode) || 'unknown';
const lastError = () => lastInitError;

module.exports = { init, ensureReady, getRepo, mode, lastError, HttpError, httpError };
