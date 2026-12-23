'use strict';
/** API router: /api/health, /api/* (storefront) and /api/admin/* (panel). */
const express = require('express');
const publicRoutes = require('./public');
const adminRoutes = require('./admin');
const { notFound, errorHandler } = require('../middleware/errorHandler');
const { mode, lastError } = require('../db');
const config = require('../config');

const router = express.Router();

router.get('/health', async (req, res) => {
  const data = {
    // 'degraded' while the database is unreachable — health itself is NOT
    // gated behind the database, so this endpoint keeps answering during
    // hosted-DB blips and reports db_error for diagnosis.
    status: lastError() ? 'degraded' : 'ok',
    mode: mode(), // 'postgres' | 'mysql' | 'unknown' (before first connect)
    payment_provider: config.paymentProvider,
    // Hosted diagnostics (no secrets): which DB the config detected and why
    // initialisation fell back, if it did.
    pg_enabled: config.pgEnabled,
    db_error: lastError(),
    // TEMPORARY: admin panel open (no login) until ADMIN_OPEN=false is set —
    // the admin UI reads this flag to decide between open mode and login.
    admin_open: config.adminOpen,
    time: new Date().toISOString(),
  };
  // /api/health?probe=1 → phase-timed connection probe (dns/tcp/tls) for
  // debugging hosted connectivity. Host/port only — never credentials.
  if (req.query.probe) data.db_probe = await connectionProbe();
  res.json({ success: true, data });
});

/** Time each connection phase against config.pg.url. Best-effort, never throws. */
async function connectionProbe() {
  const out = {};
  let url;
  try {
    url = new URL(config.pg.url);
    out.host = url.hostname;
    out.port = Number(url.port) || 5432;
  } catch (e) {
    return { error: `url: ${e.message}` };
  }
  const dns = require('dns').promises;
  const net = require('net');
  const tls = require('tls');
  let addrs;
  let t = Date.now();
  try {
    addrs = await dns.lookup(url.hostname, { all: true });
    out.dns_ms = Date.now() - t;
    out.addresses = addrs.map((a) => `${a.family}:${a.address}`);
    if (!addrs.length) return out;
  } catch (e) {
    out.dns_err = e.message;
    return out;
  }
  const ip = addrs[0].address;

  const connect = () => new Promise((resolve, reject) => {
    const s = net.connect({ host: ip, port: out.port });
    const to = setTimeout(() => { s.destroy(); reject(new Error('tcp timeout')); }, 5000);
    s.once('connect', () => { clearTimeout(to); resolve(s); });
    s.once('error', (e) => { clearTimeout(to); reject(e); });
  });
  const capture = (sock, ms) => new Promise((resolve) => {
    let buf = Buffer.alloc(0);
    const to = setTimeout(() => finish('timeout'), ms);
    const finish = (note) => {
      clearTimeout(to);
      try { sock.destroy(); } catch (_) { /* ignore */ }
      resolve({ note, hex: buf.slice(0, 48).toString('hex'), ascii: JSON.stringify(buf.slice(0, 48).toString('latin1')) });
    };
    sock.on('data', (d) => { buf = Buffer.concat([buf, d]); if (buf.length) finish('got-data'); });
    sock.once('error', (e) => finish('err:' + e.message));
    sock.once('close', () => finish('closed'));
  });

  // Attempt A: PostgreSQL SSLRequest — what does the server reply?
  try {
    const s = await connect();
    s.write(Buffer.from([0, 0, 0, 8, 4, 210, 38, 47]));
    out.ssl_request = await capture(s, 3000);
  } catch (e) {
    out.ssl_request = { note: 'connect err: ' + e.message };
  }

  // Attempt B: TLS ClientHello with raw byte capture (identifies responder).
  try {
    const s = await connect();
    const raw = [];
    s.on('data', (d) => raw.push(d));
    await new Promise((resolve) => {
      const ts = tls.connect({ socket: s, servername: url.hostname, rejectUnauthorized: false });
      const to = setTimeout(() => resolve(), 4000);
      ts.once('secureConnect', () => { clearTimeout(to); out.tls_ok = true; ts.end(); resolve(); });
      ts.once('error', (e) => { clearTimeout(to); out.tls_err = String(e.message).slice(0, 140); resolve(); });
    });
    const rb = Buffer.concat(raw);
    out.tls_hello_resp = { bytes: rb.length, hex: rb.slice(0, 48).toString('hex'), ascii: JSON.stringify(rb.slice(0, 48).toString('latin1')) };
    try { s.destroy(); } catch (_) { /* ignore */ }
  } catch (e) {
    out.tls_hello_resp = { note: 'connect err: ' + e.message };
  }

  // Attempt C: plaintext StartupMessage (user=postgres) — is TLS even required?
  try {
    const s = await connect();
    const user = Buffer.from('user\0postgres\0\0', 'latin1');
    const body = Buffer.concat([Buffer.from([0, 3, 0, 0]), user]); // protocol 3.0 + params
    const len = Buffer.alloc(4);
    len.writeInt32BE(4 + body.length, 0);
    s.write(Buffer.concat([len, body]));
    out.plain_startup = await capture(s, 3000);
  } catch (e) {
    out.plain_startup = { note: 'connect err: ' + e.message };
  }

  // Attempt D: full StartupMessage with the REAL username (tenant routing) —
  // where does a legitimate client stall? (password never included)
  try {
    const u = new URL(config.pg.url);
    const params = Buffer.from(
      `user\0${decodeURIComponent(u.username)}\0database\0${decodeURIComponent(u.pathname.slice(1) || 'postgres')}\0\0`,
      'latin1'
    );
    const body = Buffer.concat([Buffer.from([0, 3, 0, 0]), params]);
    const len = Buffer.alloc(4);
    len.writeInt32BE(4 + body.length, 0);
    const s = await connect();
    s.write(Buffer.concat([len, body]));
    out.real_startup = await capture(s, 5000);
  } catch (e) {
    out.real_startup = { note: 'connect err: ' + e.message };
  }

  // Attempt E: the pooler host has a cluster INDEX that can't be guessed from
  // the region — try every us-east-1 cluster with the real username and find
  // which one recognizes this project's tenant.
  out.clusters = {};
  const username = decodeURIComponent(new URL(config.pg.url).username);
  for (const idx of [0, 1, 2]) {
    const ch = `aws-${idx}-us-east-1.pooler.supabase.com`;
    try {
      const addr = await dns.lookup(ch, { all: true });
      if (!addr.length) { out.clusters[ch] = 'no-dns'; continue; }
      const ip4 = addr.find((a) => a.family === 4 || a.family === '4');
      if (!ip4) { out.clusters[ch] = 'no-ipv4'; continue; }
      const s = await new Promise((resolve, reject) => {
        const sk = net.connect({ host: ip4.address, port: 5432 });
        const to = setTimeout(() => { sk.destroy(); reject(new Error('tcp timeout')); }, 4000);
        sk.once('connect', () => { clearTimeout(to); resolve(sk); });
        sk.once('error', (e) => { clearTimeout(to); reject(e); });
      });
      const params = Buffer.from(`user\0${username}\0database\0postgres\0\0`, 'latin1');
      const body = Buffer.concat([Buffer.from([0, 3, 0, 0]), params]);
      const len = Buffer.alloc(4);
      len.writeInt32BE(4 + body.length, 0);
      s.write(Buffer.concat([len, body]));
      out.clusters[ch] = await capture(s, 4000);
    } catch (e) {
      out.clusters[ch] = { note: 'err: ' + e.message };
    }
  }

  return out;
}

router.use('/', publicRoutes);
router.use('/admin', adminRoutes);

router.use(notFound);
router.use(errorHandler);

module.exports = router;
