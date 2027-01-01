'use strict';
/** Public + customer routes (storefront). Mounted at /api by routes/index.js */
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const auth = require('../controllers/authController');
const shop = require('../controllers/shopController');
const checkout = require('../controllers/checkoutController');
const newsletter = require('../controllers/newsletterController');

const router = express.Router();

// ------------------------------------------------------------- auth
// Customers have no accounts. These routes are only for the admin panel sign-in.
router.post('/auth/login', validate({ email: ['required', 'email'], password: 'required' }), auth.login);
router.post('/auth/logout', auth.logout);
router.get('/auth/me', requireAuth, auth.me);

// ------------------------------------------------------------ newsletter
router.post('/newsletter', validate({ email: ['required', 'email', { max: 190 }] }), newsletter.subscribe);

// --------------------------------------------------------- catalogue
router.get('/categories', shop.listCategories);
router.get('/collections', shop.listCollections);
router.get('/products', shop.listProducts);
router.get('/products/:slug', shop.getProduct);

// --------------------------------------------------------------- bag
router.get('/cart', shop.getCart);
router.post('/cart/items', validate({ variantId: ['required', 'integer', 'positive'], qty: ['integer', { min: 1 }, { max: 10 }] }), shop.addCartItem);
router.patch('/cart/items/:variantId', validate({ qty: ['integer', { min: 0 }, { max: 10 }] }), shop.updateCartItem);
router.delete('/cart/items/:variantId', shop.removeCartItem);

// ----------------------------------------------------------- checkout
// Guest checkout: no login. Name + phone required; everything else optional (see checkoutService).
router.get('/checkout/summary', checkout.summary);
router.post('/checkout', checkout.placeOrder);

// ------------------------------------------------------- order tracking
router.get('/orders/track', checkout.trackOrder); // guest lookup: ?orderNumber=&phone=

module.exports = router;
