/**
 * modules/shopify/collections.js
 *
 * Shopify custom collection operations. Used to automatically organise
 * newly created products into category collections (e.g. "Fitness Gear",
 * "Home Decor"). Creates a collection if it doesn't already exist.
 */

'use strict';

const config = require('../../config');
const logger = require('../../utils/logger');
const { shopifyRequest } = require('./client');

// In-process cache to avoid hitting the API for every product
const collectionCache = {};

/**
 * Fetch all custom collections (paginated at 250).
 * @returns {Promise<Array>}
 */
async function getCollections() {
  if (config.useMockData || !config.shopify.accessToken) {
    return { custom_collections: [] };
  }
  return shopifyRequest('get', '/custom_collections.json', null, { limit: 250 });
}

/**
 * Find or create a collection by title.
 * Returns the collection object (with at minimum an `id` field).
 *
 * @param {string} title  Human-readable collection title e.g. "Fitness Gear"
 * @returns {Promise<object>}
 */
async function findOrCreateCollection(title) {
  if (config.useMockData || !config.shopify.accessToken) {
    logger.info(`[collections] MOCK findOrCreateCollection — "${title}"`);
    return { id: 9000 + Object.keys(collectionCache).length, title };
  }

  // Check in-process cache first
  if (collectionCache[title]) {
    return collectionCache[title];
  }

  const { custom_collections } = await getCollections();
  const existing = custom_collections.find(c => c.title.toLowerCase() === title.toLowerCase());

  if (existing) {
    collectionCache[title] = existing;
    return existing;
  }

  logger.info(`[collections] Creating new collection: "${title}"`);
  const result = await shopifyRequest('post', '/custom_collections.json', {
    custom_collection: { title, published: true },
  });
  const created = result.custom_collection;
  collectionCache[title] = created;
  return created;
}

/**
 * Add a product to a collection (Shopify "collect" resource).
 * @param {number} productId
 * @param {number} collectionId
 * @returns {Promise<object>}
 */
async function addProductToCollection(productId, collectionId) {
  if (config.useMockData || !config.shopify.accessToken) {
    logger.info(`[collections] MOCK addProductToCollection — product=${productId} collection=${collectionId}`);
    return { collect: { id: Date.now(), product_id: productId, collection_id: collectionId } };
  }
  return shopifyRequest('post', '/collects.json', {
    collect: { product_id: productId, collection_id: collectionId },
  });
}

module.exports = { getCollections, findOrCreateCollection, addProductToCollection };
