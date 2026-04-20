/**
 * modules/shopify/products.js
 *
 * High-level Shopify product operations. Each function maps cleanly to one
 * Shopify REST endpoint. In mock mode, operations are logged and a mock
 * response is returned so the pipeline can run without live credentials.
 */

'use strict';

const config = require('../../config');
const logger = require('../../utils/logger');
const { shopifyRequest } = require('./client');

// ── Mock helpers ──────────────────────────────────────────────────────────────

let mockIdCounter = 1000;

function mockProductResponse(payload) {
  return {
    product: {
      id: ++mockIdCounter,
      title: payload.product?.title || 'Mock Product',
      status: payload.product?.status || 'draft',
      variants: [{ id: mockIdCounter * 10, price: payload.product?.variants?.[0]?.price || '29.99' }],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
  };
}

// ── Product builder ───────────────────────────────────────────────────────────

/**
 * Convert our internal generated-product format to the Shopify product payload.
 * See: https://shopify.dev/api/admin-rest/2024-01/resources/product
 *
 * @param {object} generatedProduct  Output from listingGenerator
 * @returns {object} Shopify-ready product payload
 */
function buildProductPayload(generatedProduct) {
  const {
    title,
    description,
    bullets = [],
    price = '29.99',
    tags = [],
    keyword = '',
    category = '',
  } = generatedProduct;

  // Build rich HTML body from description + bullets
  const bulletsHtml = bullets.length
    ? `<ul>${bullets.map(b => `<li>${b}</li>`).join('')}</ul>`
    : '';
  const bodyHtml = `<p>${(description || '').replace(/\n\n/g, '</p><p>')}</p>${bulletsHtml}`;

  return {
    product: {
      title: title || keyword,
      body_html: bodyHtml,
      vendor: 'AI Ecom Engine',
      product_type: category || 'General',
      status: 'draft',  // Always draft so a human reviews before publishing
      tags: tags.join(', '),
      variants: [
        {
          price: String(typeof price === 'number' ? price.toFixed(2) : price),
          inventory_management: 'shopify',
          inventory_policy: 'deny',
          fulfillment_service: 'manual',
          requires_shipping: true,
          taxable: true,
        },
      ],
      images: [],  // Images would be added in a separate enrichment step
    },
  };
}

// ── API operations ────────────────────────────────────────────────────────────

/**
 * Create a new product in Shopify.
 * @param {object} payload Shopify product payload (use buildProductPayload)
 * @returns {Promise<object>} Created product data
 */
async function createProduct(payload) {
  if (config.useMockData || !config.shopify.accessToken) {
    logger.info(`[shopify/products] MOCK createProduct — "${payload.product?.title}"`);
    return mockProductResponse(payload);
  }
  logger.info(`[shopify/products] Creating product: "${payload.product?.title}"`);
  return shopifyRequest('post', '/products.json', payload);
}

/**
 * Update an existing Shopify product.
 * @param {number|string} id  Shopify product ID
 * @param {object} payload    Partial product data to update
 * @returns {Promise<object>}
 */
async function updateProduct(id, payload) {
  if (config.useMockData || !config.shopify.accessToken) {
    logger.info(`[shopify/products] MOCK updateProduct — id=${id}`);
    return mockProductResponse({ product: { ...payload.product, id } });
  }
  logger.info(`[shopify/products] Updating product id=${id}`);
  return shopifyRequest('put', `/products/${id}.json`, payload);
}

/**
 * Fetch a list of products from Shopify.
 * @param {number} [limit=50]  Max number of products (Shopify max: 250)
 * @returns {Promise<Array>}
 */
async function getProducts(limit = config.shopify.fetchLimit) {
  if (config.useMockData || !config.shopify.accessToken) {
    logger.info(`[shopify/products] MOCK getProducts — returning empty array`);
    return { products: [] };
  }
  return shopifyRequest('get', '/products.json', null, { limit, status: 'any' });
}

/**
 * Delete a product from Shopify by ID.
 * @param {number|string} id  Shopify product ID
 * @returns {Promise<void>}
 */
async function deleteProduct(id) {
  if (config.useMockData || !config.shopify.accessToken) {
    logger.info(`[shopify/products] MOCK deleteProduct — id=${id}`);
    return;
  }
  logger.info(`[shopify/products] Deleting product id=${id}`);
  return shopifyRequest('delete', `/products/${id}.json`);
}

/**
 * Fetch ALL products created by the AI engine (vendor = 'AI Ecom Engine'),
 * then delete every one of them. Runs before each new batch is published
 * so the store never accumulates stale engine-generated products.
 *
 * @returns {Promise<number>} Count of products deleted
 */
async function deleteEngineProducts() {
  if (config.useMockData || !config.shopify.accessToken) {
    logger.info(`[shopify/products] MOCK deleteEngineProducts — skipping`);
    return 0;
  }

  logger.info('[shopify/products] Fetching existing AI-engine products to delete…');

  // Shopify allows filtering by vendor via tags; use limit=250 (max) to get all
  const data = await shopifyRequest('get', '/products.json', null, {
    limit: 250,
    vendor: 'AI Ecom Engine',
    status: 'any',
  });

  const products = data?.products || [];
  logger.info(`[shopify/products] Found ${products.length} AI-engine product(s) to delete`);

  let deleted = 0;
  for (const product of products) {
    try {
      await deleteProduct(product.id);
      deleted++;
      // Small delay to stay within Shopify rate limits (2 req/sec bucket)
      await new Promise(r => setTimeout(r, 600));
    } catch (err) {
      logger.warn(`[shopify/products] Could not delete product id=${product.id}: ${err.message}`);
    }
  }

  logger.info(`[shopify/products] Deleted ${deleted}/${products.length} AI-engine products`);
  return deleted;
}

module.exports = { createProduct, updateProduct, getProducts, buildProductPayload, deleteProduct, deleteEngineProducts };
