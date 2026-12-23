'use strict';
/**
 * Data-access layer facade.
 *
 *   mode === 'postgres' → real PostgreSQL (hosted deployment: Supabase)
 *   mode === 'mysql'    → real MySQL (local development, docker-compose)
 *   mode === 'demo'     → in-memory repository seeded from src/seedData.js
 *
 * All drivers implement the SAME repository interface, so every service,
 * controller and route is identical in every mode. Demo mode exists so the
 * full system can be run and reviewed before database credentials are
 * supplied; it is clearly labelled in the API (`/api/health`) and in the UI.
 *
 * Transactional flows use `repo.tx(async (t) => ...)` where `t` is a
 * repository bound to one connection (atomic commit/rollback). In demo
 * mode `tx` runs the callback synchronously against the in-memory store,
 * which is already atomic because Node executes it as one task.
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
    console.error('[db] PostgreSQL failed after retries, falling back to DEMO MODE.');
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
      console.error('[db] MySQL connection failed, falling back to DEMO MODE:', err.message);
    }
  }
  const { MemoryRepo } = require('./memory');
  repo = new MemoryRepo();
  await repo.init();
  console.log('[db] DEMO MODE — in-memory data (no MySQL configured).');
  return repo;
}

function getRepo() {
  if (!repo) throw new Error('Database not initialised — call init() first.');
  return repo;
}

const mode = () => (repo && repo.mode) || 'unknown';
const lastError = () => lastInitError;

module.exports = { init, getRepo, mode, lastError, HttpError, httpError };
