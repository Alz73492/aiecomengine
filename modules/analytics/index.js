/**
 * modules/analytics/index.js
 *
 * Barrel export for the analytics module.
 */

'use strict';

const { getRevenueLast30Days, getTopProducts, getConversionMetrics } = require('./shopifyAnalytics');
const { generateReport } = require('./reportGenerator');

module.exports = { getRevenueLast30Days, getTopProducts, getConversionMetrics, generateReport };
