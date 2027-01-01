-- ============================================================================
-- MY BRAND — PostgreSQL schema (hosted deployment)
-- ----------------------------------------------------------------------------
-- Faithful translation of db/schema.sql (MySQL) for PostgreSQL — used by the
-- hosted (Vercel + Supabase) deployment. Same tables, same foreign keys, same
-- CHECK constraints; ENUM → TEXT + CHECK, AUTO_INCREMENT → BIGSERIAL,
-- ON UPDATE CURRENT_TIMESTAMP → set_updated_at() trigger.
--
-- Applied automatically at server startup when the database is empty
-- (src/db/pg.js → ensureReady), or manually:
--   psql "$DATABASE_URL" -f db/schema.pg.sql
-- ============================================================================

-- ------------------------------------------------------------- triggers ----
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------- users ----
-- One table for customers AND admins. `role` separates them; admin-only
-- endpoints additionally require role = 'admin' (see middleware/auth.js).
CREATE TABLE IF NOT EXISTS users (
  id            BIGSERIAL     PRIMARY KEY,
  name          VARCHAR(120)  NOT NULL,
  email         VARCHAR(190)  NOT NULL,
  password_hash VARCHAR(255)  NOT NULL,          -- bcrypt hash, never plaintext
  role          TEXT          NOT NULL DEFAULT 'customer'
                CHECK (role IN ('customer','admin')),
  phone         VARCHAR(40)   NULL,
  status        TEXT          NOT NULL DEFAULT 'active'
                CHECK (status IN ('active','disabled')),
  created_at    TIMESTAMP(0)  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP(0)  NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email ON users (email);
CREATE INDEX IF NOT EXISTS idx_users_role ON users (role);

-- ------------------------------------------------------------- addresses ----
CREATE TABLE IF NOT EXISTS addresses (
  id          BIGSERIAL     PRIMARY KEY,
  user_id     BIGINT        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label       VARCHAR(60)   NOT NULL DEFAULT 'Home',
  full_name   VARCHAR(120)  NOT NULL,
  street      VARCHAR(255)  NOT NULL,
  city        VARCHAR(120)  NOT NULL,
  state       VARCHAR(120)  NOT NULL DEFAULT '',
  postal_code VARCHAR(40)   NOT NULL DEFAULT '',
  country     VARCHAR(120)  NOT NULL DEFAULT '',
  phone       VARCHAR(40)   NULL,
  is_default  SMALLINT      NOT NULL DEFAULT 0,
  created_at  TIMESTAMP(0)  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  TIMESTAMP(0)  NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_addresses_user ON addresses (user_id);

-- ------------------------------------------------------------ categories ----
CREATE TABLE IF NOT EXISTS categories (
  id          BIGSERIAL     PRIMARY KEY,
  name        VARCHAR(120)  NOT NULL,
  slug        VARCHAR(140)  NOT NULL,
  description VARCHAR(500)  NULL,
  image_url   VARCHAR(500)  NULL,
  sort_order  INTEGER       NOT NULL DEFAULT 0,
  created_at  TIMESTAMP(0)  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  TIMESTAMP(0)  NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_categories_slug ON categories (slug);

-- ------------------------------------------------------------ collections ---
CREATE TABLE IF NOT EXISTS collections (
  id          BIGSERIAL     PRIMARY KEY,
  name        VARCHAR(120)  NOT NULL,
  slug        VARCHAR(140)  NOT NULL,
  description VARCHAR(500)  NULL,
  image_url   VARCHAR(500)  NULL,
  created_at  TIMESTAMP(0)  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  TIMESTAMP(0)  NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_collections_slug ON collections (slug);

-- -------------------------------------------------------------- products ----
-- `price` is the regular price; `discount_price` is the sale price (NULL = no
-- sale). The effective selling price is COALESCE(discount_price, price) and is
-- ALWAYS recomputed on the server — client-sent prices are never trusted.
CREATE TABLE IF NOT EXISTS products (
  id             BIGSERIAL     PRIMARY KEY,
  category_id    BIGINT        NULL REFERENCES categories(id) ON DELETE SET NULL,
  collection_id  BIGINT        NULL REFERENCES collections(id) ON DELETE SET NULL,
  name           VARCHAR(200)  NOT NULL,
  slug           VARCHAR(220)  NOT NULL,
  description    TEXT          NULL,
  price          NUMERIC(10,2) NOT NULL,
  discount_price NUMERIC(10,2) NULL,
  is_new         SMALLINT      NOT NULL DEFAULT 0,
  is_featured    SMALLINT      NOT NULL DEFAULT 0,
  is_active      SMALLINT      NOT NULL DEFAULT 1,   -- 0 = archived (hidden from storefront)
  rating         NUMERIC(3,2)  NOT NULL DEFAULT 0.00,
  review_count   INTEGER       NOT NULL DEFAULT 0,
  created_at     TIMESTAMP(0)  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     TIMESTAMP(0)  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT chk_products_price CHECK (price >= 0),
  CONSTRAINT chk_products_discount CHECK (discount_price IS NULL OR (discount_price >= 0 AND discount_price < price))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_products_slug ON products (slug);
CREATE INDEX IF NOT EXISTS idx_products_category ON products (category_id);
CREATE INDEX IF NOT EXISTS idx_products_featured ON products (is_featured);
CREATE INDEX IF NOT EXISTS idx_products_new ON products (is_new);
CREATE INDEX IF NOT EXISTS idx_products_active ON products (is_active);

-- ---------------------------------------------------------- product images --
CREATE TABLE IF NOT EXISTS product_images (
  id         BIGSERIAL     PRIMARY KEY,
  product_id BIGINT        NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  url        VARCHAR(1000) NOT NULL,
  alt_text   VARCHAR(255)  NULL,
  sort_order INTEGER       NOT NULL DEFAULT 0,
  is_primary SMALLINT      NOT NULL DEFAULT 0,
  created_at TIMESTAMP(0)  NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_images_product ON product_images (product_id);

-- -------------------------------------------------------- product variants --
-- One row per sellable size/colour combination. Stock lives HERE (not on the
-- product) so overselling a specific size is impossible to miss.
CREATE TABLE IF NOT EXISTS product_variants (
  id                  BIGSERIAL    PRIMARY KEY,
  product_id          BIGINT       NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  sku                 VARCHAR(64)  NOT NULL,
  size                VARCHAR(20)  NOT NULL DEFAULT 'One Size',
  colour              VARCHAR(60)  NOT NULL DEFAULT 'Natural',
  stock               INTEGER      NOT NULL DEFAULT 0,
  low_stock_threshold INTEGER      NOT NULL DEFAULT 5,
  created_at          TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT chk_variants_stock CHECK (stock >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_variants_sku ON product_variants (sku);
CREATE UNIQUE INDEX IF NOT EXISTS uq_variants_combo ON product_variants (product_id, size, colour);
CREATE INDEX IF NOT EXISTS idx_variants_product ON product_variants (product_id);

-- ----------------------------------------------------------------- carts ----
-- A cart is keyed by EITHER user_id (logged in) OR guest_key (guest browser).
-- On login the guest cart is merged into the account cart (see cart service).
CREATE TABLE IF NOT EXISTS carts (
  id         BIGSERIAL    PRIMARY KEY,
  user_id    BIGINT       NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  guest_key  VARCHAR(64)  NULL UNIQUE,
  created_at TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS cart_items (
  id         BIGSERIAL    PRIMARY KEY,
  cart_id    BIGINT       NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  variant_id BIGINT       NOT NULL REFERENCES product_variants(id) ON DELETE CASCADE,
  qty        INTEGER      NOT NULL DEFAULT 1,
  created_at TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT chk_cart_items_qty CHECK (qty > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_cart_items ON cart_items (cart_id, variant_id);
CREATE INDEX IF NOT EXISTS idx_cart_items_cart ON cart_items (cart_id);

-- -------------------------------------------------------------- wishlists ---
CREATE TABLE IF NOT EXISTS wishlists (
  id         BIGSERIAL    PRIMARY KEY,
  user_id    BIGINT       NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS wishlist_items (
  id          BIGSERIAL    PRIMARY KEY,
  wishlist_id BIGINT       NOT NULL REFERENCES wishlists(id) ON DELETE CASCADE,
  product_id  BIGINT       NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  created_at  TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_wishlist_items ON wishlist_items (wishlist_id, product_id);
CREATE INDEX IF NOT EXISTS idx_wishlist_items_wl ON wishlist_items (wishlist_id);

-- ---------------------------------------------------------------- orders ----
-- order_items SNAPSHOT name/sku/size/colour/unit_price at purchase time, so
-- later product edits never rewrite history.
CREATE TABLE IF NOT EXISTS orders (
  id              BIGSERIAL     PRIMARY KEY,
  order_number    VARCHAR(20)   NOT NULL,
  user_id         BIGINT        NULL REFERENCES users(id) ON DELETE RESTRICT,
  customer_name   VARCHAR(120)  NULL,
  customer_phone  VARCHAR(40)   NULL,
  landmark        VARCHAR(200)  NULL,
  delivery_latitude  NUMERIC(9,6)  NULL,
  delivery_longitude NUMERIC(9,6)  NULL,
  location_source VARCHAR(10)   NULL CHECK (location_source IN ('gps','manual')),
  customer_email  VARCHAR(190)  NULL,
  delivery_county VARCHAR(60)   NULL,
  delivery_town   VARCHAR(120)  NULL,
  delivery_address VARCHAR(255) NULL,
  address_id      BIGINT        NULL REFERENCES addresses(id) ON DELETE SET NULL,
  subtotal        NUMERIC(10,2) NOT NULL,
  shipping        NUMERIC(10,2) NOT NULL DEFAULT 0,
  total           NUMERIC(10,2) NOT NULL,
  status          TEXT          NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending','processing','shipped','delivered','cancelled','refunded')),
  payment_status  TEXT          NOT NULL DEFAULT 'pending'
                  CHECK (payment_status IN ('pending','paid','failed','refunded')),
  shipping_method VARCHAR(60)   NOT NULL DEFAULT 'standard',
  notes           VARCHAR(500)  NULL,
  created_at      TIMESTAMP(0)  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      TIMESTAMP(0)  NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_number ON orders (order_number);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders (user_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders (status);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders (created_at);
-- Guest checkout migration (idempotent): older databases had user_id NOT NULL.
ALTER TABLE orders ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_name VARCHAR(120) NULL;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_phone VARCHAR(40) NULL;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS landmark VARCHAR(200) NULL;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_latitude NUMERIC(9,6) NULL;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_longitude NUMERIC(9,6) NULL;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS location_source VARCHAR(10) NULL;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_email VARCHAR(190) NULL;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_county VARCHAR(60) NULL;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_town VARCHAR(120) NULL;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_address VARCHAR(255) NULL;

CREATE TABLE IF NOT EXISTS order_items (
  id           BIGSERIAL     PRIMARY KEY,
  order_id     BIGINT        NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id   BIGINT        NULL REFERENCES products(id) ON DELETE SET NULL,
  variant_id   BIGINT        NULL REFERENCES product_variants(id) ON DELETE SET NULL,
  product_name VARCHAR(200)  NOT NULL,
  sku          VARCHAR(64)   NULL,
  size         VARCHAR(20)   NULL,
  colour       VARCHAR(60)   NULL,
  unit_price   NUMERIC(10,2) NOT NULL,
  qty          INTEGER       NOT NULL,
  line_total   NUMERIC(10,2) NOT NULL,
  CONSTRAINT chk_order_items_qty CHECK (qty > 0)
);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items (order_id);

-- --------------------------------------------------------------- payments ---
CREATE TABLE IF NOT EXISTS payments (
  id           BIGSERIAL     PRIMARY KEY,
  order_id     BIGINT        NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  provider     VARCHAR(40)   NOT NULL DEFAULT 'demo',
  provider_ref VARCHAR(120)  NULL,
  amount       NUMERIC(10,2) NOT NULL,
  currency     CHAR(3)       NOT NULL DEFAULT 'USD',
  status       TEXT          NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending','paid','failed','refunded')),
  method       VARCHAR(60)   NULL,
  created_at   TIMESTAMP(0)  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   TIMESTAMP(0)  NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_payments_order ON payments (order_id);

-- ------------------------------------------------------- inventory movements -
-- Append-only audit trail: every stock change records WHY and WHO.
CREATE TABLE IF NOT EXISTS inventory_movements (
  id         BIGSERIAL    PRIMARY KEY,
  variant_id BIGINT       NOT NULL REFERENCES product_variants(id) ON DELETE CASCADE,
  order_id   BIGINT       NULL REFERENCES orders(id) ON DELETE SET NULL,
  change_qty INTEGER      NOT NULL,
  reason     TEXT         NOT NULL
             CHECK (reason IN ('sale','restock','adjustment','return','cancel')),
  actor_id   BIGINT       NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_movements_variant ON inventory_movements (variant_id);
CREATE INDEX IF NOT EXISTS idx_movements_order ON inventory_movements (order_id);

-- --------------------------------------------- updated_at automation --------
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'users','addresses','categories','collections','products',
    'product_variants','carts','cart_items','orders','payments'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_updated ON %I', t, t);
    EXECUTE format(
      'CREATE TRIGGER trg_%s_updated BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()',
      t, t);
  END LOOP;
END $$;
