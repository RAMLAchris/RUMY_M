'use strict';
/**
 * Test runner: boots the app on a scratch port, waits for /api/health, runs
 * the API suite and the jsdom UI suite against it, then shuts everything down.
 *   npm test
 */
const { spawn } = require('child_process');
const path = require('path');

const PORT = process.env.TEST_PORT || 3100;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = path.join(__dirname, '..');

async function waitForHealth(timeoutMs = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return true;
    } catch (_) { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

function run(suite) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(__dirname, suite)], {
      cwd: ROOT, env: { ...process.env, BASE }, stdio: 'inherit',
    });
    p.on('exit', (code) => resolve(code || 0));
  });
}

(async () => {
  console.log(`Booting server on ${BASE} …`);
  const server = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let bootLog = '';
  server.stdout.on('data', (d) => { bootLog += d; });
  server.stderr.on('data', (d) => { bootLog += d; });

  const up = await waitForHealth();
  if (!up) {
    console.error('Server failed to start:\n' + bootLog);
    server.kill();
    process.exit(1);
  }
  console.log(`Server up (${/PostgreSQL/.test(bootLog) ? 'postgres' : /MYSQL/.test(bootLog) ? 'MySQL' : 'db'} mode)\n`);

  let failed = 0;
  try {
    console.log('===== API suite =====');
    failed += await run('smoke.js');
    console.log('\n===== UI suite (jsdom) =====');
    failed += await run('ui-smoke.js');
    console.log('\n===== Admin gate (strict vs open) =====');
    failed += await run('admin-gate.js');
    console.log('\n===== DB gate resilience (unreachable host) =====');
    failed += await run('db-resilience.js');
  } finally {
    server.kill('SIGTERM');
  }
  console.log(failed ? `\nRESULT: FAIL (${failed})` : '\nRESULT: ALL SUITES PASSED');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
