'use strict';
const newsletter = require('../services/newsletterService');
const { asyncHandler } = require('../middleware/errorHandler');

const subscribe = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await newsletter.subscribe(req.body.email) });
});

module.exports = { subscribe };
