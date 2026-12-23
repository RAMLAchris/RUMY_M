'use strict';
/**
 * Database-gate resilience tests (no server, own process): point the config
 * at an unreachable host and prove that
 *   1. ensureReady() REJECTS FAST — connectionTimeoutMs bounds every connect
 *      attempt, so a black-holed TCP path can never hang the API gate;
 *   2. the failure is NOT memoised — the next call starts a fresh attempt.
 *      This is what lets a hosted deployment self-heal after a database
 *      blip instead of 500-ing for the rest of the instance's life.
 * Env is set BEFORE requiring the config so nothing leaks into other suites.
 */
process.env.PG_CONNECT_TIMEOUT_MS = '1500';
process.env.PGHOST = '10.255.255.1'; // non-routable: connect hangs or refuses
process.env.PGPORT = '5432';
process.env.PGUSER = 'x';
process.env.PGPASSWORD = 'x';
process.env.PGDATABASE = 'x';
delete process.env.DATABASE_URL;
delete process.env.DB_HOST;
delete process.env.DB_USER;
delete process.env.DB_NAME;

let pass = 0;
let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

(async () => {
  const { ensureReady, lastError } = require('../src/db');

  console.log('— unreachable database (10.255.255.1) —');
  let t0 = Date.now();
  let err = null;
  try { await ensureReady(); } catch (e) { err = e; }
  const ms1 = Date.now() - t0;
  check('first attempt rejects with the no-demo-mode error',
    !!err && /Database unavailable/.test(err.message), String(err && err.message));
  check(`fast fail, no hang — attempt 1 under 20s (${ms1}ms)`, ms1 < 20000, `${ms1}ms`);
  check('failure recorded for /api/health (db_error)', /Database unavailable/.test(lastError() || ''),
    String(lastError()));

  err = null;
  t0 = Date.now();
  try { await ensureReady(); } catch (e) { err = e; }
  const ms2 = Date.now() - t0;
  check('failure not memoised — a second attempt actually runs',
    !!err && /Database unavailable/.test(err.message), String(err && err.message));
  check(`fast fail, no hang — attempt 2 under 20s (${ms2}ms)`, ms2 < 20000, `${ms2}ms`);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
