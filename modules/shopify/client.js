/**
 * modules/shopify/client.js
 *
 * Axios-based Shopify REST API client with:
 *   - Correct base URL and API version from config
 *   - X-Shopify-Access-Token authentication
 *   - Automatic retry (3 attempts, exponential backoff) on 5xx errors
 *   - 429 rate-limit handling: honours Retry-After header
 *   - Request/response logging at debug level
 */

'use strict';

const axios = require('axios');
const config = require('../../config');
const logger = require('../../utils/logger');

const MAX_RETRIES = 3;
const BASE_DELAY_MS = 1000; // Starting backoff for 5xx errors

/**
 * Sleep for `ms` milliseconds.
 * @param {number} ms
 */
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Build and return an axios instance configured for this store.
 * Throws if Shopify credentials are not set (and not in mock mode).
 */
function createShopifyClient() {
  if (!config.shopify.storeDomain || !config.shopify.accessToken) {
    if (config.useMockData) {
      // In mock mode we return a dummy client — callers check useMockData before calling
      return null;
    }
    throw new Error(
      'Shopify credentials missing. Set SHOPIFY_STORE_DOMAIN and SHOPIFY_ACCESS_TOKEN, ' +
      'or set USE_MOCK_DATA=true to skip Shopify API calls.'
    );
  }

  const baseURL = `https://${config.shopify.storeDomain}/admin/api/${config.shopify.apiVersion}`;

  const client = axios.create({
    baseURL,
    headers: {
      'X-Shopify-Access-Token': config.shopify.accessToken,
      'Content-Type': 'application/json',
    },
    timeout: 30000,
  });

  // ── Request interceptor (logging) ──────────────────────────────────────────
  client.interceptors.request.use(req => {
    logger.debug(`[shopifyClient] → ${req.method?.toUpperCase()} ${req.baseURL}${req.url}`);
    return req;
  });

  // ── Response interceptor (logging) ─────────────────────────────────────────
  client.interceptors.response.use(
    res => {
      logger.debug(`[shopifyClient] ← ${res.status} ${res.config.url}`);
      return res;
    },
    err => Promise.reject(err)
  );

  return client;
}

// Singleton client — created once and reused
let _client = null;
function getClient() {
  if (!_client) _client = createShopifyClient();
  return _client;
}

/**
 * Make a Shopify API request with automatic retry and rate-limit handling.
 *
 * @param {string} method   HTTP method (get, post, put, delete)
 * @param {string} endpoint e.g. '/products.json'
 * @param {object} [data]   Request body for POST/PUT
 * @param {object} [params] Query string params for GET
 * @returns {Promise<object>} Response data (unwrapped from axios)
 */
async function shopifyRequest(method, endpoint, data = null, params = {}) {
  const client = getClient();

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const response = await client.request({
        method,
        url: endpoint,
        data: data || undefined,
        params,
      });
      return response.data;
    } catch (err) {
      const status = err.response?.status;

      // 429 — rate limited: honour Retry-After header
      if (status === 429) {
        const retryAfter = parseInt(err.response.headers['retry-after'] || '2', 10) * 1000;
        logger.warn(`[shopifyClient] Rate limited. Waiting ${retryAfter}ms before retry…`);
        await sleep(retryAfter);
        continue;
      }

      // 5xx — server error: exponential backoff
      if (status >= 500 && attempt < MAX_RETRIES) {
        const delay = BASE_DELAY_MS * Math.pow(2, attempt - 1);
        logger.warn(`[shopifyClient] ${status} error on attempt ${attempt}. Retrying in ${delay}ms…`);
        await sleep(delay);
        continue;
      }

      // 4xx client error or exhausted retries — rethrow
      const msg = err.response?.data?.errors || err.message;
      logger.error(`[shopifyClient] Request failed: ${method.toUpperCase()} ${endpoint} — ${JSON.stringify(msg)}`);
      throw err;
    }
  }
}

module.exports = { shopifyRequest, getClient };
