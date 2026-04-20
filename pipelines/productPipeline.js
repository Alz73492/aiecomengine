/**
 * pipelines/productPipeline.js
 *
 * Full product pipeline:
 *   1. Run discovery (fetch trends → score → top 5)
 *   2. For each product: generate listing copy via OpenAI
 *   3. Build Shopify product payload
 *   4. Create product in Shopify (or save mock JSON if not configured)
 *   5. Save all outputs to outputs/products/products-YYYY-MM-DD.json
 *   6. Return results for use by other pipelines
 *
 * Can be run standalone: node pipelines/productPipeline.js
 */

'use strict';

require('dotenv').config();

const path = require('path');
const dayjs = require('dayjs');
const config = require('../config');
const logger = require('../utils/logger');
const { writeJSON, today } = require('../utils/fileWriter');
const { runDiscovery } = require('../modules/discovery');
const { generateListings } = require('../modules/content/listingGenerator');
const { buildProductPayload, createProduct, deleteEngineProducts } = require('../modules/shopify/products');
const { findOrCreateCollection, addProductToCollection } = require('../modules/shopify/collections');

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/**
 * Run the full product pipeline.
 * @returns {Promise<{ products: Array, shopifyResults: Array }>}
 */
async function runProductPipeline() {
  const startTime = Date.now();
  logger.info('═══════════════════════════════════════════');
  logger.info('  PRODUCT PIPELINE — START');
  logger.info('═══════════════════════════════════════════');

  // ── Step 0: Delete old AI-engine products ─────────────────────────────────
  logger.info('[productPipeline] Step 0/4: Removing previous AI-engine products from Shopify…');
  try {
    const deletedCount = await deleteEngineProducts();
    logger.info(`[productPipeline] Cleared ${deletedCount} old product(s) from store`);
  } catch (err) {
    logger.warn(`[productPipeline] Could not clear old products (continuing anyway): ${err.message}`);
  }

  // ── Step 1: Discovery ──────────────────────────────────────────────────────
  logger.info('[productPipeline] Step 1/4: Running product discovery…');
  let topProducts;
  try {
    topProducts = await runDiscovery();
  } catch (err) {
    logger.error(`[productPipeline] Discovery failed: ${err.message}`);
    return { products: [], shopifyResults: [] };
  }

  if (!topProducts.length) {
    logger.warn('[productPipeline] No products found after discovery. Exiting pipeline.');
    return { products: [], shopifyResults: [] };
  }

  // ── Step 2: Generate listings ──────────────────────────────────────────────
  logger.info(`[productPipeline] Step 2/4: Generating listings for ${topProducts.length} products…`);
  let listings;
  try {
    listings = await generateListings(topProducts);
  } catch (err) {
    logger.error(`[productPipeline] Listing generation failed: ${err.message}`);
    listings = topProducts; // Fall back to raw trend data
  }

  // ── Step 3: Create in Shopify ──────────────────────────────────────────────
  logger.info(`[productPipeline] Step 3/4: Publishing ${listings.length} products to Shopify…`);
  const shopifyResults = [];

  for (const listing of listings) {
    try {
      const payload = buildProductPayload(listing);
      const result = await createProduct(payload);
      const shopifyProduct = result.product;

      shopifyResults.push({
        keyword: listing.keyword,
        title: listing.title || listing.keyword,
        category: listing.category,
        shopifyId: shopifyProduct.id,
        shopifyStatus: shopifyProduct.status,
        price: shopifyProduct.variants?.[0]?.price,
        createdAt: shopifyProduct.created_at,
      });

      // Auto-assign to category collection
      try {
        const collectionTitle = listing.category
          ? listing.category.split(' ').map(w => w[0].toUpperCase() + w.slice(1)).join(' ')
          : 'General';
        const collection = await findOrCreateCollection(collectionTitle);
        await addProductToCollection(shopifyProduct.id, collection.id);
      } catch (collErr) {
        logger.warn(`[productPipeline] Could not assign collection for ${listing.keyword}: ${collErr.message}`);
      }

      logger.info(`[productPipeline] ✓ Created: "${listing.title || listing.keyword}" (id=${shopifyProduct.id})`);

      // Throttle to avoid Shopify rate limits
      if (!config.useMockData) {
        await sleep(config.pipeline.shopifyCreateDelay);
      }
    } catch (err) {
      logger.error(`[productPipeline] Failed to create "${listing.keyword}": ${err.message}`);
      // Continue to next product
    }
  }

  // ── Step 4: Save outputs ───────────────────────────────────────────────────
  logger.info('[productPipeline] Step 4/4: Saving outputs…');

  const outputData = {
    runDate: today(),
    generatedAt: new Date().toISOString(),
    summary: {
      discovered: topProducts.length,
      listingsGenerated: listings.length,
      publishedToShopify: shopifyResults.length,
      mockMode: config.useMockData,
    },
    products: listings.map((l, i) => ({
      ...l,
      shopify: shopifyResults[i] || null,
    })),
  };

  const outputPath = path.join(config.outputs.productsDir, `products-${today()}.json`);
  await writeJSON(outputPath, outputData);

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  logger.info(`[productPipeline] ✅ Complete — ${listings.length} products processed in ${elapsed}s`);
  logger.info('═══════════════════════════════════════════');

  return { products: listings, shopifyResults };
}

module.exports = { runProductPipeline };

// Standalone execution
if (require.main === module) {
  runProductPipeline()
    .then(({ products, shopifyResults }) => {
      console.log(`\n✅ Product Pipeline Complete`);
      console.log(`   Products generated: ${products.length}`);
      console.log(`   Shopify creates:    ${shopifyResults.length}`);
    })
    .catch(err => {
      logger.error(`[productPipeline] Fatal: ${err.message}`);
      process.exit(1);
    });
}
