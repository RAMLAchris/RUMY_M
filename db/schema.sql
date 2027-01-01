-- ============================================================================
-- MY BRAND — MySQL 8.0 schema
-- ----------------------------------------------------------------------------
-- One database serves BOTH the customer website and the admin panel.
-- Run:  mysql -h 127.0.0.1 -u mybrand -p mybrand < db/schema.sql
-- Then: npm run seed   (loads categories, products, demo admin + customer)
-- ============================================================================

CREATE DATABASE IF NOT EXISTS mybrand
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

USE mybrand;

SET FOREIGN_KEY_CHECKS = 0;

-- ---------------------------------------------------------------- users ----
-- One table for customers AND admins. `role` separates them; admin-only
-- endpoints additionally require role = 'admin' (see middleware/auth.js).
CREATE TABLE IF NOT EXISTS users (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name          VARCHAR(120)    NOT NULL,
  email         VARCHAR(190)    NOT NULL,
  password_hash VARCHAR(255)    NOT NULL,          -- bcrypt hash, never plaintext
  role          ENUM('customer','admin') NOT NULL DEFAULT 'customer',
  phone         VARCHAR(40)     NULL,
  status        ENUM('active','disabled') NOT NULL DEFAULT 'active',
  created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_email (email),
  KEY idx_users_role (role)
) ENGINE=InnoDB;

-- ------------------------------------------------------------- addresses ----
CREATE TABLE IF NOT EXISTS addresses (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     BIGINT UNSIGNED NOT NULL,
  label       VARCHAR(60)  NOT NULL DEFAULT 'Home',
  full_name   VARCHAR(120) NOT NULL,
  street      VARCHAR(255) NOT NULL,
  city        VARCHAR(120) NOT NULL,
  state       VARCHAR(120) NOT NULL DEFAULT '',
  postal_code VARCHAR(40)  NOT NULL DEFAULT '',
  country     VARCHAR(120) NOT NULL DEFAULT '',
  phone       VARCHAR(40)  NULL,
  is_default  TINYINT(1)   NOT NULL DEFAULT 0,
  created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_addresses_user (user_id),
  CONSTRAINT fk_addresses_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ------------------------------------------------------------ categories ----
CREATE TABLE IF NOT EXISTS categories (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name        VARCHAR(120) NOT NULL,
  slug        VARCHAR(140) NOT NULL,
  description VARCHAR(500) NULL,
  image_url   VARCHAR(500) NULL,
  sort_order  INT NOT NULL DEFAULT 0,
  created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_categories_slug (slug)
) ENGINE=InnoDB;

-- ------------------------------------------------------------ collections ---
CREATE TABLE IF NOT EXISTS collections (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name        VARCHAR(120) NOT NULL,
  slug        VARCHAR(140) NOT NULL,
  description VARCHAR(500) NULL,
  image_url   VARCHAR(500) NULL,
  created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_collections_slug (slug)
) ENGINE=InnoDB;

-- -------------------------------------------------------------- products ----
-- `price` is the regular price; `discount_price` is the sale price (NULL = no
-- sale). The effective selling price is COALESCE(discount_price, price) and is
-- ALWAYS recomputed on the server — client-sent prices are never trusted.
CREATE TABLE IF NOT EXISTS products (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  category_id    BIGINT UNSIGNED NULL,
  collection_id  BIGINT UNSIGNED NULL,
  name           VARCHAR(200) NOT NULL,
  slug           VARCHAR(220) NOT NULL,
  description    TEXT NULL,
  price          DECIMAL(10,2) NOT NULL,
  discount_price DECIMAL(10,2) NULL,
  is_new         TINYINT(1) NOT NULL DEFAULT 0,
  is_featured    TINYINT(1) NOT NULL DEFAULT 0,
  is_active      TINYINT(1) NOT NULL DEFAULT 1,   -- 0 = archived (hidden from storefront)
  rating         DECIMAL(3,2) NOT NULL DEFAULT 0.00,
  review_count   INT NOT NULL DEFAULT 0,
  created_at     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_products_slug (slug),
  KEY idx_products_category (category_id),
  KEY idx_products_featured (is_featured),
  KEY idx_products_new (is_new),
  KEY idx_products_active (is_active),
  CONSTRAINT fk_products_category FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL,
  CONSTRAINT fk_products_collection FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE SET NULL,
  CONSTRAINT chk_products_price CHECK (price >= 0),
  CONSTRAINT chk_products_discount CHECK (discount_price IS NULL OR (discount_price >= 0 AND discount_price < price))
) ENGINE=InnoDB;

-- ---------------------------------------------------------- product images --
CREATE TABLE IF NOT EXISTS product_images (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  product_id BIGINT UNSIGNED NOT NULL,
  url        VARCHAR(1000) NOT NULL,
  alt_text   VARCHAR(255) NULL,
  sort_order INT NOT NULL DEFAULT 0,
  is_primary TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_images_product (product_id),
  CONSTRAINT fk_images_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- -------------------------------------------------------- product variants --
-- One row per sellable size/colour combination. Stock lives HERE (not on the
-- product) so overselling a specific size is impossible to miss.
CREATE TABLE IF NOT EXISTS product_variants (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  product_id           BIGINT UNSIGNED NOT NULL,
  sku                  VARCHAR(64) NOT NULL,
  size                 VARCHAR(20) NOT NULL DEFAULT 'One Size',
  colour               VARCHAR(60) NOT NULL DEFAULT 'Natural',
  stock                INT NOT NULL DEFAULT 0,
  low_stock_threshold  INT NOT NULL DEFAULT 5,
  created_at           TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at           TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_variants_sku (sku),
  UNIQUE KEY uq_variants_combo (product_id, size, colour),
  KEY idx_variants_product (product_id),
  CONSTRAINT fk_variants_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
  CONSTRAINT chk_variants_stock CHECK (stock >= 0)
) ENGINE=InnoDB;

-- ----------------------------------------------------------------- carts ----
-- A cart is keyed by EITHER user_id (logged in) OR guest_key (guest browser).
-- On login the guest cart is merged into the account cart (see cart service).
CREATE TABLE IF NOT EXISTS carts (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id    BIGINT UNSIGNED NULL,
  guest_key  VARCHAR(64) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_carts_user (user_id),
  UNIQUE KEY uq_carts_guest (guest_key),
  CONSTRAINT fk_carts_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS cart_items (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  cart_id    BIGINT UNSIGNED NOT NULL,
  variant_id BIGINT UNSIGNED NOT NULL,
  qty        INT NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_cart_items (cart_id, variant_id),
  KEY idx_cart_items_cart (cart_id),
  CONSTRAINT fk_cart_items_cart FOREIGN KEY (cart_id) REFERENCES carts(id) ON DELETE CASCADE,
  CONSTRAINT fk_cart_items_variant FOREIGN KEY (variant_id) REFERENCES product_variants(id) ON DELETE CASCADE,
  CONSTRAINT chk_cart_items_qty CHECK (qty > 0)
) ENGINE=InnoDB;

-- -------------------------------------------------------------- wishlists ---
CREATE TABLE IF NOT EXISTS wishlists (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id    BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_wishlists_user (user_id),
  CONSTRAINT fk_wishlists_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS wishlist_items (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  wishlist_id  BIGINT UNSIGNED NOT NULL,
  product_id   BIGINT UNSIGNED NOT NULL,
  created_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_wishlist_items (wishlist_id, product_id),
  KEY idx_wishlist_items_wl (wishlist_id),
  CONSTRAINT fk_wishlist_items_wl FOREIGN KEY (wishlist_id) REFERENCES wishlists(id) ON DELETE CASCADE,
  CONSTRAINT fk_wishlist_items_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ---------------------------------------------------------------- orders ----
-- order_items SNAPSHOT name/sku/size/colour/unit_price at purchase time, so
-- later product edits never rewrite history.
CREATE TABLE IF NOT EXISTS orders (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_number    VARCHAR(20) NOT NULL,
  user_id         BIGINT UNSIGNED NULL,
  customer_name   VARCHAR(120) NULL,
  customer_phone  VARCHAR(40) NULL,
  landmark        VARCHAR(200) NULL,
  delivery_latitude  DECIMAL(9,6) NULL,
  delivery_longitude DECIMAL(9,6) NULL,
  location_source ENUM('gps','manual') NULL,
  customer_email  VARCHAR(190) NULL,
  delivery_county VARCHAR(60) NULL,
  delivery_town   VARCHAR(120) NULL,
  delivery_address VARCHAR(255) NULL,
  address_id      BIGINT UNSIGNED NULL,
  subtotal        DECIMAL(10,2) NOT NULL,
  shipping        DECIMAL(10,2) NOT NULL DEFAULT 0,
  total           DECIMAL(10,2) NOT NULL,
  status          ENUM('pending','processing','shipped','delivered','cancelled','refunded')
                  NOT NULL DEFAULT 'pending',
  payment_status  ENUM('pending','paid','failed','refunded') NOT NULL DEFAULT 'pending',
  shipping_method VARCHAR(60) NOT NULL DEFAULT 'standard',
  notes           VARCHAR(500) NULL,
  created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_orders_number (order_number),
  KEY idx_orders_user (user_id),
  KEY idx_orders_status (status),
  KEY idx_orders_created (created_at),
  CONSTRAINT fk_orders_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_orders_address FOREIGN KEY (address_id) REFERENCES addresses(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS order_items (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_id     BIGINT UNSIGNED NOT NULL,
  product_id   BIGINT UNSIGNED NULL,
  variant_id   BIGINT UNSIGNED NULL,
  product_name VARCHAR(200) NOT NULL,
  sku          VARCHAR(64) NULL,
  size         VARCHAR(20) NULL,
  colour       VARCHAR(60) NULL,
  unit_price   DECIMAL(10,2) NOT NULL,
  qty          INT NOT NULL,
  line_total   DECIMAL(10,2) NOT NULL,
  PRIMARY KEY (id),
  KEY idx_order_items_order (order_id),
  CONSTRAINT fk_order_items_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  CONSTRAINT fk_order_items_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL,
  CONSTRAINT fk_order_items_variant FOREIGN KEY (variant_id) REFERENCES product_variants(id) ON DELETE SET NULL,
  CONSTRAINT chk_order_items_qty CHECK (qty > 0)
) ENGINE=InnoDB;

-- --------------------------------------------------------------- payments ---
CREATE TABLE IF NOT EXISTS payments (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_id     BIGINT UNSIGNED NOT NULL,
  provider     VARCHAR(40) NOT NULL DEFAULT 'demo',
  provider_ref VARCHAR(120) NULL,
  amount       DECIMAL(10,2) NOT NULL,
  currency     CHAR(3) NOT NULL DEFAULT 'USD',
  status       ENUM('pending','paid','failed','refunded') NOT NULL DEFAULT 'pending',
  method       VARCHAR(60) NULL,
  created_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_payments_order (order_id),
  CONSTRAINT fk_payments_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ------------------------------------------------------- inventory movements -
-- Append-only audit trail: every stock change records WHY and WHO.
CREATE TABLE IF NOT EXISTS inventory_movements (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  variant_id BIGINT UNSIGNED NOT NULL,
  order_id   BIGINT UNSIGNED NULL,
  change_qty INT NOT NULL,
  reason     ENUM('sale','restock','adjustment','return','cancel') NOT NULL,
  actor_id   BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_movements_variant (variant_id),
  KEY idx_movements_order (order_id),
  CONSTRAINT fk_movements_variant FOREIGN KEY (variant_id) REFERENCES product_variants(id) ON DELETE CASCADE,
  CONSTRAINT fk_movements_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL,
  CONSTRAINT fk_movements_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

SET FOREIGN_KEY_CHECKS = 1;
