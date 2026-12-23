'use strict';
/**
 * Admin API routes. The ONLY entry gate is requireAdmin — every router line
 * below is unreachable for customers and anonymous visitors.
 */
const express = require('express');
const path = require('path');
const multer = require('multer');
const { requireAdmin } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const ctrl = require('../controllers/adminController');

const router = express.Router();
router.use(requireAdmin); // ← role-based access control for the whole panel

// Image uploads → public/uploads (served statically by Express)
const upload = multer({
  storage: multer.diskStorage({
    destination: path.join(__dirname, '..', '..', 'public', 'uploads'),
    filename: (req, file, cb) => {
      const safe = String(file.originalname).replace(/[^a-zA-Z0-9._-]/g, '_').slice(-60);
      cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safe}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => (/^image\/(png|jpe?g|webp|gif|avif)$/.test(file.mimetype) ? cb(null, true) : cb(new Error('Only image files are allowed.'))),
});

// ------------------------------------------------------------ dashboard
router.get('/dashboard', ctrl.dashboard);
router.get('/reports', ctrl.reports);

// ------------------------------------------------------------- products
router.get('/products', ctrl.listProducts);
router.post('/products', validate({
  name: ['required', { max: 200 }], price: ['required', 'positive'],
  variants: 'array',
}), ctrl.createProduct);
router.get('/products/:id', ctrl.getProduct);
router.put('/products/:id', ctrl.updateProduct);
router.patch('/products/:id/status', validate({ is_active: 'required' }), ctrl.setProductStatus);
router.delete('/products/:id', ctrl.deleteProduct);

router.post('/products/:id/images', (req, res, next) => {
  // Hosted (serverless) filesystems are read-only — turn multer write errors
  // into a clear, actionable message instead of a generic 500.
  upload.single('image')(req, res, (err) => {
    if (err) {
      return next(Object.assign(err, {
        status: 503,
        message: 'Image upload is unavailable in this environment. Edit the product and paste an image URL instead.',
      }));
    }
    next();
  });
}, ctrl.uploadImage);
router.delete('/images/:id', ctrl.deleteImage);

router.post('/products/:id/variants', validate({
  size: ['required', { max: 20 }], colour: ['required', { max: 60 }], stock: ['required', 'integer', { min: 0 }],
}), ctrl.addVariant);
router.put('/variants/:id', ctrl.updateVariant);
router.delete('/variants/:id', ctrl.deleteVariant);

// ------------------------------------------- categories & collections
router.get('/categories', ctrl.listCategories);
router.post('/categories', validate({ name: ['required', { max: 120 }] }), ctrl.createCategory);
router.put('/categories/:id', ctrl.updateCategory);
router.delete('/categories/:id', ctrl.deleteCategory);

router.get('/collections', ctrl.listCollections);
router.post('/collections', validate({ name: ['required', { max: 120 }] }), ctrl.createCollection);
router.put('/collections/:id', ctrl.updateCollection);
router.delete('/collections/:id', ctrl.deleteCollection);

// --------------------------------------------------------------- orders
router.get('/orders', ctrl.listOrders);
router.get('/orders/:id', ctrl.getOrder);
router.patch('/orders/:id/status', validate({ status: ['required', { oneOf: ['pending', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded'] }] }), ctrl.updateOrderStatus);

// ------------------------------------------------------------ customers
router.get('/customers', ctrl.listCustomers);
router.get('/customers/:id', ctrl.getCustomer);
router.patch('/customers/:id/status', validate({ status: ['required', { oneOf: ['active', 'disabled'] }] }), ctrl.setCustomerStatus);

// ------------------------------------------------------------ inventory
router.get('/inventory', ctrl.listInventory);
router.get('/inventory/movements', ctrl.listMovements);
router.patch('/inventory/:id', ctrl.adjustInventory);

module.exports = router;
