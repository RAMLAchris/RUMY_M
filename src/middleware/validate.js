'use strict';
const { httpError } = require('../errors');
const { validEmail } = require('../utils/helpers');

/**
 * Declarative body validation. `schema` = { field: rule | [rule, message] }
 * Rules: 'required' | 'email' | 'string' | 'number' | 'integer' | 'positive' |
 *        'array' | 'object' | { max: n } | { min: n } | { oneOf: [...] } | { regex }
 * On failure throws 400 with `details: { field: message }`.
 */
function validate(schema) {
  return (req, res, next) => {
    const body = req.body || {};
    const errors = {};
    for (const [field, ruleRaw] of Object.entries(schema)) {
      const rules = Array.isArray(ruleRaw) ? ruleRaw : [ruleRaw];
      const value = body[field];
      for (const rule of rules) {
        const msg = applyRule(field, value, rule, body);
        if (msg) { errors[field] = msg; break; }
      }
    }
    if (Object.keys(errors).length) return next(httpError(400, 'Validation failed.', errors));
    next();
  };
}

function applyRule(field, value, rule, body) {
  const isRequired = rule === 'required' || (Array.isArray(rule) && false);
  const r = typeof rule === 'object' ? rule : rule;
  if (r === 'required') {
    if (value === undefined || value === null || String(value).trim() === '') return `${field} is required.`;
    return null;
  }
  if (value === undefined || value === null || value === '') return null; // optional rules skip empties

  if (r === 'email' && !validEmail(value)) return `${field} must be a valid email.`;
  if (r === 'string' && typeof value !== 'string') return `${field} must be text.`;
  if (r === 'number' && typeof value !== 'number') return `${field} must be a number.`;
  if (r === 'integer' && !Number.isInteger(value)) return `${field} must be a whole number.`;
  if (r === 'positive' && !(Number(value) > 0)) return `${field} must be greater than 0.`;
  if (r === 'array' && !Array.isArray(value)) return `${field} must be a list.`;
  if (r === 'object' && (typeof value !== 'object' || Array.isArray(value))) return `${field} must be an object.`;
  if (typeof r === 'object') {
    if (r.max !== undefined && Array.isArray(value) && value.length > r.max) return `${field} allows at most ${r.max} items.`;
    if (r.max !== undefined && typeof value === 'string' && value.length > r.max) return `${field} must be at most ${r.max} characters.`;
    if (r.max !== undefined && typeof value === 'number' && value > r.max) return `${field} must be at most ${r.max}.`;
    if (r.min !== undefined && typeof value === 'number' && value < r.min) return `${field} must be at least ${r.min}.`;
    if (r.oneOf && !r.oneOf.includes(value)) return `${field} must be one of: ${r.oneOf.join(', ')}.`;
    if (r.regex && !r.regex.test(String(value))) return `${field} format is invalid.`;
  }
  return null;
}

module.exports = { validate };
