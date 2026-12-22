'use strict';
/**
 * Canonical demo seed data — the single source of truth for BOTH modes:
 *  - MySQL mode:  `npm run seed` inserts this into MySQL (scripts/seed.js).
 *  - Demo mode:   the in-memory repository loads this at startup.
 *
 * Passwords below are PLAINTEXT here only so they can be hashed (bcrypt) at
 * seed time. They are never stored or returned as plaintext. Change them
 * before any real deployment.
 */
const IMG = (id) => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=900&q=80`;

const CATEGORIES = [
  { name: 'Women', slug: 'women', description: 'Dresses, tailoring and knitwear for women.', image_url: IMG('1490481651871-ab68de25d43d'), sort_order: 1 },
  { name: 'Men', slug: 'men', description: 'Shirts, jackets and essentials for men.', image_url: IMG('1552374196-1ab2a1c593e8'), sort_order: 2 },
  { name: 'Accessories', slug: 'accessories', description: 'Bags, eyewear, watches and finishing touches.', image_url: IMG('1584917865442-de89df76afd3'), sort_order: 3 },
];

const COLLECTIONS = [
  { name: 'Spring / Summer 2026', slug: 'spring-summer-2026', description: 'Timeless design. Modern essence.', image_url: IMG('1445205170230-053b83016050') },
];

const SIZES = ['XS', 'S', 'M', 'L', 'XL'];
const mkVariants = (productSlug, colours, stockByColour = {}) =>
  colours.flatMap((colour) =>
    SIZES.map((size) => ({
      sku: `${productSlug.toUpperCase()}-${size}-${colour.slice(0, 3).toUpperCase()}`,
      size,
      colour,
      stock: stockByColour[colour] ?? 12,
      low_stock_threshold: 5,
    }))
  );

const PRODUCTS = [
  {
    name: 'Oversized Wool Coat', slug: 'oversized-wool-coat', category: 'women', collection: 'spring-summer-2026',
    description: 'A double-faced oversized wool coat with dropped shoulders and a clean, sculptural line. Fully lined, with concealed closures.',
    price: 895.0, discount_price: null, is_new: true, is_featured: true, rating: 4.8, review_count: 132,
    images: [IMG('1544022613-e87ca75a784a'), IMG('1539533018447-63fcce2678e3'), IMG('1591047139829-d91aecb6caea')],
    variants: mkVariants('oversized-wool-coat', ['Camel', 'Charcoal'], { Camel: 9, Charcoal: 4 }),
  },
  {
    name: 'Double-Faced Jacket', slug: 'double-faced-jacket', category: 'men', collection: 'spring-summer-2026',
    description: 'Bonded double-faced jacket with a minimal collar and matte hardware. Water-resistant finish.',
    price: 895.0, discount_price: 695.0, is_new: false, is_featured: true, rating: 4.7, review_count: 98,
    images: [IMG('1591047139829-d91aecb6caea'), IMG('1551028719-00167b16eac5')],
    variants: mkVariants('double-faced-jacket', ['Black', 'Navy'], { Black: 14, Navy: 3 }),
  },
  {
    name: 'Silk Relaxed Shirt', slug: 'silk-relaxed-shirt', category: 'women', collection: 'spring-summer-2026',
    description: 'Sandwashed silk shirt with a relaxed body, mother-of-pearl buttons and a soft drape.',
    price: 725.0, discount_price: null, is_new: true, is_featured: true, rating: 4.9, review_count: 76,
    images: [IMG('1594633312681-425c7b97ccd1'), IMG('1581044777550-4cfa60707c03')],
    variants: mkVariants('silk-relaxed-shirt', ['Ivory', 'Blush'], { Ivory: 11, Blush: 2 }),
  },
  {
    name: 'Lightweight Knit', slug: 'lightweight-knit', category: 'men', collection: 'spring-summer-2026',
    description: 'Featherlight crew-neck knit in a breathable cotton-linen blend. Ribbed trims, regular fit.',
    price: 725.0, discount_price: null, is_new: false, is_featured: true, rating: 4.6, review_count: 64,
    images: [IMG('1617137968427-85924c800a22'), IMG('1603252109303-2751441dd157')],
    variants: mkVariants('lightweight-knit', ['Ecru', 'Sage'], { Ecru: 16, Sage: 8 }),
  },
  {
    name: 'Pleated Midi Dress', slug: 'pleated-midi-dress', category: 'women', collection: 'spring-summer-2026',
    description: 'Fluid pleated midi dress with adjustable straps and a softly defined waist.',
    price: 645.0, discount_price: 495.0, is_new: true, is_featured: false, rating: 4.7, review_count: 88,
    images: [IMG('1595777457583-95e059d581b8'), IMG('1572804013309-59a88b7e92f1')],
    variants: mkVariants('pleated-midi-dress', ['Terracotta', 'Black'], { Terracotta: 7, Black: 10 }),
  },
  {
    name: 'Straight-Leg Jeans', slug: 'straight-leg-jeans', category: 'women', collection: 'spring-summer-2026',
    description: 'High-rise straight-leg jeans in rigid Japanese denim. Five-pocket styling.',
    price: 325.0, discount_price: null, is_new: false, is_featured: false, rating: 4.5, review_count: 210,
    images: [IMG('1542272604-787c3835535d')],
    variants: mkVariants('straight-leg-jeans', ['Indigo', 'Washed Black'], { Indigo: 20, 'Washed Black': 6 }),
  },
  {
    name: 'Essential Cotton Tee', slug: 'essential-cotton-tee', category: 'men', collection: 'spring-summer-2026',
    description: 'Heavyweight organic cotton tee with a structured drape and ribbed collar.',
    price: 145.0, discount_price: null, is_new: false, is_featured: false, rating: 4.4, review_count: 342,
    images: [IMG('1521572163474-6864f9cf17ab'), IMG('1618354691373-d851c5c3a990')],
    variants: mkVariants('essential-cotton-tee', ['White', 'Black', 'Stone'], { White: 30, Black: 25, Stone: 18 }),
  },
  {
    name: 'Tailored Wool Blazer', slug: 'tailored-wool-blazer', category: 'men', collection: 'spring-summer-2026',
    description: 'Half-canvassed tailored blazer with notch lapels and a two-button closure.',
    price: 795.0, discount_price: null, is_new: true, is_featured: false, rating: 4.8, review_count: 57,
    images: [IMG('1594938298603-c8148c4dae35')],
    variants: mkVariants('tailored-wool-blazer', ['Charcoal', 'Navy'], { Charcoal: 5, Navy: 9 }),
  },
  {
    name: 'Leather Tote Bag', slug: 'leather-tote-bag', category: 'accessories', collection: 'spring-summer-2026',
    description: 'Full-grain leather tote with suede interior, magnetic closure and detachable pouch.',
    price: 895.0, discount_price: null, is_new: false, is_featured: true, rating: 4.9, review_count: 119,
    images: [IMG('1584917865442-de89df76afd3'), IMG('1548036328-c9fa89d128fa')],
    variants: [{ sku: 'LEATHER-TOTE-BAG-OS-TAN', size: 'One Size', colour: 'Tan', stock: 8, low_stock_threshold: 3 },
               { sku: 'LEATHER-TOTE-BAG-OS-BLK', size: 'One Size', colour: 'Black', stock: 5, low_stock_threshold: 3 }],
  },
  {
    name: 'Acetate Sunglasses', slug: 'acetate-sunglasses', category: 'accessories', collection: 'spring-summer-2026',
    description: 'Hand-polished Italian acetate frames with CR-39 lenses and full UV protection.',
    price: 245.0, discount_price: 195.0, is_new: true, is_featured: false, rating: 4.6, review_count: 73,
    images: [IMG('1572635196237-14b3f281503f'), IMG('1511499767150-a48a237f0083')],
    variants: [{ sku: 'ACETATE-SUNGLASSES-OS-TOR', size: 'One Size', colour: 'Tortoise', stock: 15, low_stock_threshold: 4 },
               { sku: 'ACETATE-SUNGLASSES-OS-BLK', size: 'One Size', colour: 'Black', stock: 12, low_stock_threshold: 4 }],
  },
  {
    name: 'Minimalist Watch 36mm', slug: 'minimalist-watch-36mm', category: 'accessories', collection: 'spring-summer-2026',
    description: 'Brushed steel case, sapphire glass and Italian leather strap. Japanese quartz movement.',
    price: 545.0, discount_price: null, is_new: false, is_featured: false, rating: 4.7, review_count: 91,
    images: [IMG('1523275335684-37898b6baf30')],
    variants: [{ sku: 'MINIMALIST-WATCH-36MM-OS-WHT', size: 'One Size', colour: 'White', stock: 6, low_stock_threshold: 3 },
               { sku: 'MINIMALIST-WATCH-36MM-OS-BLK', size: 'One Size', colour: 'Black', stock: 4, low_stock_threshold: 3 }],
  },
  {
    name: 'Leather Sneakers', slug: 'leather-sneakers', category: 'accessories', collection: 'spring-summer-2026',
    description: 'Low-top leather sneakers on a cushioned cup sole. Made in Portugal.',
    price: 395.0, discount_price: null, is_new: true, is_featured: false, rating: 4.5, review_count: 167,
    images: [IMG('1549298916-b41d501d3772'), IMG('1600185365483-26d7a4cc7519')],
    variants: ['UK 7', 'UK 8', 'UK 9', 'UK 10', 'UK 11'].map((s) => ({
      sku: `LEATHER-SNEAKERS-${s.replace(' ', '')}-WHT`, size: s, colour: 'White', stock: 10, low_stock_threshold: 4,
    })),
  },
];

const USERS = [
  { name: 'Store Admin', email: 'admin@mybrand.com', password: 'Admin123!', role: 'admin', phone: '+254700000000' },
  { name: 'Demo Customer', email: 'customer@mybrand.com', password: 'Customer123!', role: 'customer', phone: '+254700000001' },
];

const DEMO_ADDRESSES = [
  { email: 'customer@mybrand.com', label: 'Home', full_name: 'Demo Customer', street: '123 Kenyatta Avenue', city: 'Nairobi', state: 'Nairobi County', postal_code: '00100', country: 'Kenya', phone: '+254700000001', is_default: true },
];

module.exports = { CATEGORIES, COLLECTIONS, PRODUCTS, USERS, DEMO_ADDRESSES, IMG };
