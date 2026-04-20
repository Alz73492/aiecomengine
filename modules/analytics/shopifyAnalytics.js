/**
 * modules/analytics/shopifyAnalytics.js
 *
 * Pulls key performance data from Shopify's Orders and Products APIs.
 * In mock mode returns realistic synthetic data that mirrors what a real
 * early-stage store might see.
 *
 * Functions:
 *   getRevenueLast30Days()  — total revenue + order count for the period
 *   getTopProducts(limit)   — best selling by quantity
 *   getConversionMetrics()  — orders vs sessions (mocked when no GA)
 */

'use strict';

const dayjs = require('dayjs');
const config = require('../../config');
const logger = require('../../utils/logger');
const { shopifyRequest } = require('../shopify/client');

// ── Mock data ─────────────────────────────────────────────────────────────────

const MOCK_ANALYTICS = {
  revenue: {
    period: 'last_30_days',
    totalRevenue: 14827.43,
    orderCount: 312,
    averageOrderValue: 47.52,
    currency: 'USD',
  },
  topProducts: [
    { id: 1001, title: 'Bamboo Yoga Mat — Eco Non-Slip', quantity_sold: 87, revenue: 4263.13 },
    { id: 1002, title: 'Resistance Band Set (5 Levels)', quantity_sold: 64, revenue: 1919.36 },
    { id: 1003, title: 'Self-Cleaning Cat Slicker Brush', quantity_sold: 58, revenue: 1507.42 },
    { id: 1004, title: 'LED Cloud Light — RGB Bedroom', quantity_sold: 43, revenue: 2149.57 },
    { id: 1005, title: 'Rattan Plant Stand 3-Tier Set', quantity_sold: 37, revenue: 1332.63 },
  ],
  conversion: {
    sessions: 8420,
    orders: 312,
    conversionRate: 3.71, // percentage
    source: 'mock', // flag that this isn't from GA
  },
};

// ── Live API helpers ──────────────────────────────────────────────────────────

/**
 * Pull orders created in the last 30 days and sum revenue.
 * @returns {Promise<object>}
 */
async function getRevenueLast30Days() {
  if (config.useMockData || !config.shopify.accessToken) {
    logger.info('[shopifyAnalytics] MOCK getRevenueLast30Days');
    return MOCK_ANALYTICS.revenue;
  }

  const createdAtMin = dayjs().subtract(30, 'day').toISOString();
  logger.info(`[shopifyAnalytics] Fetching orders since ${createdAtMin}…`);

  // Shopify paginates at 250; for a real store you'd need cursor pagination
  const data = await shopifyRequest('get', '/orders.json', null, {
    created_at_min: createdAtMin,
    status: 'any',
    limit: 250,
    fields: 'id,total_price,currency,financial_status',
  });

  const orders = data.orders || [];
  const paidOrders = orders.filter(o => o.financial_status === 'paid');
  const totalRevenue = paidOrders.reduce((sum, o) => sum + parseFloat(o.total_price || 0), 0);

  return {
    period: 'last_30_days',
    totalRevenue: Math.round(totalRevenue * 100) / 100,
    orderCount: paidOrders.length,
    averageOrderValue: paidOrders.length
      ? Math.round((totalRevenue / paidOrders.length) * 100) / 100
      : 0,
    currency: orders[0]?.currency || 'USD',
  };
}

/**
 * Get top-selling products by quantity over all time (or last 30 days via orders).
 * Shopify doesn't expose a direct "top products" endpoint, so we aggregate from orders.
 *
 * @param {number} [limit=5]
 * @returns {Promise<Array>}
 */
async function getTopProducts(limit = 5) {
  if (config.useMockData || !config.shopify.accessToken) {
    logger.info('[shopifyAnalytics] MOCK getTopProducts');
    return MOCK_ANALYTICS.topProducts.slice(0, limit);
  }

  const createdAtMin = dayjs().subtract(30, 'day').toISOString();
  const data = await shopifyRequest('get', '/orders.json', null, {
    created_at_min: createdAtMin,
    status: 'any',
    limit: 250,
    fields: 'line_items',
  });

  const orders = data.orders || [];

  // Aggregate quantity per product
  const productMap = {};
  for (const order of orders) {
    for (const item of order.line_items || []) {
      const id = item.product_id;
      if (!productMap[id]) {
        productMap[id] = { id, title: item.title, quantity_sold: 0, revenue: 0 };
      }
      productMap[id].quantity_sold += item.quantity;
      productMap[id].revenue += parseFloat(item.price || 0) * item.quantity;
    }
  }

  return Object.values(productMap)
    .sort((a, b) => b.quantity_sold - a.quantity_sold)
    .slice(0, limit)
    .map(p => ({ ...p, revenue: Math.round(p.revenue * 100) / 100 }));
}

/**
 * Return conversion metrics. Shopify doesn't expose sessions natively
 * without the Analytics API (Shopify Plus) — so we mock for now and note it.
 * @returns {Promise<object>}
 */
async function getConversionMetrics() {
  logger.info('[shopifyAnalytics] Conversion metrics — using mock (no GA/Analytics API configured)');
  return MOCK_ANALYTICS.conversion;
}

module.exports = { getRevenueLast30Days, getTopProducts, getConversionMetrics };
