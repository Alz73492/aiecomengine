/**
 * pipelines/reportPipeline.js
 *
 * Report pipeline:
 *   1. Pull analytics (revenue, top products, conversion)
 *   2. Load today's products and content from outputs/
 *   3. Generate daily Markdown report
 *   4. Save to outputs/reports/report-YYYY-MM-DD.md
 *   5. Return report path + analytics summary
 *
 * Can be run standalone: node pipelines/reportPipeline.js
 */

'use strict';

require('dotenv').config();

const path = require('path');
const config = require('../config');
const logger = require('../utils/logger');
const { readJSON, today } = require('../utils/fileWriter');
const { getRevenueLast30Days, getTopProducts, getConversionMetrics, generateReport } = require('../modules/analytics');

/**
 * Load today's pipeline outputs for inclusion in the report.
 * Returns empty structures if files don't exist yet.
 */
async function loadTodaysOutputs() {
  const productsFile = path.join(config.outputs.productsDir, `products-${today()}.json`);
  const contentFile = path.join(config.outputs.contentDir, `content-${today()}.json`);

  const [productsData, contentData] = await Promise.all([
    readJSON(productsFile),
    readJSON(contentFile),
  ]);

  return {
    productsAdded: productsData?.products || [],
    contentGenerated: contentData?.socialContent || [],
  };
}

/**
 * Run the full report pipeline.
 * @returns {Promise<{ reportPath: string, analytics: object }>}
 */
async function runReportPipeline() {
  const startTime = Date.now();
  logger.info('═══════════════════════════════════════════');
  logger.info('  REPORT PIPELINE — START');
  logger.info('═══════════════════════════════════════════');

  // ── Step 1: Fetch analytics ────────────────────────────────────────────────
  logger.info('[reportPipeline] Step 1/3: Fetching analytics…');
  let analytics;
  try {
    const [revenue, topProducts, conversion] = await Promise.all([
      getRevenueLast30Days(),
      getTopProducts(5),
      getConversionMetrics(),
    ]);
    analytics = { revenue, topProducts, conversion };
    logger.info(`[reportPipeline] ✓ Analytics fetched — Revenue: $${revenue.totalRevenue}, Orders: ${revenue.orderCount}`);
  } catch (err) {
    logger.error(`[reportPipeline] Analytics fetch failed: ${err.message}`);
    analytics = {
      revenue: { totalRevenue: 0, orderCount: 0, averageOrderValue: 0, currency: 'USD' },
      topProducts: [],
      conversion: { sessions: 0, orders: 0, conversionRate: 0 },
    };
  }

  // ── Step 2: Load today's pipeline outputs ─────────────────────────────────
  logger.info('[reportPipeline] Step 2/3: Loading today\'s pipeline outputs…');
  const { productsAdded, contentGenerated } = await loadTodaysOutputs();
  logger.info(`[reportPipeline] ✓ Found ${productsAdded.length} products, ${contentGenerated.length} content items`);

  // ── Step 3: Generate report ────────────────────────────────────────────────
  logger.info('[reportPipeline] Step 3/3: Generating report…');
  let reportPath;
  try {
    reportPath = await generateReport({ analytics, productsAdded, contentGenerated });
    logger.info(`[reportPipeline] ✓ Report saved: ${reportPath}`);
  } catch (err) {
    logger.error(`[reportPipeline] Report generation failed: ${err.message}`);
    reportPath = null;
  }

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  logger.info(`[reportPipeline] ✅ Complete in ${elapsed}s`);
  logger.info('═══════════════════════════════════════════');

  return { reportPath, analytics };
}

module.exports = { runReportPipeline };

// Standalone execution
if (require.main === module) {
  runReportPipeline()
    .then(({ reportPath, analytics }) => {
      console.log(`\n✅ Report Pipeline Complete`);
      console.log(`   Report: ${reportPath}`);
      console.log(`   Revenue (30d): $${analytics.revenue.totalRevenue}`);
    })
    .catch(err => {
      logger.error(`[reportPipeline] Fatal: ${err.message}`);
      process.exit(1);
    });
}
