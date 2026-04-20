/**
 * pipelines/contentPipeline.js
 *
 * Content pipeline:
 *   1. Load today's products from outputs/products/products-YYYY-MM-DD.json
 *      (falls back to mock products if file not found)
 *   2. Generate social content (TikTok, Instagram, ad hooks) for each product
 *   3. Generate email automation flows (once per run)
 *   4. Build posting schedule
 *   5. Generate TikTok video assets (optional)
 *   6. Sync publishable posts to Buffer (optional)
 *   7. Save everything to outputs/content/content-YYYY-MM-DD.json
 *   8. Return content data for report pipeline
 *
 * Can be run standalone: node pipelines/contentPipeline.js
 */

'use strict';

require('dotenv').config();

const path = require('path');
const config = require('../config');
const logger = require('../utils/logger');
const { writeJSON, readJSON, today } = require('../utils/fileWriter');
const { generateSocialBatch } = require('../modules/content/socialGenerator');
const { generateEmailFlows } = require('../modules/content/emailGenerator');
const { generateVideosForSchedule } = require('../modules/content/videoGenerator');
const { publishScheduleToBuffer } = require('../modules/content/bufferPublisher');
const { buildContentSchedule } = require('../modules/scheduler/contentSchedule');

// Fallback mock products if no product pipeline output exists
const MOCK_PRODUCTS = [
  { keyword: 'bamboo yoga mat eco', category: 'fitness gear', title: 'Premium Bamboo Yoga Mat — Non-Slip, Eco-Friendly, 6mm', description: 'Top-rated eco yoga mat', bullets: ['Non-slip surface', 'Eco certified', '6mm cushioning', 'Alignment lines', 'Carry strap included'], price: 49.99, tags: ['yoga', 'fitness', 'eco'] },
  { keyword: 'self cleaning cat brush', category: 'pet accessories', title: 'Self-Cleaning Cat Slicker Brush — One-Click Hair Removal', description: 'Grooming tool for cats', bullets: ['One-click clean', 'Stainless pins', 'Ergonomic handle', 'Reduces shedding 95%', 'Works on all coats'], price: 24.99, tags: ['cat', 'grooming', 'pet'] },
  { keyword: 'LED cloud light bedroom', category: 'home decor', title: 'LED Cloud Night Light — RGB Colour Changing Bedroom Lamp', description: 'Aesthetic bedroom cloud light', bullets: ['16M RGB colours', 'Remote control', 'USB powered', 'Kids safe', 'Handcrafted shape'], price: 39.99, tags: ['LED', 'bedroom', 'decor'] },
];

/**
 * Load today's products from product pipeline output, or use mock fallback.
 * @returns {Promise<Array>}
 */
async function loadTodaysProducts() {
  const productsFile = path.join(config.outputs.productsDir, `products-${today()}.json`);
  const data = await readJSON(productsFile);

  if (data && data.products && data.products.length) {
    logger.info(`[contentPipeline] Loaded ${data.products.length} products from ${productsFile}`);
    return data.products;
  }

  logger.warn('[contentPipeline] No product pipeline output found — using mock products');
  return MOCK_PRODUCTS;
}

/**
 * Run the full content pipeline.
 * @param {Array} [productsOverride]  Optional: skip file load and use these products
 * @returns {Promise<{ socialContent: Array, emailFlows: object, schedule: object, videoAssets: object, distribution: object }>}
 */
async function runContentPipeline(productsOverride = null) {
  const startTime = Date.now();
  logger.info('═══════════════════════════════════════════');
  logger.info('  CONTENT PIPELINE — START');
  logger.info('═══════════════════════════════════════════');

  // ── Step 1: Load products ──────────────────────────────────────────────────
  logger.info('[contentPipeline] Step 1/6: Loading products…');
  const products = productsOverride || await loadTodaysProducts();
  const batchProducts = products.slice(0, config.pipeline.socialBatchSize);

  // ── Step 2: Generate social content ───────────────────────────────────────
  logger.info(`[contentPipeline] Step 2/6: Generating social content for ${batchProducts.length} products…`);
  let socialContent = [];
  try {
    socialContent = await generateSocialBatch(batchProducts);
    logger.info(`[contentPipeline] ✓ Social content generated for ${socialContent.length} products`);
  } catch (err) {
    logger.error(`[contentPipeline] Social generation failed: ${err.message}`);
  }

  // ── Step 3: Generate email flows ──────────────────────────────────────────
  logger.info('[contentPipeline] Step 3/6: Generating email automation flows…');
  let emailFlows = { flows: [] };
  try {
    emailFlows = await generateEmailFlows({
      storeName: 'AI Ecom Store',
      topProducts: batchProducts,
    });
    logger.info(`[contentPipeline] ✓ Email flows generated (${emailFlows.flows?.length || 0} flows)`);
  } catch (err) {
    logger.error(`[contentPipeline] Email generation failed: ${err.message}`);
  }

  // ── Step 4: Build posting schedule ────────────────────────────────────────
  logger.info('[contentPipeline] Step 4/6: Building content schedule…');
  const schedule = buildContentSchedule(socialContent);

  // ── Step 5: Generate video assets for TikTok ───────────────────────────────
  logger.info('[contentPipeline] Step 5/6: Generating TikTok video assets…');
  let videoAssets = {
    enabled: false,
    skipped: true,
    reason: 'Video generation did not run',
    videos: [],
  };
  try {
    videoAssets = await generateVideosForSchedule(schedule, batchProducts);
    if (videoAssets.skipped) {
      logger.warn(`[contentPipeline] Video generation skipped: ${videoAssets.reason}`);
    } else {
      const completedCount = videoAssets.videos.filter(video => video.status === 'completed').length;
      const failedCount = videoAssets.videos.filter(video => video.status === 'failed').length;
      logger.info(`[contentPipeline] ✓ Video generation complete (${completedCount} completed, ${failedCount} failed)`);
    }
  } catch (err) {
    videoAssets = {
      enabled: true,
      skipped: false,
      reason: null,
      videos: [],
      error: err.message,
    };
    logger.error(`[contentPipeline] Video generation failed: ${err.message}`);
  }

  // ── Step 6: Publish schedule to Buffer ─────────────────────────────────────
  logger.info('[contentPipeline] Step 6/6: Syncing scheduled posts to Buffer…');
  let distribution = {
    enabled: false,
    skipped: true,
    reason: 'Buffer sync did not run',
    channels: [],
    posts: [],
  };
  try {
    distribution = await publishScheduleToBuffer(schedule);
    if (distribution.skipped) {
      logger.warn(`[contentPipeline] Buffer sync skipped: ${distribution.reason}`);
    } else {
      const scheduledCount = distribution.posts.filter(post => post.status === 'scheduled').length;
      const failedCount = distribution.posts.filter(post => post.status === 'failed').length;
      logger.info(`[contentPipeline] ✓ Buffer sync complete (${scheduledCount} scheduled, ${failedCount} failed)`);
    }
  } catch (err) {
    distribution = {
      enabled: true,
      skipped: false,
      reason: null,
      channels: [],
      posts: [],
      error: err.message,
    };
    logger.error(`[contentPipeline] Buffer sync failed: ${err.message}`);
  }

  // ── Save output ────────────────────────────────────────────────────────────
  const outputData = {
    runDate: today(),
    generatedAt: new Date().toISOString(),
    summary: {
      productsProcessed: batchProducts.length,
      socialItemsGenerated: socialContent.length,
      emailFlows: emailFlows.flows?.length || 0,
      scheduleSlots: schedule.slots?.length || 0,
      videoAssetsGenerated: videoAssets.videos?.filter(video => video.status === 'completed').length || 0,
      bufferPostsScheduled: distribution.posts?.filter(post => post.status === 'scheduled').length || 0,
      mockMode: config.useMockData,
    },
    socialContent,
    emailFlows,
    schedule,
    videoAssets,
    distribution,
  };

  const outputPath = path.join(config.outputs.contentDir, `content-${today()}.json`);
  await writeJSON(outputPath, outputData);

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  logger.info(`[contentPipeline] ✅ Complete — ${socialContent.length} social sets + ${emailFlows.flows?.length || 0} email flows in ${elapsed}s`);
  logger.info('═══════════════════════════════════════════');

  return { socialContent, emailFlows, schedule, videoAssets, distribution };
}

module.exports = { runContentPipeline };

// Standalone execution
if (require.main === module) {
  runContentPipeline()
    .then(({ socialContent, emailFlows, schedule, videoAssets, distribution }) => {
      console.log(`\n✅ Content Pipeline Complete`);
      console.log(`   Social content sets: ${socialContent.length}`);
      console.log(`   Email flows:         ${emailFlows.flows?.length || 0}`);
      console.log(`   Schedule slots:      ${schedule.slots?.length || 0}`);
      console.log(`   Videos generated:    ${videoAssets.videos?.filter(video => video.status === 'completed').length || 0}`);
      console.log(`   Buffer scheduled:    ${distribution.posts?.filter(post => post.status === 'scheduled').length || 0}`);
    })
    .catch(err => {
      logger.error(`[contentPipeline] Fatal: ${err.message}`);
      process.exit(1);
    });
}
