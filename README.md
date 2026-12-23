# My Brand — Full-Stack Fashion E-Commerce

A complete, database-driven fashion e-commerce system: a **customer website** and a
separate **admin panel** that share **one Express backend and one MySQL database**.
Built with the required stack — HTML5, CSS3, vanilla JavaScript, Node.js, Express,
MySQL, SQL, Git — no frontend frameworks.

```
Customer website  →  public/customer/   (HTML/CSS/vanilla JS)
Admin panel       →  public/admin/      (HTML/CSS/vanilla JS)
REST API          →  /api/*             (Express — the only door to the data)
Database         →  PostgreSQL or MySQL (required — no demo mode)
```

## Quick start

```bash
npm install

# Option A — with MySQL (the real thing)
#   1. start a MySQL server, e.g.  docker compose up -d
#   2. copy .env.example → .env and set DB_HOST/DB_USER/DB_PASSWORD/DB_NAME
npm run seed          # applies db/schema.sql + loads categories/products/admin
npm start

# Option B — with PostgreSQL (what the hosted deployment uses)
#   set DATABASE_URL=postgresql://... in .env (schema + seed apply at startup)
npm start
```

> There is **no demo mode**: the server requires a real database and exits
> with a clear error if none is configured or reachable.

| Surface  | URL                        |
| -------- | -------------------------- |
| Storefront | http://localhost:3000/     |
| Admin panel | http://localhost:3000/admin |
| API health  | http://localhost:3000/api/health |

> **Open access:** the customer website has **no sign-in page**. Browsing, the
> bag, wishlist, checkout, orders and the account all work immediately — the
> first action that needs an identity silently creates an *open session*
> (`POST /api/auth/open-session` → guest account + httpOnly cookie).

**Admin panel — temporarily open (no login):** at the owner's request the
panel and the whole `/api/admin/*` API are currently open to everyone while
authentication is being reworked. Re-enable the login at any time by setting
`ADMIN_OPEN=false` in the environment — the panel shows the login screen
again and the API returns 401/403 exactly as before (both modes are covered
by `tests/admin-gate.js`).

**Admin login** (created by the seeder — required once `ADMIN_OPEN=false`):

| Role | Email | Password |
| ---- | ----- | -------- |
| Admin | `admin@mybrand.com` | `Admin123!` |
| Customer (API/tests) | `customer@mybrand.com` | `Customer123!` |

## Tests

```bash
# tests need a real database — PostgreSQL (as used in CI here):
PGHOST=127.0.0.1 PGPORT=5433 PGUSER=postgres PGPASSWORD=testpw PGDATABASE=mybrand npm test
# ...or MySQL with DB_* set in .env:
npm test
```

Boots the server on a scratch port and runs two suites:

- **API suite** (`tests/smoke.js`, 67 checks) — exercises the integration
  scenarios end-to-end: admin creates/updates a product → storefront reflects it,
  stock adjustments, checkout with success/pending/failed payments, order-status
  workflow visible to the customer, open-session purchase with **no sign-in**,
  registration + guest-cart merge, RBAC and order-isolation checks.
- **UI suite** (`tests/ui-smoke.js`, 20 checks) — executes the real storefront
  and admin JavaScript inside jsdom against the live server (including the
  silent open-session flow), failing on any runtime error.

## Hosting (production)

The full system runs live at **https://my-brand-eight-olive.vercel.app**
(storefront) with the admin panel at `/admin` — one backend, one database.

| Piece | Service | Why |
|---|---|---|
| App (Express + static) | **Vercel** serverless function (`@vercel/node` on `server.js`) | zero-config HTTPS, scales per request |
| Database | **Supabase** (managed PostgreSQL 17) | same SQL the code is tested against; schema auto-applied at boot |

**How the database is chosen at runtime** (see `src/config.js`):

1. `DATABASE_URL` set → **PostgreSQL** (the hosted setup; pooler connection),
2. else `DB_*` variables set → **MySQL** (local development via docker-compose),
3. else → **the server refuses to start** (there is no demo mode — every
   read/write must go through a real database).

**Environment variables** (Vercel project → Settings → Environment Variables):

- `DATABASE_URL` — Postgres connection string (hosted: the Supabase
  *session pooler* endpoint for this project's cluster),
- `JWT_SECRET` — signs admin/customer session tokens,
- `PAYMENT_PROVIDER` — `demo` (payments are simulated end-to-end).

**Deploying a change:** the Vercel project is not git-connected; builds run
from a source tarball (`deploy-src.tar.gz`, the git-tracked files) stored in
Google Drive and fetched by the package.json `postinstall` hook during
`vercel build`. To redeploy: rebuild the tarball from a clean checkout, upload
it, point `postinstall` at the new file, and create a new deployment.

**Diagnosis:** `GET /api/health` reports `{mode, pg_enabled, db_error}`;
`?probe=1` adds a phase-timed raw connection probe (DNS/TCP/TLS handshake
bytes against every pooler cluster) for hosted connectivity issues.

## Repository layout

```
├── server.js                 # Express entry point (static mounts + /api)
├── db/
│   ├── schema.sql            # MySQL DDL — 15 tables, FKs, checks, indexes
│   └── schema.pg.sql         # PostgreSQL DDL (same 15 tables; applied at boot)
├── scripts/seed.js           # CLI seeder (schema + seed data, idempotent)
├── src/
│   ├── config.js             # env configuration, mode detection
│   ├── dbPool.js             # mysql2 pool (prepared statements, transactions)
│   ├── pgPool.js             # pg pool (mysql2-compatible surface)
│   ├── db/
│   │   ├── index.js          # driver facade: postgres ↔ mysql (no demo mode)
│   │   ├── pg.js             # PostgreSQL repository (SQL, tx, advisory lock)
│   │   ├── mysql.js          # MySQL repository (SQL, tx, conditional stock)
│   │   └── seedCore.js       # shared seed routine
│   ├── middleware/           # auth (JWT cookies), validation, errors
│   ├── services/             # business logic (auth, catalog, cart, checkout,
│   │                         #   orders, admin, payments) — shared by both UIs
│   ├── controllers/          # request ↔ service glue
│   ├── routes/               # public routes + /api/admin routes (requireAdmin)
│   └── seedData.js           # sample dataset loaded by seedCore
├── public/
│   ├── customer/             # storefront (index.html, styles.css, app.js)
│   ├── admin/                # admin panel (index.html, styles.css, app.js)
│   └── shared/api.js         # fetch wrapper used by both UIs
├── tests/                    # API + UI suites, run-all runner
├── docs/SYSTEM_SPEC.md       # full system specification & development guide
└── docker-compose.yml        # local MySQL 8 for development
```

## How the two interfaces stay in sync

Both UIs call the same REST API, and every read/write goes through the same
service layer to the same MySQL tables. Example — a product created in the admin
panel (`POST /api/admin/products`) is inserted into `products`, `product_images`
and `product_variants` inside one transaction; the storefront's next
`GET /api/products` query reads those same rows. There is no second data store,
no client-side price authority, and no fake dashboard: dashboard numbers, charts
and reports are aggregates computed by SQL.

See **[docs/SYSTEM_SPEC.md](docs/SYSTEM_SPEC.md)** for the complete
functionality specification, database design, API catalogue, the six integration
scenarios step-by-step, security rules, architecture diagram and the
progressive development plan.

## Security highlights

- bcrypt password hashes (never plaintext, never returned by any endpoint)
- JWT in **httpOnly** cookies — tokens are unreachable by JavaScript
- Role-based access control: every `/api/admin/*` route sits behind `requireAdmin`
- Open storefront sessions can only ever mint `role='customer'` guests (random
  password, reserved `@mybrand.local` domain) — never admin rights
- All SQL uses bound parameters (prepared statements) — no string concatenation
- Prices/totals are always computed server-side from the database
- Stock decrements are conditional (`UPDATE … WHERE stock >= ?`) inside a
  transaction — concurrent buyers can never oversell a variant
- Order access is ownership-checked (other customers' orders return 404)
- Centralised validation middleware and a single error-handling formatter
