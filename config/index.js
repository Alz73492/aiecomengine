/**
 * config/index.js
 *
 * Central configuration hub. Reads environment variables (loaded by dotenv
 * at process start) and exports a single frozen config object used across
 * all modules. Centralising config here means we only ever touch .env to
 * change a setting — no magic strings scattered through the codebase.
 */

'use strict';

require('dotenv').config();

const config = {
  // ── Environment ─────────────────────────────────────────────────────────────
  env: process.env.NODE_ENV || 'development',
  useMockData: process.env.USE_MOCK_DATA === 'true',

  // ── Shopify ──────────────────────────────────────────────────────────────────
  shopify: {
    storeDomain: process.env.SHOPIFY_STORE_DOMAIN || '',
    accessToken: process.env.SHOPIFY_ACCESS_TOKEN || '',
    apiVersion: '2024-01',
    // How many products to fetch in a single GET /products.json call
    fetchLimit: 50,
  },

  // ── OpenAI ───────────────────────────────────────────────────────────────────
  openai: {
    apiKey: process.env.OPENAI_API_KEY || '',
    model: 'gpt-4o',
    // Max tokens for listing generation (titles + descriptions can be long)
    maxTokensListing: 1200,
    // Max tokens for social/email content
    maxTokensContent: 1500,
    // Temperature: 0.7 balances creativity with coherence
    temperature: 0.7,
  },

  // ── Video generation ────────────────────────────────────────────────────────
  video: {
    enabled: process.env.ENABLE_VIDEO_GENERATION === 'true',
    provider: process.env.VIDEO_PROVIDER || 'openai',
    model: process.env.OPENAI_VIDEO_MODEL || 'sora-2',
    size: process.env.OPENAI_VIDEO_SIZE || '720x1280',
    seconds: parseInt(process.env.OPENAI_VIDEO_SECONDS || '8', 10),
    pollIntervalMs: parseInt(process.env.OPENAI_VIDEO_POLL_INTERVAL_MS || '10000', 10),
    publicBaseUrl: process.env.VIDEO_PUBLIC_BASE_URL || '',
    deleteAfterHours: parseInt(process.env.VIDEO_DELETE_AFTER_HOURS || '24', 10),
    blobPrefix: process.env.VIDEO_BLOB_PREFIX || 'ai-ecom/videos',
  },

  // ── SerpAPI (Google Trends) ──────────────────────────────────────────────────
  serpapi: {
    apiKey: process.env.SERPAPI_KEY || '',
    baseUrl: 'https://serpapi.com/search',
    // Categories we seed the trend search with
    seedCategories: ['home decor', 'fitness gear', 'pet accessories'],
    // How many trend results to request per category
    resultsPerCategory: 5,
  },

  // ── Discovery scoring weights (must sum to 1) ────────────────────────────────
  scoring: {
    trendWeight: 0.40,
    searchVolumeWeight: 0.30,
    competitionInverseWeight: 0.20,
    marginPotentialWeight: 0.10,
    // Only surface products above this composite score (0–100)
    minimumScore: 60,
    // Maximum products to pass downstream per run
    topN: 5,
  },

  // ── Pipeline / batch settings ────────────────────────────────────────────────
  pipeline: {
    // Milliseconds to wait between Shopify product creates (rate-limit buffer)
    shopifyCreateDelay: 500,
    // How many social-content items to generate per run
    socialBatchSize: 5,
  },

  // ── Buffer ───────────────────────────────────────────────────────────────────
  buffer: {
    apiKey: process.env.BUFFER_API_KEY || '',
    organizationId: process.env.BUFFER_ORGANIZATION_ID || '',
    instagramChannelId: process.env.BUFFER_INSTAGRAM_CHANNEL_ID || '',
    tiktokChannelId: process.env.BUFFER_TIKTOK_CHANNEL_ID || '',
    enabledPlatforms: (process.env.BUFFER_ENABLED_PLATFORMS || 'instagram,tiktok')
      .split(',')
      .map(value => value.trim().toLowerCase())
      .filter(Boolean),
    defaultSchedulingType: process.env.BUFFER_DEFAULT_SCHEDULING_TYPE || 'automatic',
    instagramSchedulingType: process.env.BUFFER_INSTAGRAM_SCHEDULING_TYPE || 'automatic',
    tiktokSchedulingType: process.env.BUFFER_TIKTOK_SCHEDULING_TYPE || 'notification',
  },

  // ── Output paths ─────────────────────────────────────────────────────────────
  outputs: {
    productsDir: 'outputs/products',
    contentDir: 'outputs/content',
    reportsDir: 'outputs/reports',
    videosDir: 'outputs/videos',
  },
};

// Freeze so no module accidentally mutates shared config
module.exports = Object.freeze(config);
