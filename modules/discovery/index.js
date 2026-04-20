/**
 * modules/discovery/index.js
 *
 * Discovery engine entry point. Orchestrates trend fetching and product
 * scoring into a single `runDiscovery()` call used by the product pipeline.
 * Can also be run standalone: `node modules/discovery/index.js`
 */

'use strict';

require('dotenv').config();

const { fetchTrends } = require('./trendFetcher');
const { scoreProducts } = require('./productScorer');
const logger = require('../../utils/logger');

/**
 * Run the full discovery pipeline and return the top-scored products.
 * @returns {Promise<Array>} Scored and ranked product objects
 */
async function runDiscovery() {
  logger.info('[discovery] Starting product discovery…');
  const trends = await fetchTrends();
  const topProducts = scoreProducts(trends);
  logger.info(`[discovery] Discovery complete — ${topProducts.length} products selected`);
  return topProducts;
}

module.exports = { runDiscovery };

// Standalone execution
if (require.main === module) {
  runDiscovery()
    .then(products => {
      console.log('\n=== TOP PRODUCTS ===');
      products.forEach((p, i) => {
        console.log(`${i + 1}. [${p.composite_score}] ${p.keyword} (${p.category})`);
      });
    })
    .catch(err => {
      logger.error(`[discovery] Fatal error: ${err.message}`);
      process.exit(1);
    });
}
