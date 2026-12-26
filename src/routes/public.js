'use strict';
/** Public + customer routes (storefront). Mounted at /api by routes/index.js */
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const auth = require('../controllers/authController');
const account = require('../controllers/accountController');
const shop = require('../controllers/shopController');
const checkout = require('../controllers/checkoutController');
const newsletter = require('../controllers/newsletterController');

const router = express.Router();

// ------------------------------------------------------------- auth
router.post('/auth/register', validate({
  name: ['required', { max: 120 }], email: ['required', 'email'], password: ['required', { max: 100 }],
}), auth.register);
router.post('/auth/login', validate({ email: ['required', 'email'], password: 'required' }), auth.login);
router.post('/auth/open-session', auth.openSession); // open storefront — no sign-in page
router.post('/auth/logout', auth.logout);
router.get('/auth/me', requireAuth, auth.me);
router.put('/account/profile', requireAuth, validate({ name: [{ max: 120 }] }), auth.updateProfile);

// ----------------------------------------------------------- addresses
const addressRules = validate({
  full_name: ['required', { max: 120 }], street: ['required', { max: 255 }],
  city: ['required', { max: 120 }], state: [{ max: 120 }], postal_code: [{ max: 40 }],
  country: [{ max: 120 }], label: [{ max: 60 }], phone: [{ max: 40 }],
});
router.get('/addresses', requireAuth, account.list);
router.post('/addresses', requireAuth, addressRules, account.create);
router.put('/addresses/:id', requireAuth, addressRules, account.update);
router.delete('/addresses/:id', requireAuth, account.remove);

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

// ---------------------------------------------------------- wishlist
router.get('/wishlist', requireAuth, shop.getWishlist);
router.post('/wishlist/items', requireAuth, validate({ productId: ['required', 'integer', 'positive'] }), shop.addWishlistItem);
router.delete('/wishlist/items/:productId', requireAuth, shop.removeWishlistItem);

// ----------------------------------------------------------- checkout
router.get('/checkout/summary', requireAuth, checkout.summary);
router.post('/checkout', requireAuth, validate({
  addressId: ['required', 'integer', 'positive'],
  shippingMethod: [{ oneOf: ['standard', 'express'] }],
}), checkout.placeOrder);

// ------------------------------------------------------- order tracking
router.get('/orders/track', checkout.trackOrder); // guest lookup: ?orderNumber=&email=
router.get('/orders/my', requireAuth, checkout.listMyOrders);
router.get('/orders/my/:id', requireAuth, checkout.myOrderDetail);

module.exports = router;
