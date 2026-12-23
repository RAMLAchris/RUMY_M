'use strict';
/**
 * Admin gate unit tests — no server needed. Covers BOTH modes of
 * `requireAdmin` (src/middleware/auth.js):
 *   • strict mode (ADMIN_OPEN=false): anonymous → 401, customer → 403,
 *     admin → allowed — the security regression suite.
 *   • open mode (default, temporary): everyone is allowed; anonymous and
 *     non-admin requests receive the synthetic admin identity (seeded
 *     admin id 1) so audit columns stay valid.
 * Config is re-required per mode so the env flag is re-read.
 */
let pass = 0;
let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

function loadGate(adminOpen) {
  process.env.ADMIN_OPEN = adminOpen ? 'true' : 'false';
  for (const m of ['../src/config', '../src/middleware/auth', '../src/errors']) {
    try { delete require.cache[require.resolve(m)]; } catch (_) { /* not loaded yet */ }
  }
  return require('../src/middleware/auth');
}

function run(requireAdmin, user) {
  return new Promise((resolve) => {
    const req = { user };
    let err;
    requireAdmin(req, {}, (e) => { err = e; });
    resolve({ err, allowed: err === undefined, req });
  });
}

(async () => {
  console.log('— strict mode (ADMIN_OPEN=false) —');
  let gate = loadGate(false);
  let r = await run(gate.requireAdmin, undefined);
  check('anonymous → 401', r.err && r.err.status === 401, JSON.stringify(r.err));
  r = await run(gate.requireAdmin, { id: 2, role: 'customer', email: 'customer@mybrand.com' });
  check('customer → 403', r.err && r.err.status === 403, JSON.stringify(r.err));
  r = await run(gate.requireAdmin, { id: 1, role: 'admin', email: 'admin@mybrand.com' });
  check('admin → allowed', r.allowed, JSON.stringify(r.err));

  console.log('— open mode (default, temporary) —');
  gate = loadGate(true);
  r = await run(gate.requireAdmin, undefined);
  check('anonymous → allowed with admin identity',
    r.allowed && r.req.user.role === 'admin' && r.req.user.id === 1, JSON.stringify(r.err));
  const customer = { id: 2, role: 'customer', email: 'customer@mybrand.com' };
  r = await run(gate.requireAdmin, customer);
  check('customer → allowed, upgraded to admin identity',
    r.allowed && r.req.user.id === 1 && r.req.user.role === 'admin', JSON.stringify(r.err));
  const realAdmin = { id: 1, role: 'admin', email: 'admin@mybrand.com', name: 'Admin' };
  r = await run(gate.requireAdmin, realAdmin);
  check('real admin identity preserved', r.allowed && r.req.user === realAdmin, JSON.stringify(r.err));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
