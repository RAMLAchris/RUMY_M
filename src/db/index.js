'use strict';
/**
 * Data-access layer facade.
 *
 *   mode === 'mysql'  → real MySQL (prepared statements, real transactions)
 *   mode === 'demo'   → in-memory repository seeded from src/seedData.js
 *
 * Both drivers implement the SAME repository interface, so every service,
 * controller and route is identical in both modes. Demo mode exists so the
 * full system can be run and reviewed before MySQL credentials are supplied;
 * it is clearly labelled in the API (`/api/health`) and in the admin UI banner.
 *
 * Transactional flows use `repo.tx(async (t) => ...)` where `t` is a
 * repository bound to one MySQL connection (atomic commit/rollback). In demo
 * mode `tx` runs the callback synchronously against the in-memory store,
 * which is already atomic because Node executes it as one task.
 */
const config = require('../config');
const { HttpError, httpError } = require('../errors');

let repo = null;

async function init() {
  if (repo) return repo;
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
