'use strict';
/**
 * Admin controllers — every one of these runs behind requireAdmin middleware,
 * so only tokens whose JWT role === 'admin' reach this file.
 */
const catalog = require('../services/catalogService');
const orders = require('../services/orderService');
const admin = require('../services/adminService');
const { getRepo } = require('../db');
const { httpError } = require('../errors');
const { asyncHandler } = require('../middleware/errorHandler');
const { slugify } = require('../utils/helpers');

// ----------------------------------------------------------- dashboard
const dashboard = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await admin.dashboard() });
});

// ------------------------------------------------------------- products
const listProducts = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await catalog.listProductsAdmin(req.query) });
});
const getProduct = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { product: await catalog.getProductAdmin(req.params.id) } });
});
const createProduct = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: { product: await catalog.createProduct(req.body) } });
});
const updateProduct = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { product: await catalog.updateProduct(req.params.id, req.body) } });
});
const setProductStatus = asyncHandler(async (req, res) => {
  const { is_active } = req.body;
  if (is_active === undefined) throw httpError(400, 'is_active is required.');
  res.json({ success: true, data: { product: await catalog.setProductStatus(req.params.id, !!is_active) } });
});
const deleteProduct = asyncHandler(async (req, res) => {
  await catalog.deleteProduct(req.params.id);
  res.json({ success: true, data: { message: 'Product deleted.' } });
});

// ------------------------------------------------------ images & variants
const uploadImage = asyncHandler(async (req, res) => {
  // Path A: multipart upload (multer saved the file under public/uploads/)
  if (req.file) {
    const url = `/uploads/${req.file.filename}`;
    const image = await catalog.addProductImage(req.params.id, { url, alt_text: req.body.alt_text });
    return res.status(201).json({ success: true, data: { image, product: await catalog.getProductAdmin(req.params.id) } });
  }
  // Path B: external URL pasted by the admin
  const { url, alt_text, is_primary } = req.body;
  if (!url) throw httpError(400, 'Provide a file or an image URL.');
  const image = await catalog.addProductImage(req.params.id, { url, alt_text, is_primary });
  res.status(201).json({ success: true, data: { image, product: await catalog.getProductAdmin(req.params.id) } });
});
const deleteImage = asyncHandler(async (req, res) => {
  await catalog.deleteProductImage(req.params.id);
  res.json({ success: true, data: { message: 'Image removed.' } });
});
const addVariant = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: { variant: await catalog.addVariant(req.params.id, req.body) } });
});
const updateVariant = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { variant: await catalog.updateVariant(req.params.id, req.body) } });
});
const deleteVariant = asyncHandler(async (req, res) => {
  await catalog.deleteVariant(req.params.id);
  res.json({ success: true, data: { message: 'Variant deleted.' } });
});

// -------------------------------------------- categories & collections
const listCategories = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { categories: await catalog.listCategories() } });
});
const createCategory = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: { category: await catalog.createCategory(req.body) } });
});
const updateCategory = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { category: await catalog.updateCategory(req.params.id, req.body) } });
});
const deleteCategory = asyncHandler(async (req, res) => {
  await catalog.deleteCategory(req.params.id);
  res.json({ success: true, data: { message: 'Category deleted. Products are kept (uncategorised).' } });
});
const listCollections = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { collections: await catalog.listCollections() } });
});
const createCollection = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: { collection: await catalog.createCollection(req.body) } });
});
const updateCollection = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { collection: await catalog.updateCollection(req.params.id, req.body) } });
});
const deleteCollection = asyncHandler(async (req, res) => {
  await catalog.deleteCollection(req.params.id);
  res.json({ success: true, data: { message: 'Collection deleted.' } });
});

// --------------------------------------------------------------- orders
const listOrders = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await orders.listAdmin(req.query) });
});
const getOrder = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { order: await orders.detailAdmin(req.params.id) } });
});
const updateOrderStatus = asyncHandler(async (req, res) => {
  const { status } = req.body;
  if (!status) throw httpError(400, 'status is required.');
  const order = await orders.updateStatus(req.params.id, status, req.user.id);
  res.json({ success: true, data: { order } });
});

// ------------------------------------------------------------ customers
const listCustomers = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await admin.listCustomers(req.query) });
});
const getCustomer = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { customer: await admin.customerDetail(req.params.id) } });
});
const setCustomerStatus = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { customer: await admin.setCustomerStatus(req.params.id, req.body.status) } });
});

// ------------------------------------------------------------ inventory
const listInventory = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await admin.listInventory(req.query) });
});
const adjustInventory = asyncHandler(async (req, res) => {
  const variant = await admin.adjustInventory(req.params.id, req.body, req.user.id);
  res.json({ success: true, data: { variant } });
});
const listMovements = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await admin.movements(req.query) });
});

// -------------------------------------------------------------- reports
const reports = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await admin.reports() });
});

module.exports = {
  dashboard,
  listProducts, getProduct, createProduct, updateProduct, setProductStatus, deleteProduct,
  uploadImage, deleteImage, addVariant, updateVariant, deleteVariant,
  listCategories, createCategory, updateCategory, deleteCategory,
  listCollections, createCollection, updateCollection, deleteCollection,
  listOrders, getOrder, updateOrderStatus,
  listCustomers, getCustomer, setCustomerStatus,
  listInventory, adjustInventory, listMovements,
  reports,
};
