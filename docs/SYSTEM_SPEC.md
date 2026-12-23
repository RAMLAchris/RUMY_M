# My Brand — System Functionality Specification & Development Guide

This document explains the **entire** e-commerce system: how the customer
website works, how the admin panel works, and — most importantly — exactly how
the two communicate through the backend and the MySQL database. Everything
described here is **implemented in this repository**; where a capability is a
clearly-labelled demonstration (demo payments), it says so.

---

## 1. Technology Stack

| Layer | Technology | Why |
| --- | --- | --- |
| Website structure | **HTML5** | Semantic markup, no framework lock-in |
| Styling | **CSS3** | Grid/Flexbox responsive layouts, custom properties |
| Frontend logic | **Vanilla JavaScript** | Hash router, fetch API, DOM rendering — no React |
| Backend runtime | **Node.js** | Single language across the stack, event-driven I/O |
| API framework | **Express.js** | Routes → middleware → controllers → services |
| Database | **MySQL 8** (tested down to 5.7) | Relational integrity, transactions, constraints |
| Queries | **SQL** (prepared statements) | Bound parameters prevent injection |
| Passwords | **bcryptjs** | Adaptive hashing with salt |
| Sessions | **JWT in httpOnly cookies** | Tokens unreadable by JavaScript |
| Uploads | **multer** | Multipart image upload to `public/uploads` |
| Payments | **Pluggable provider** | Built-in demo simulator + Stripe adapter |
| Version control | **Git / GitHub** | History, branches, review |

**Deliberately excluded:** React, Vue, or any frontend framework; any ORM
(raw SQL keeps the data layer visible and teachable); any second data store for
the admin panel.

---

## 2. Customer Website Functionality

All storefront data is fetched at runtime from `/api/*`. There is **no static
product list** in the frontend — delete every product in the admin panel and the
homepage shows empty states.

### 2.1 Homepage (`public/customer/index.html` → `#/`)

- Brand header: promo bar, logo, category navigation, search drawer, account
  link, bag icon with a **live item counter** (fetched from `GET /api/cart`).
- Editorial hero with campaign copy and links into filtered catalogue views.
- **Category rail** — `GET /api/categories` (MySQL `categories` table).
- **New arrivals** — `GET /api/products?sort=newest&new=1&limit=4`
  (`products.is_new = 1`).
- **Featured** — `GET /api/products?featured=1&limit=4` (`products.is_featured`).
- Value-prop footer bar, newsletter form (UI-only demo), footer links.

### 2.2 Product catalogue (`#/shop`)

- `GET /api/products` with query parameters; the server runs one SQL query with
  a dynamic `WHERE` clause and returns `{ rows, total, page, limit }`.
- Supported simultaneously (multi-filter): `q` (name/description LIKE),
  `category` (slug), `minPrice`/`maxPrice` (on the **effective** price
  `COALESCE(discount_price, price)`), `size`, `colour` (existence checks on
  `product_variants`), `inStock`, `new`, `featured`, `sort`
  (`newest | price_asc | price_desc | name`), `page`, `limit`.
- Filter sidebar, removable active-filter chips, sort dropdown, pager — all
  reflected in the URL hash so views are shareable.

### 2.3 Search

- Header search drawer submits to `#/shop?q=…` → same `GET /api/products`
  pipeline (SQL `LIKE` over name + description).

### 2.4 Product details (`#/product/:slug`)

`GET /api/products/:slug` returns the product **plus**:

- `images[]` — every row of `product_images`, primary first (gallery + thumbs).
- `variants[]` — every row of `product_variants` (size, colour, stock,
  low-stock threshold) — **per-variant availability**, not a single boolean.
- `colours[]`, `sizes[]` — derived from variants; unavailable sizes are
  disabled in the UI.
- Live stock line: *In stock — N available* / *Only N left* / *Out of stock*.
- Quantity selector capped at `min(10, stock)`.
- **Add to bag** → `POST /api/cart/items` with `{ variantId, qty }` — the
  server re-validates product status and stock before writing.
- **Wishlist** toggle → `POST/DELETE /api/wishlist/items` (needs an identity —
  obtained silently via the **open session**, see §2.7; there is no sign-in
  page).
- **Related products** — same category, excluding the current product.

### 2.5 Shopping bag (`#/bag`)

- Works for **guests** (httpOnly `mybrand_guest` cookie identifies the cart)
  and for **accounts** (cart row bound to `user_id`).
- `GET /api/cart` returns items joined with product+variant data, server-side
  unit prices, line totals, and an `issues[]` list (product deactivated, stock
  shrank below the chosen quantity).
- Update quantity `PATCH /api/cart/items/:variantId`, remove
  `DELETE /api/cart/items/:variantId` — both re-validate stock and return the
  fully recomputed cart.
- Subtotal and free-shipping threshold are computed by the server.
- **Persistence:** the cart is a database row (`carts` + `cart_items`), not
  localStorage — it survives sessions, devices, and clears only when the cart is
  merged, ordered, or the item is removed.
- **Account synchronisation:** whenever an identity is established — open
  session, login, or registration — the guest cart is merged into the account
  cart inside `authService.mergeGuestIntoUser()`.

### 2.6 Wishlist (`#/wishlist`)

- `GET /api/wishlist` — created lazily with your session (`wishlists` row).
- Add/remove from cards, PDP, and bag ("move to wishlist").
- Items are **product cards** read from `products` — if a product is deleted the
  FK cascade removes the wishlist line.

### 2.7 Open sessions & customer accounts (`#/account`)

> **The storefront has no sign-in page.** Nothing on the customer website ever
> asks for an email or password. Identity — needed only for wishlist,
> checkout, orders and the account page — is provisioned automatically.

- **Open session** `POST /api/auth/open-session` — called by the frontend the
  first time a visitor performs an identity-requiring action (concurrent calls
  are coalesced client-side). The server:
  1. creates a lightweight guest account (`Guest XXXX`,
     `open-<random>@mybrand.local`, a random bcrypt-hashed password that is
     never used, `role='customer'`),
  2. creates the wishlist row and merges the anonymous bag
     (`mergeGuestIntoUser`),
  3. signs a JWT into the httpOnly cookie and returns the user.
  The visitor sees one small toast — no forms, no page. The account page
  explains it: *"This is an open session — no sign-in was needed."*
- **Register / login / logout** — `POST /api/auth/register`,
  `POST /api/auth/login`, `POST /api/auth/logout` remain fully implemented
  (used by API clients, the test suites, and any future "claim this account"
  flow), but **no UI on the storefront links to them**. The admin panel's login
  uses `POST /api/auth/login` and is unchanged.
- **Profile** `PUT /api/account/profile` — name/phone always; password change
  (hidden for open-session users) requires the current password verified with
  bcrypt.
- **Addresses** — full CRUD under `/api/addresses`, ownership enforced in the
  repository (`WHERE id = ? AND user_id = ?`), one default per customer.
- **Orders** `GET /api/orders/my` + `GET /api/orders/my/:id` with per-order
  item snapshots, payment status and a 4-step tracking timeline.

### 2.8 Checkout & orders (`#/checkout`, `#/orders`)

1. `GET /api/checkout/summary` → cart, saved addresses, shipping options and
   server-computed totals.
2. Customer picks address + shipping method (+ a clearly-labelled **demo
   payment simulation** outcome when the demo provider is active).
3. `POST /api/checkout` → the backend, inside **one transaction**:
   - loads the cart **from the database** (client prices are ignored),
   - validates every line (product active, stock sufficient),
   - computes subtotal from `products` prices and adds shipping,
   - inserts `orders` (status `pending`, payment `pending`) and snapshot
     `order_items` (name, sku, size, colour, **unit_price at purchase**),
   - decrements each `product_variants.stock` with a conditional update,
   - records `inventory_movements` (`reason = 'sale'`),
   - inserts a pending `payments` row,
   - **clears the bag** (atomic with order creation → double-submit cannot
     create a second order).
4. Outside the transaction the payment provider is called:
   - **paid** → `payments.status = 'paid'`, `orders.payment_status = 'paid'`,
   - **pending** → both stay `pending` (admin can act later),
   - **failed** → compensating transaction: stock restored, order `cancelled`,
     payment `failed`, and the customer's bag is rebuilt from the order lines.
5. Confirmation page shows the order number and payment status; the order is
   immediately visible in `#/orders` and in the admin panel.

> **Demo data vs real operations.** Payments use the built-in *demo provider*
> (labelled in the UI) unless `PAYMENT_PROVIDER=stripe` + `STRIPE_SECRET_KEY`
> are configured. The seeder inserts 6 historical demo orders so charts and
> reports have data — they are ordinary rows in the database, read and written
> through the same APIs as live orders. There is no in-memory demo mode: the
> application always runs against a real database (MySQL or PostgreSQL).

---

## 3. Admin Panel Functionality

Served at `/admin`, a separate HTML/CSS/JS application talking to the **same**
API. Every request is authorised by the JWT's `role = 'admin'`.

### 3.1 Admin authentication

- Dedicated login screen; `POST /api/auth/login` then the client checks
  `user.role === 'admin'` (the server independently enforces it on every
  `/api/admin/*` request — the client check is UX only).
- **Role-based access control** — `src/middleware/auth.js → requireAdmin`:
  - no token → `401 Admin login required`,
  - customer token → `403 Administrator access only`.
  - **TEMPORARY open mode** (owner's request): while `ADMIN_OPEN` is not
    `false` (the current default) the gate passes every request and attaches
    the seeded admin identity (id 1) so audit columns stay valid. Set
    `ADMIN_OPEN=false` to restore 401/403 — both modes are asserted by
    `tests/admin-gate.js`.
- Admin pages themselves are static; the sensitive part is the API — with
  `ADMIN_OPEN=false`, a customer who guesses admin URLs still gets 403 from
  Express.

### 3.2 Dashboard (`#/dashboard`)

`GET /api/admin/dashboard` — one endpoint, several SQL aggregates:

- total products, total customers, total orders,
- **revenue** = `SUM(total) WHERE payment_status = 'paid'`,
- pending orders, low-stock variant count,
- last 8 orders (with customer join + item counts),
- 6-month sales series (for the bar chart), best sellers, low-stock list.

Every KPI card, chart bar and table row is computed from MySQL at request time.

### 3.3 Product management (`#/products`, `#/products/new`, `#/products/:id/edit`)

| Action | Endpoint | Notes |
| --- | --- | --- |
| List (incl. archived) | `GET /api/admin/products` | search + pager |
| Create | `POST /api/admin/products` | name, price, sale price, category/collection, description, flags, images[], variants[] |
| Edit | `PUT /api/admin/products/:id` | partial payload; images/variants replaced atomically |
| Archive / restore | `PATCH /api/admin/products/:id/status` | `is_active` — hides/shows on storefront without deleting history |
| Delete | `DELETE /api/admin/products/:id` | cascades images/variants; past order lines keep their snapshot |
| Add image | `POST /api/admin/products/:id/images` | multipart upload **or** external URL |
| Remove image | `DELETE /api/admin/images/:id` | first image = storefront card image |
| Variant add/update/delete | `/api/admin/products/:id/variants`, `/api/admin/variants/:id` | size/colour/stock/low-stock threshold |

Validation: name required, price > 0, sale price < price, ≥ 1 variant, stock
integer ≥ 0, unique slug/sku — enforced server-side with field-level errors.

### 3.4 Category & collection management (`#/categories`, `#/collections`)

- CRUD via `/api/admin/categories` and `/api/admin/collections`.
- Slug auto-generated from the name; uniqueness enforced by the DB.
- **Safe deletion:** `products.category_id` has `ON DELETE SET NULL` — deleting
  a category never deletes products; they simply become uncategorised (the UI
  says so before you confirm).

### 3.5 Inventory management (`#/inventory`)

- Variant-level stock table (SKU, product, size, colour, stock, low flag) with
  search and "low stock only" filter → `GET /api/admin/inventory`.
- Adjust by **absolute stock** or **delta** with a reason
  (`adjustment | restock | return`) → `PATCH /api/admin/inventory/:id` writes
  the new quantity **and** an `inventory_movements` audit row.
- **Stock movements** view (`GET /api/admin/inventory/movements`) — append-only
  trail of every quantity change: when, what, how much, why, which order.
- Low-stock alerts: `stock <= low_stock_threshold` (dashboard pill + inventory
  filter + dashboard list).
- **Overselling prevention** is in the checkout path, not the UI: stock is
  decremented with `UPDATE product_variants SET stock = stock - ?
  WHERE id = ? AND stock >= ?` inside the order transaction; if another request
  took the last unit first, `affectedRows = 0` → HTTP 409 → whole transaction
  rolls back.

### 3.6 Order management (`#/orders`, `#/orders/:id`)

- List with status segments + search → `GET /api/admin/orders`.
- Detail: customer block, address, payment record, item **snapshots**, totals,
  status timeline.
- Status updates → `PATCH /api/admin/orders/:id/status`. The server validates
  the transition:

  ```
  pending → processing | cancelled
  processing → shipped | cancelled
  shipped → delivered | refunded
  delivered → refunded
  cancelled, refunded → (terminal)
  ```

  - `cancelled` / `refunded` trigger a **restock** (reverse
    `inventory_movements`, `reason = cancel|return`) and, if the payment was
    captured, a refund record (`payments.status = 'refunded'`).
  - The customer sees the new status instantly on `#/orders` and the order
    timeline (Scenario E).

### 3.7 Customer management (`#/customers`)

- `GET /api/admin/customers` (search, pager) — email/phone exposed, password
  hashes never selected into list queries.
- Detail: contact info, lifetime spend, address book, full order history.
- Enable/disable account (`PATCH …/status`) — a disabled account receives 403
  at login while existing sessions stop passing `requireAuth` checks via status
  validation on sensitive flows.

### 3.8 Reports (`#/reports`)

`GET /api/admin/reports` — all aggregated live from MySQL:

- revenue (paid), order count, pending count,
- stock value (`Σ effective price × stock`), units, variant count, low-stock
  count,
- 12-month sales series, top 10 best-sellers (`SUM(qty)`/`SUM(line_total)` over
  paid orders), inventory table with per-SKU value.

---

## 4. How the Customer Website Connects to the Admin Panel

**There is no direct connection between the two frontends.** They never talk to
each other — both talk to the same Express API, and Express talks to one MySQL
database. That is the whole trick:

```
Admin panel  ──fetch('/api/admin/…')──┐
                                      ├──►  Express API  ──►  MySQL  ◄──  Express API  ◄──fetch('/api/…')──  Storefront
(requireAdmin + services)              │        (one schema, one source of truth)
```

A product created by an admin is a row in `products`; the storefront's next
SELECT reads that row. No sync job, no duplicated catalogue, no localStorage
"products".

### Scenario A — Admin adds a product (steps from the spec)

1. Admin logs into the admin panel (JWT cookie, `role='admin'`).
2. Opens **Products → Add product** (`#/products/new`).
3. Fills name, price, sale price, category, description, flags.
4. Uploads an image (multer → `public/uploads/…`, URL returned) or pastes an
   image URL — both end up as `product_images` rows.
5. Adds variants (size/colour/stock) in the variant editor.
6. Clicks **Create product**.
7. Frontend JavaScript:

   ```js
   // public/admin/app.js
   const d = await API.post('/api/admin/products', {
     name, slug, price, discount_price, category_id, collection_id,
     description, is_new, is_featured, is_active,
     images: [{ url: '/uploads/1712…-coat.jpg' }],
     variants: [{ size: 'M', colour: 'Camel', stock: 10 },
                { size: 'L', colour: 'Camel', stock: 6 }],
   });
   ```

8. **Express** receives it at `POST /api/admin/products` → `requireAdmin`
   verifies the JWT role → `validate()` schema → `catalogService.createProduct`
   normalises and validates (slug unique, price > 0, sale price < price, stock
   ≥ 0).
9. **Backend inserts into MySQL** (repository `createProduct`):

   ```sql
   INSERT INTO products (category_id, collection_id, name, slug, description,
                         price, discount_price, is_new, is_featured, is_active, …)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, …);

   INSERT INTO product_images (product_id, url, alt_text, sort_order, is_primary)
   VALUES (?, ?, ?, 0, 1);

   INSERT INTO product_variants (product_id, sku, size, colour, stock, low_stock_threshold)
   VALUES (?, ?, 'M', 'Camel', 10, 5), (?, ?, 'L', 'Camel', 6, 5);
   ```

10. Success response `{ success: true, data: { product: { id, slug, … } } }`.
11. The admin panel shows the new product (table refresh + toast).
12. The customer website retrieves the catalogue — `GET /api/products` runs
    `SELECT … FROM products WHERE p.is_active = 1 …`.
13. The new product appears on the storefront (and in search, category pages,
    and the homepage if flagged new/featured).

*Implemented and verified by `tests/smoke.js` ("Scenario A" block).*

### Scenario B — Admin updates product information

1. `PUT /api/admin/products/:id` with the changed fields (name/price/…).
2. Service validates (e.g. new sale price must be < price) → SQL
   `UPDATE products SET price = ?, discount_price = ? … WHERE id = ?`.
3. Storefront: every catalogue/detail read computes
   `COALESCE(discount_price, price)` — the next `GET /api/products/:slug`
   returns the new price; the card shows it immediately. **Nothing is cached
   client-side**, so no invalidation step is needed.

*Verified: "admin updates price → storefront shows new price".*

### Scenario C — Admin updates inventory

1. Admin sets stock in the inventory table → `PATCH /api/admin/inventory/:id`.
2. Server reads current stock, computes the delta, runs
   `UPDATE product_variants SET stock = stock + ? WHERE id = ?` (rejects
   negative results) and inserts an `inventory_movements` row (audit).
3. Storefront reflects availability everywhere variants are read:
   product detail stock line, enabled/disabled size buttons, `inStock` filter,
   quick-add availability, and — decisively — **checkout**, which re-reads
   stock inside the order transaction.
4. If stock hit 0, adding/checkout returns `409` with a friendly message.

*Verified: "admin adjusts stock → storefront availability updated",
"overselling blocked (stock=2, qty=5)".*

### Scenario D — Customer places an order

Covered in §2.8. Sequence (single transaction, then payment):

```
POST /api/checkout
 ├─ BEGIN
 │   ├─ SELECT cart items JOIN variants JOIN products      (server-side truth)
 │   ├─ validate: active? stock >= qty? address belongs to user?
 │   ├─ compute subtotal (DB prices) + shipping
 │   ├─ INSERT orders (pending / payment pending)
 │   ├─ INSERT order_items (snapshot incl. unit_price)
 │   ├─ UPDATE product_variants SET stock = stock - qty WHERE stock >= qty
 │   ├─ INSERT inventory_movements (reason 'sale')
 │   ├─ INSERT payments (pending)
 │   ├─ DELETE cart_items                                   (duplicate guard)
 │   └─ COMMIT
 ├─ payment provider charge()          ← external, outside the DB
 └─ on paid:  UPDATE payments/ORDER payment_status='paid'
     on failed: BEGIN … restock, order='cancelled', payment='failed',
                rebuild cart … COMMIT
```

The order is instantly visible in the admin panel (`GET /api/admin/orders`)
because both UIs read the same `orders` table.

*Verified: order placed + paid, stock decremented, empty-bag re-checkout
rejected, failed payment → restock + cancelled + bag restored.*

### Scenario E — Admin updates order status

1. Admin opens the order → clicks **Mark processing** →
   `PATCH /api/admin/orders/:id/status { status: 'processing' }`.
2. Server checks the transition map (illegal jumps → 409), updates
   `orders.status` (+ `updated_at`), and for cancel/refund additionally
   restocks variants and marks the payment refunded.
3. Customer refreshes **My Orders** (or opens the order) →
   `GET /api/orders/my/:id` returns the new status → timeline chip updates.
   Same data, same API, zero sync code.

*Verified: pending→processing→shipped→delivered, illegal transition rejected,
customer sees each status, refund restocks inventory.*

### Scenario F — Customer identity (open session — the default path)

The storefront never shows a sign-in page, so identity is created on demand:

1. Anonymous visitor browses and fills the bag (works with only the
   `mybrand_guest` cookie — no account exists yet).
2. Visitor opens the wishlist / checkout / orders / account → frontend calls
   `POST /api/auth/open-session` exactly once (concurrent triggers share one
   in-flight promise).
3. Server provisions a guest user (`open-<random>@mybrand.local`, random
   bcrypt password, `role='customer'`), creates the wishlist, **merges the
   guest bag** into the new account cart, and returns the JWT as an httpOnly
   cookie.
4. Everything now keys off `users.id`:
   - `carts.user_id → users.id`
   - `wishlists.user_id → users.id`
   - `addresses.user_id → users.id`
   - `orders.user_id → users.id`
5. Checkout, address book and order history work exactly as they would for a
   registered customer.

**Registration/login still exist** (`POST /api/auth/register`,
`POST /api/auth/login`) for API clients and tests — the same flow as before:
validate → bcrypt hash → insert `users` → create wishlist → merge guest cart →
JWT. The storefront simply doesn't link to them any more, and the admin panel
keeps its dedicated login.

*Verified: open session → address → wishlist → bag → successful checkout with
no credentials; register/login/me; guest bag persists and merges.*

---

## 5. Backend Architecture

### 5.1 Folder structure (as implemented)

```
src/
├── config.js               # env parsing, mode detection (mysql vs postgresql)
├── dbPool.js               # mysql2 pool: prepared statements, dateStrings
├── errors.js               # HttpError helper
├── db/
│   ├── index.js            # driver facade — init(), getRepo(), mode()
│   ├── mysql.js            # MySQL repository (all SQL lives here)
│   ├── pg.js                # PostgreSQL repository (identical interface)
│   └── seedCore.js         # canonical seed routine
├── middleware/
│   ├── auth.js             # JWT sign/verify, attachIdentity, requireAuth, requireAdmin
│   ├── validate.js         # declarative body validation → 400 + field errors
│   └── errorHandler.js     # notFound, central error formatter, asyncHandler
├── services/               # business rules (framework-free, UI-free)
│   ├── authService.js      # register/login/profile + guest-cart merge
│   ├── catalogService.js   # products/categories/collections + payload rules
│   ├── cartService.js      # bag maths, stock re-validation, limits
│   ├── checkoutService.js  # order creation tx + payment + compensation
│   ├── orderService.js     # status workflow, ownership checks, restock
│   ├── adminService.js     # dashboard, customers, inventory, reports
│   └── paymentProvider.js  # demo simulator / Stripe adapter
├── controllers/            # parse request → call service → shape response
├── routes/
│   ├── public.js           # /api/auth, /api/products, /api/cart, /api/checkout, …
│   ├── admin.js            # /api/admin/* (router.use(requireAdmin))
│   └── index.js            # mount + /api/health + error handlers
server.js                   # express app: static mounts, cookies, boot
```

### 5.2 Responsibilities

| Part | Does | Does not |
| --- | --- | --- |
| **Routes** | URL → controller mapping, validation middleware, auth middleware | contain business rules |
| **Controllers** | read `req.params/query/body`, call one service, `res.json` | write SQL, hold state |
| **Services** | business rules, transactions, multi-step workflows | know about Express/HTML |
| **Repository (db)** | all SQL, mappings, driver switching | know HTTP or UI concepts |
| **Middleware** | identity, authz, validation, error formatting | business logic |
| **Frontend** | render, route, call API, show toasts | compute prices/stock/totals |

### 5.3 How a request travels (example: admin creates a product)

```
Browser (admin/app.js)
  → fetch POST /api/admin/products   (cookie: mybrand_token)
  → express.json()
  → cookieParser → attachIdentity        (req.user = { id, role:'admin' } or undefined)
  → routes/index.js → routes/admin.js
      → requireAdmin                    (401/403 short-circuit for non-admins)
      → validate(schema)                (400 + field errors)
      → adminController.createProduct
          → catalogService.createProduct (normalise, slug, price rules)
              → getRepo().createProduct  (src/db/mysql.js — prepared SQL)
                  → MySQL: INSERT products / product_images / product_variants
  ← { success: true, data: { product } }   ← the same JSON shape for every route
  ← admin UI re-renders the table
```

The storefront later issues `GET /api/products` → same repository → `SELECT`
over the same rows → renders the card. **That is the entire "sync".**

---

## 6. Database Design

One schema (`db/schema.sql`, 15 tables) serves both interfaces.

### 6.1 Entity relationships

```
users 1──* addresses          users 1──* orders 1──* order_items *──1 products
users 1──1 wishlists 1──* wishlist_items *──1 products
users 1──* carts 1──* cart_items *──1 product_variants *──1 products
categories 1──* products *──1 collections
products 1──* product_images
products 1──* product_variants
orders 1──1 payments            product_variants 1──* inventory_movements *──0..1 orders
users (actor) ──* inventory_movements
```

### 6.2 Tables, keys and constraints (summary)

| Table | PK | Important columns | Foreign keys / constraints |
| --- | --- | --- | --- |
| `users` | `id` | `email` UNIQUE, `password_hash`, `role ENUM(customer,admin)`, `status` | — |
| `addresses` | `id` | label, street, city…, `is_default` | `user_id → users ON DELETE CASCADE` |
| `categories` | `id` | `slug` UNIQUE, sort_order | — |
| `collections` | `id` | `slug` UNIQUE | — |
| `products` | `id` | `slug` UNIQUE, `price`, `discount_price`, `is_new/is_featured/is_active` | `category_id → categories SET NULL`, `collection_id → collections SET NULL`, `CHECK (price >= 0)`, `CHECK (discount_price < price)` |
| `product_images` | `id` | `url`, `sort_order`, `is_primary` | `product_id → products CASCADE` |
| `product_variants` | `id` | `sku` UNIQUE, `size`, `colour`, `stock`, `low_stock_threshold` | `UNIQUE (product_id, size, colour)`, `CHECK (stock >= 0)` |
| `carts` | `id` | `user_id` UNIQUE, `guest_key` UNIQUE | `user_id → users CASCADE` |
| `cart_items` | `id` | `qty` | `UNIQUE (cart_id, variant_id)`, `CHECK (qty > 0)` |
| `wishlists` | `id` | `user_id` UNIQUE | `user_id → users CASCADE` |
| `wishlist_items` | `id` | — | `UNIQUE (wishlist_id, product_id)` |
| `orders` | `id` | `order_number` UNIQUE, subtotal/shipping/total, `status`, `payment_status` | `user_id → users RESTRICT`, `address_id → addresses SET NULL` |
| `order_items` | `id` | **snapshot**: `product_name, sku, size, colour, unit_price`, `qty`, `line_total` | `order_id → orders CASCADE`, variant/product `SET NULL` |
| `payments` | `id` | `provider`, `provider_ref`, `amount`, `status` | `order_id → orders CASCADE` |
| `inventory_movements` | `id` | `change_qty`, `reason ENUM(sale,restock,adjustment,return,cancel)`, `actor_id` | `variant_id → products CASCADE`, append-only audit |

### 6.3 Design decisions explained

- **Variant-level stock.** Stock lives on `product_variants`, not `products`,
  because a size/colour combination is the sellable unit; overselling "size M"
  while "size L" remains is a real-world requirement.
- **Price snapshot in `order_items`.** `unit_price`, `product_name`, `size` and
  `colour` are copied at purchase time so later edits/deletions never rewrite
  history (a customer's receipt must not change when the admin renames a coat).
- **`discount_price` NULL = not on sale**; effective price is always derived
  (`COALESCE`), so exactly one code path computes what a thing costs.
- **Money as `DECIMAL(10,2)`** — no binary floating point in the database;
  Node rounds to 2 decimals (`money()`) for display maths.
- **ENUMs for workflow states** give cheap referential integrity for
  `orders.status`, `payment_status`, `inventory_movements.reason`.
- **`ON DELETE` policies:** products/categories/collections that disappear must
  not break money records (`order_items` keep snapshots; `orders.user_id` is
  `RESTRICT` — you cannot delete a customer who has orders).
- **Indexes:** foreign keys, `products(is_active)`, `products(category_id)`,
  `orders(user_id)`, `orders(status)`, `orders(created_at)`, unique slug/sku/
  email lookups.

### 6.4 Transactions & inventory consistency

Every multi-row write is wrapped in `repo.tx()` (`BEGIN … COMMIT`, rollback
on any error, on both MySQL and PostgreSQL):

- **Order creation** (insert order + items + movements + stock decrement +
  cart clear) is all-or-nothing. The stock decrement is *conditional*
  (`WHERE stock >= ?`), which is what makes it safe under concurrency — the
  database, not the application, is the arbiter of the last unit.
- **Cancel/refund** (restock + status + payment refund) is one transaction; if
  the payment provider refund fails, nothing is marked refunded (HTTP 502, admin
  can retry).
- **Failed payment compensation** (restock + cancel + cart restore) is one
  transaction so inventory can never be lost between states.

### 6.5 Sample DDL (abridged — full file in `db/schema.sql`)

```sql
CREATE TABLE product_variants (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  product_id    BIGINT UNSIGNED NOT NULL,
  sku           VARCHAR(64)  NOT NULL,
  size          VARCHAR(20)  NOT NULL DEFAULT 'One Size',
  colour        VARCHAR(60)  NOT NULL DEFAULT 'Natural',
  stock         INT          NOT NULL DEFAULT 0,
  low_stock_threshold INT    NOT NULL DEFAULT 5,
  PRIMARY KEY (id),
  UNIQUE KEY uq_variants_sku (sku),
  UNIQUE KEY uq_variants_combo (product_id, size, colour),
  CONSTRAINT fk_variants_product FOREIGN KEY (product_id)
    REFERENCES products(id) ON DELETE CASCADE,
  CONSTRAINT chk_variants_stock CHECK (stock >= 0)
) ENGINE=InnoDB;

CREATE TABLE order_items (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_id     BIGINT UNSIGNED NOT NULL,
  product_id   BIGINT UNSIGNED NULL,
  variant_id   BIGINT UNSIGNED NULL,
  product_name VARCHAR(200) NOT NULL,   -- snapshot at purchase
  sku          VARCHAR(64)  NULL,
  size         VARCHAR(20)  NULL,
  colour       VARCHAR(60)  NULL,
  unit_price   DECIMAL(10,2) NOT NULL,  -- snapshot at purchase
  qty          INT NOT NULL,
  line_total   DECIMAL(10,2) NOT NULL,
  PRIMARY KEY (id),
  KEY idx_order_items_order (order_id),
  CONSTRAINT fk_order_items_order FOREIGN KEY (order_id)
    REFERENCES orders(id) ON DELETE CASCADE
) ENGINE=InnoDB;
```

---

## 7. API Design (REST)

Conventions: JSON only; success `{ success: true, data }`; failure
`{ success: false, error, details? }`; auth via httpOnly cookie (or
`Authorization: Bearer`); `requireAuth` = any logged-in user,
`requireAdmin` = admin only (temporarily passes everyone while `ADMIN_OPEN`
is enabled — see the security table below).

### 7.1 Public & customer endpoints

| Method | URL | Purpose | Access | Request → Response | DB ops |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/health` | mode/payment info | public | → `{ mode, payment_provider }` | none |
| POST | `/api/auth/open-session` | **auto guest identity (storefront default)** | public | → `{user,token,open:true}` (sets cookie) | INSERT users (guest), wishlists, cart merge |
| POST | `/api/auth/register` | create account (API/tests; no UI link) | public | `{name,email,password}` → `{user,token}` | INSERT users, wishlists, cart merge |
| POST | `/api/auth/login` | sign in (admin panel + API/tests) | public | `{email,password}` → `{user,token}` | SELECT users, cart merge |
| POST | `/api/auth/logout` | clear session | public | → `{message}` | none |
| GET | `/api/auth/me` | current user | auth | → `{user}` | SELECT users |
| PUT | `/api/account/profile` | update profile | auth | `{name?,phone?,current_password?,new_password?}` → `{user}` | UPDATE users |
| GET/POST | `/api/addresses` | list/create | auth | `{full_name,street,city,…}` → `{addresses}/{address}` | SELECT/INSERT |
| PUT/DELETE | `/api/addresses/:id` | edit/remove | auth (owner) | address fields → `{address}` | UPDATE/DELETE … WHERE user_id |
| GET | `/api/categories` | nav list | public | → `{categories}` | SELECT categories |
| GET | `/api/collections` | campaign list | public | → `{collections}` | SELECT collections |
| GET | `/api/products` | catalogue + filters | public | `?q&category&minPrice&maxPrice&size&colour&inStock&new&featured&sort&page&limit` → `{rows,total,page,limit}` | SELECT + COUNT with dynamic WHERE |
| GET | `/api/products/:slug` | detail + related | public | → `{product{images,variants,related}}` | SELECT product/images/variants/related |
| GET | `/api/cart` | bag (guest or user) | public | → `{cart{items,subtotal,issues}}` | SELECT cart_items JOIN variants/products |
| POST | `/api/cart/items` | add | public | `{variantId,qty}` → `{cart}` | stock check + INSERT/UPDATE cart_items |
| PATCH | `/api/cart/items/:variantId` | set qty | public | `{qty}` → `{cart}` | UPDATE cart_items (0 → delete) |
| DELETE | `/api/cart/items/:variantId` | remove | public | → `{cart}` | DELETE cart_items |
| GET | `/api/wishlist` | saved items | auth | → `{items[]}` | SELECT wishlist JOIN products |
| POST/DELETE | `/api/wishlist/items[/:productId]` | toggle | auth | `{productId}` → `{items}` | INSERT/DELETE wishlist_items |
| GET | `/api/checkout/summary` | pre-checkout | auth | → `{cart,addresses,shipping_options,total}` | SELECT cart + addresses |
| POST | `/api/checkout` | place order | auth | `{addressId,shippingMethod,payment:{simulate?}}` → `{order,payment_status,ok}` | **tx:** INSERT orders/items/payments, conditional stock UPDATE, movements, clear cart; then provider |
| GET | `/api/orders/my` | my orders | auth | `?page` → `{rows,total}` | SELECT orders + items + payments |
| GET | `/api/orders/my/:id` | my order detail | auth (owner, else 404) | → `{order}` | SELECT order by id + ownership check |

### 7.2 Admin endpoints (all behind `requireAdmin`)

| Method | URL | Purpose | Request → Response |
| --- | --- | --- | --- |
| GET | `/api/admin/dashboard` | KPIs + recent + chart series | → `{total_products,total_customers,total_orders,revenue,pending_orders,low_stock_count,recent_orders,sales_by_month,best_sellers,low_stock}` |
| GET | `/api/admin/products` | list incl. archived | `?q&page` → `{rows,total}` |
| POST | `/api/admin/products` | create | product payload → `{product}` |
| GET | `/api/admin/products/:id` | edit detail | → `{product}` |
| PUT | `/api/admin/products/:id` | update | partial payload → `{product}` |
| PATCH | `/api/admin/products/:id/status` | archive/restore | `{is_active}` → `{product}` |
| DELETE | `/api/admin/products/:id` | delete | → `{message}` |
| POST | `/api/admin/products/:id/images` | upload (multipart `image`) or `{url}` | → `{image,product}` |
| DELETE | `/api/admin/images/:id` | remove image | → `{message}` |
| POST | `/api/admin/products/:id/variants` | add variant | `{size,colour,stock}` → `{variant}` |
| PUT/DELETE | `/api/admin/variants/:id` | edit/remove variant | fields → `{variant}` |
| GET/POST | `/api/admin/categories` | list/create | `{name,slug?,…}` → `{category}` |
| PUT/DELETE | `/api/admin/categories/:id` | edit/delete (safe) | → `{category}/{message}` |
| GET/POST | `/api/admin/collections` | list/create | → `{collection}` |
| PUT/DELETE | `/api/admin/collections/:id` | edit/delete | → `{collection}/{message}` |
| GET | `/api/admin/orders` | list + filter | `?status&q&page` → `{rows,total}` |
| GET | `/api/admin/orders/:id` | detail + items + payment | → `{order}` |
| PATCH | `/api/admin/orders/:id/status` | workflow step | `{status}` → `{order}` (validates transition; restocks on cancel/refund) |
| GET | `/api/admin/customers` | list | `?q&page` → `{rows,total}` |
| GET | `/api/admin/customers/:id` | detail + orders + addresses | → `{customer}` |
| PATCH | `/api/admin/customers/:id/status` | enable/disable | `{status}` → `{customer}` |
| GET | `/api/admin/inventory` | variant stock table | `?q&lowStock&page` → `{rows,total}` |
| PATCH | `/api/admin/inventory/:id` | adjust stock | `{stock}` or `{delta,reason}` → `{variant}` |
| GET | `/api/admin/inventory/movements` | audit trail | `?page` → `{rows,total}` |
| GET | `/api/admin/reports` | report bundle | → `{sales_by_month,best_sellers,inventory,totals}` |

---

## 8. Security & Business Rules

| Threat / rule | How the system prevents it |
| --- | --- |
| **SQL injection** | Every query is a prepared statement with bound parameters (`pool.execute(sql, [..])`); no user value is ever concatenated into SQL. Dynamic `WHERE` builders only interpolate fixed keyword fragments. |
| **Unauthorised admin access** | `requireAdmin` on the whole `/api/admin` router: 401 without a token, 403 with a non-admin token — checked server-side regardless of what the UI does. JWTs are signed with `JWT_SECRET` (env) and expire in 7 days. **TEMPORARY:** while `ADMIN_OPEN` is enabled (current default, owner's request) the gate is open and `/api/health` reports `admin_open: true`; set `ADMIN_OPEN=false` to restore the 401/403 behaviour (`tests/admin-gate.js`). |
| **Token theft via XSS** | JWT stored in an **httpOnly** cookie — JavaScript cannot read it; responses never echo the token into page content (login also returns it for API tooling, but the browser flow relies on the cookie). |
| **Customers viewing others' orders** | `detailMine` loads the order and compares `order.user_id` to the session user; mismatch → **404** (doesn't even confirm the order exists). Addresses similarly scoped `AND user_id = ?`. |
| **Invalid product prices** | Server-side validation (`price > 0`, `sale price < price`), `DECIMAL` column + `CHECK` constraints, and — crucially — **checkout never accepts prices from the client**: totals are recomputed from `products` rows inside the transaction. |
| **Payment manipulation** | The provider call receives the **server-computed** total; the client may only choose a demo simulation outcome (ignored by real providers). Refunds are issued by the server against the stored `provider_ref`. |
| **Overselling inventory** | Conditional decrement `UPDATE … SET stock = stock - ? WHERE id = ? AND stock >= ?` inside the order transaction; `affectedRows = 0` → 409 → rollback. Plus `CHECK (stock >= 0)`. |
| **Duplicate orders** | The bag is cleared in the *same transaction* that creates the order; a second submit finds an empty bag → 400. Payment failure restores the bag explicitly, so no silent loss. |
| **Invalid quantities** | Validated as integers in `[1, 10]` at both the route schema and the service (cart), and re-validated against stock at checkout. |
| **Unauthorised product updates** | Only `/api/admin/*` can write catalogue data; storefront routes are read-only for products; `requireAdmin` gates them. |
| **Password exposure** | bcrypt hashes (`cost 10`); list queries select explicit safe columns; detail responses pass through a field allow-list (`publicUser()`); no endpoint ever returns `password_hash`. |
| **Inconsistent records** | Multi-step writes use transactions with rollback; inventory changes always write `inventory_movements`; order money fields are immutable after creation. |
| **Disabled accounts** | Login returns 403 for `status = 'disabled'`. |
| **Open (sign-in-free) storefront** | `POST /api/auth/open-session` only ever creates a `role='customer'` guest with an unguessable random password and an email in the reserved `@mybrand.local` domain — it can never yield admin rights. Admin routes are gated by `requireAdmin` — currently open (temporary `ADMIN_OPEN`); with `ADMIN_OPEN=false` they demand a real admin login. |
| **Upload abuse** | multer: images only (mime allow-list), 5 MB cap, randomised filenames; served from a dedicated static mount. |
| **Secrets** | All secrets in `.env` (git-ignored); `.env.example` documents each variable; Stripe keys never reach the browser. |

**Input validation** is declarative (`middleware/validate.js`): route schemas
declare `required / email / integer / positive / oneOf / max …` and produce
HTTP 400 with per-field messages the forms display inline.

---

## 9. Complete System Architecture

```
┌─────────────────────────────┐          ┌──────────────────────────────┐
│   CUSTOMER WEBSITE          │          │      ADMIN PANEL             │
│   public/customer/          │          │      public/admin/           │
│   HTML5 + CSS3 + vanilla JS │          │      HTML5 + CSS3 + vanilla  │
│                             │          │                              │
│  hash router → views        │          │  hash router → views         │
│  (home, shop, PDP, bag,     │          │  (dashboard, products,       │
│   wishlist, checkout,       │          │   categories, orders,        │
│   account, orders)          │          │   customers, inventory,      │
│                             │          │   reports)                   │
└──────────────┬──────────────┘          └──────────────┬───────────────┘
               │  fetch('/api/…', credentials)          │  fetch('/api/admin/…')
               │  cookie: mybrand_token (httpOnly)      │  same cookie
               ▼                                        ▼
┌───────────────────────────────────────────────────────────────────────┐
│                     EXPRESS APPLICATION (server.js)                   │
│  static mounts → /api router:                                         │
│   attachIdentity (JWT → req.user, guest cookie)                       │
│   public routes        admin routes (requireAdmin + validation)       │
│   controllers → SERVICES (business rules, transactions, workflow)     │
│   central error handler → { success:false, error }                    │
└───────────────────────────────┬───────────────────────────────────────┘
                                │  repository interface (getRepo())
                ┌───────────────┴───────────────┐
                ▼                               ▼
     ┌────────────────────┐          ┌────────────────────┐
     │  src/db/mysql.js   │          │   src/db/pg.js     │
     │  prepared SQL +    │          │   prepared SQL +   │
     │  transactions      │          │   transactions     │
     └──────────┬──────────┘          └──────────┬─────────┘
                ▼                               ▼
     ┌─────────────────────────────────────────────┐
     │   MySQL (local dev) or PostgreSQL (hosted)  │
     │  users addresses categories collections     │
     │  products product_images product_variants   │
     │  carts cart_items wishlists wishlist_items  │
     │  orders order_items payments                │
     │  inventory_movements                        │
     └─────────────────────────────────────────────┘
```

**Response path (both directions):** UI → `fetch` → route middleware →
controller → service → repository SQL → rows back up the same chain →
`{ success, data }` → UI re-renders. Because both interfaces traverse the
identical chain, an admin write is visible to customers on their very next
read — that is the entire integration mechanism.

---

## 10. Development & Testing

### 10.1 Progressive build order (how this project was constructed)

| Stage | What | Why it comes at this point | Gate to proceed |
| --- | --- | --- | --- |
| 1. **Foundation** | repo, package.json, config, env template, Git | reproducible installs before code | `npm install` clean |
| 2. **Database design** | `db/schema.sql` — 15 tables, FKs, checks, indexes | every later layer depends on stable shapes | schema applies on empty MySQL; `npm run seed` loads data |
| 3. **Data-access layer** | `dbPool`/`pgPool`, repository facade, MySQL + PostgreSQL drivers | one interface, two backends → local MySQL and hosted PostgreSQL | repository CRUD works on both databases |
| 4. **Backend skeleton** | middleware (identity, validation, errors), routes, health | request pipeline first, features second | 401/403/400 shapes verified |
| 5. **Auth** | register/login/logout/me, bcrypt, cookies, guest-cart merge | accounts underpin cart, wishlist, orders | register → login → me round-trip |
| 6. **Catalogue APIs** | products list/detail/filters, categories, collections | storefront needs read paths | multi-filter query returns correct rows |
| 7. **Bag & wishlist** | cart CRUD with server-side pricing, wishlist | prerequisites of checkout | guest persistence + stock guards |
| 8. **Checkout & orders** | transaction, snapshots, conditional stock, payment provider, compensation | the riskiest correctness surface | success/failure/pending paths + restock verified |
| 9. **Storefront UI** | HTML/CSS/JS views wired to the API | first end-to-end vertical slice | UI suite passes with zero runtime errors |
| 10. **Admin APIs + UI** | requireAdmin surface, dashboard aggregates, CRUD, workflow | now the second consumer of the same API | Scenarios A–C, E verified |
| 11. **Reports & inventory** | aggregates, audit trail, adjustments | needs real data volume from earlier stages | numbers match SQL spot-checks |
| 12. **Integration testing** | `tests/smoke.js` (59 checks), `tests/ui-smoke.js` (18) | proves the two interfaces really share one backend | `npm test` green |
| 13. **Hardening & docs** | security pass (§8), README, this spec | ship-ready | all suites green on MySQL **and** PostgreSQL |

### 10.2 What is tested (and how to run it)

```bash
npm test        # boots the app on :3100 and runs both suites
```

- **API suite** — health/filters/detail; registration & RBAC (customer and
  anonymous blocked from admin); bag maths and clamps; wishlist; address
  ownership; checkout success → paid + stock −1 + bag cleared; checkout failure
  → cancelled + restock + bag restored; admin creates product → storefront
  serves it (Scenario A); price update visible (B); stock adjustment visible
  (C); oversell attempts → 409; atomic last-unit checkout; vanished-stock
  checkout → 409 with bag intact; order workflow incl. illegal transition →
  409 and refund restock (E); guest-bag merge on login (F); cross-customer
  order → 404; wrong password → 401; reports non-empty; product deletion
  cascades to the storefront.
- **UI suite** — executes the real `app.js` of both interfaces in jsdom against
  the live server: home/shop/PDP render real data, admin login → dashboard
  KPIs/chart/tables, products/orders/inventory/reports views load, **any JS
  runtime error fails the run**.

Both suites pass against **MySQL** (verified) and against **PostgreSQL**
(verified — the hosted configuration).

### 10.3 Manual end-to-end walkthrough

1. `npm start` → open `/` — browse, filter, open a product, add to bag as a
   guest. There is no sign-in page: open the wishlist or checkout and an
   open-session toast appears while your bag is merged automatically.
2. Open `/admin` in a second window, log in as the admin — create a product
   with 2 variants and an image; switch to the storefront: it's there.
3. Buy it as the customer (simulate a declined card first — bag is restored,
   stock returns — then a successful payment).
4. In admin: Orders → move it `processing → shipped → delivered`; watch the
   customer's timeline follow; check Inventory → Stock movements for the audit
   rows; check Reports → revenue includes the order.

### 10.4 Deployment notes

- Set a strong `JWT_SECRET`, real `DB_*` values, `NODE_ENV=production`.
- Run MySQL 8 (or 5.7+) with `db/schema.sql` applied, then `npm run seed`.
- Put Express behind TLS (cookies are `httpOnly; SameSite=Lax` — serve over
  HTTPS in production and consider `Secure`).
- `public/uploads` should live on persistent/volume storage in scaled
  deployments.
- Stripe: `PAYMENT_PROVIDER=stripe` + `STRIPE_SECRET_KEY` (the adapter calls
  the Stripe API server-side; consider PaymentIntents + webhooks for production
  3-D Secure flows).

---

*End of specification. File issues/changes via Git so the documentation and the
implementation stay reviewable together.*
