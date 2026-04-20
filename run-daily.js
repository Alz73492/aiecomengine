/**
 * run-daily.js
 *
 * Master daily automation orchestrator. Run once per day (cron, GitHub Action,
 * or manual) to execute the full AI ecommerce engine pipeline:
 *
 *   1. Product Pipeline  — discover trends → generate listings → publish to Shopify
 *   2. Content Pipeline  — generate social content + email flows → build schedule
 *   3. Report Pipeline   — pull analytics → build daily report
 *
 * Each pipeline is fault-isolated: one failure does not stop the others.
 * All outputs land in outputs/ as dated JSON and Markdown files.
 *
 * Usage:
 *   node run-daily.js                  # respects .env
 *   USE_MOCK_DATA=true node run-daily.js
 *   npm run daily
 */

'use strict';

require('dotenv').config();

const dayjs = require('dayjs');
const logger = require('./utils/logger');
const { runProductPipeline } = require('./pipelines/productPipeline');
const { runContentPipeline } = require('./pipelines/contentPipeline');
const { runReportPipeline } = require('./pipelines/reportPipeline');
const config = require('./config');

// ── Helpers ───────────────────────────────────────────────────────────────────

function banner(text) {
  const line = '═'.repeat(50);
  logger.info(line);
  logger.info(`  ${text}`);
  logger.info(line);
}

/**
 * Safely run a pipeline function. On error, logs and returns a fallback object
 * rather than crashing the master process.
 *
 * @param {string}   name      Display name for logging
 * @param {Function} fn        Async pipeline function
 * @returns {Promise<object>}  Pipeline result or error sentinel
 */
async function safeRun(name, fn) {
  const start = Date.now();
  try {
    logger.info(`\n▶  Starting ${name}…`);
    const result = await fn();
    const elapsed = ((Date.now() - start) / 1000).toFixed(1);
    logger.info(`✅ ${name} completed in ${elapsed}s`);
    return { success: true, result, elapsed };
  } catch (err) {
    const elapsed = ((Date.now() - start) / 1000).toFixed(1);
    logger.error(`❌ ${name} failed after ${elapsed}s: ${err.message}`);
    if (err.stack) logger.debug(err.stack);
    return { success: false, error: err.message, elapsed };
  }
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  const runStart = Date.now();
  const runDate = dayjs().format('YYYY-MM-DD HH:mm:ss');

  banner(`AI ECOM ENGINE — Daily Run`);
  logger.info(`  Date:      ${runDate}`);
  logger.info(`  Mock mode: ${config.useMockData ? 'ON (no API calls)' : 'OFF (live APIs)'}`);
  logger.info(`  Node:      ${process.version}`);
  logger.info('═'.repeat(50));

  // ── Pipeline 1: Products ───────────────────────────────────────────────────
  const productRun = await safeRun('Product Pipeline', runProductPipeline);
  const products = productRun.result?.products || [];

  // ── Pipeline 2: Content ────────────────────────────────────────────────────
  // Pass discovered products directly so content pipeline doesn't need to read file
  const contentRun = await safeRun('Content Pipeline', () =>
    runContentPipeline(products.length ? products : null)
  );
  const socialContent = contentRun.result?.socialContent || [];
  const emailFlows = contentRun.result?.emailFlows || { flows: [] };
  const schedule = contentRun.result?.schedule || { slots: [] };
  const videoAssets = contentRun.result?.videoAssets || { videos: [] };
  const distribution = contentRun.result?.distribution || { posts: [] };

  // ── Pipeline 3: Report ─────────────────────────────────────────────────────
  const reportRun = await safeRun('Report Pipeline', runReportPipeline);
  const reportPath = reportRun.result?.reportPath || null;
  const analytics = reportRun.result?.analytics || {};

  // ── Final summary ──────────────────────────────────────────────────────────
  const totalElapsed = ((Date.now() - runStart) / 1000).toFixed(1);

  banner('DAILY RUN COMPLETE');

  const summary = {
    runDate,
    totalElapsed: `${totalElapsed}s`,
    mockMode: config.useMockData,
    pipelines: {
      products: {
        status: productRun.success ? '✅ success' : '❌ failed',
        productsGenerated: products.length,
        elapsed: `${productRun.elapsed}s`,
      },
      content: {
        status: contentRun.success ? '✅ success' : '❌ failed',
        socialSetsGenerated: socialContent.length,
        emailFlowsGenerated: emailFlows.flows?.length || 0,
        scheduleSlots: schedule.slots?.length || 0,
        videoAssetsGenerated: videoAssets.videos?.filter(video => video.status === 'completed').length || 0,
        bufferPostsScheduled: distribution.posts?.filter(post => post.status === 'scheduled').length || 0,
        elapsed: `${contentRun.elapsed}s`,
      },
      report: {
        status: reportRun.success ? '✅ success' : '❌ failed',
        reportPath,
        elapsed: `${reportRun.elapsed}s`,
      },
    },
    analytics: analytics.revenue
      ? {
          revenue30d: `$${analytics.revenue.totalRevenue?.toLocaleString()}`,
          orders30d: analytics.revenue.orderCount,
          conversionRate: `${analytics.revenue?.conversionRate || analytics.conversion?.conversionRate || 0}%`,
        }
      : null,
  };

  // Console-friendly summary table
  console.log('\n');
  console.log('┌─────────────────────────────────────────────────────┐');
  console.log('│           AI ECOM ENGINE — DAILY SUMMARY            │');
  console.log('├─────────────────────────────────────────────────────┤');
  console.log(`│  Run date:           ${runDate.padEnd(30)}│`);
  console.log(`│  Total time:         ${totalElapsed.padEnd(30)}s│`);
  console.log(`│  Mock mode:          ${String(config.useMockData).padEnd(30)}│`);
  console.log('├─────────────────────────────────────────────────────┤');
  console.log(`│  Products generated: ${String(products.length).padEnd(30)}│`);
  console.log(`│  Social sets:        ${String(socialContent.length).padEnd(30)}│`);
  console.log(`│  Email flows:        ${String(emailFlows.flows?.length || 0).padEnd(30)}│`);
  console.log(`│  Schedule slots:     ${String(schedule.slots?.length || 0).padEnd(30)}│`);
  console.log(`│  Video assets:       ${String(videoAssets.videos?.filter(video => video.status === 'completed').length || 0).padEnd(30)}│`);
  console.log(`│  Buffer posts:       ${String(distribution.posts?.filter(post => post.status === 'scheduled').length || 0).padEnd(30)}│`);
  if (analytics.revenue) {
    console.log('├─────────────────────────────────────────────────────┤');
    console.log(`│  Revenue (30d):      $${String(analytics.revenue.totalRevenue?.toLocaleString() || 0).padEnd(29)}│`);
    console.log(`│  Orders (30d):       ${String(analytics.revenue.orderCount || 0).padEnd(30)}│`);
    console.log(`│  Conv. rate:         ${String((analytics.conversion?.conversionRate || 0) + '%').padEnd(30)}│`);
  }
  if (reportPath) {
    console.log('├─────────────────────────────────────────────────────┤');
    const shortPath = reportPath.replace(process.cwd() + '/', '');
    console.log(`│  Report:             ${shortPath.padEnd(30)}│`);
  }
  console.log('└─────────────────────────────────────────────────────┘');
  console.log('');

  // Exit with error code if ALL pipelines failed
  const anySuccess = productRun.success || contentRun.success || reportRun.success;
  if (!anySuccess) {
    logger.error('All pipelines failed. Check logs above for details.');
    process.exit(1);
  }
}

main().catch(err => {
  logger.error(`[run-daily] Unhandled fatal error: ${err.message}`);
  if (err.stack) logger.debug(err.stack);
  process.exit(1);
});
