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

async function init() {
  if (repo) return repo;
  if (config.pgEnabled) {
    try {
      const { PgRepo } = require('./pg');
      const candidate = new PgRepo();
      await candidate.ping();
      await candidate.ensureReady();
      repo = candidate;
      const target = config.pg.url
        ? config.pg.url.replace(/:[^:@/]*@/, ':***@')
        : `${config.pg.host}:${config.pg.port}/${config.pg.database}`;
      console.log(`[db] PostgreSQL mode → ${target}`);
      return repo;
    } catch (err) {
      console.error('[db] PostgreSQL connection failed, falling back to DEMO MODE:', err.message);
    }
  }
  if (config.mysqlEnabled) {
    try {
      const { MysqlRepo } = require('./mysql');
      const candidate = new MysqlRepo();
      await candidate.ping();
      await candidate.ensureSeeded();
      repo = candidate;
      console.log(`[db] MySQL mode → ${config.db.host}:${config.db.port}/${config.db.database}`);
      return repo;
    } catch (err) {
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

module.exports = { init, getRepo, mode, HttpError, httpError };
