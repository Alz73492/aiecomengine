/**
 * modules/shopify/index.js
 *
 * Barrel export for the Shopify module — import from here instead of
 * individual files so internal organisation can change without breaking callers.
 */

'use strict';

const products = require('./products');
const collections = require('./collections');

module.exports = { ...products, ...collections };
