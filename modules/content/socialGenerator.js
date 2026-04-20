/**
 * modules/content/socialGenerator.js
 *
 * Generates platform-specific social media content for each product:
 *   - TikTok script (hook + body + CTA, 30-60 second format)
 *   - Instagram captions × 5 (with hashtags, varied angles)
 *   - 3 ad hook variations (for paid social testing)
 *
 * All content is generated via GPT-4o in a single call per product for
 * efficiency. Mock mode returns fully-formed realistic content.
 */

'use strict';

const { chat } = require('../../utils/openai');
const config = require('../../config');
const logger = require('../../utils/logger');

const SYSTEM_PROMPT = `You are a viral social media content strategist for ecommerce brands.
You write content that stops the scroll, builds desire, and drives clicks.
Your TikTok scripts are conversational and authentic — never salesy.
Your Instagram captions are punchy, use line breaks for readability, and end with a CTA.
Your ad hooks are tested-sounding micro-copy that create immediate curiosity or FOMO.

Always respond with valid JSON matching the schema provided.`;

/**
 * Generate social content for a single product listing.
 *
 * @param {object} listing  Output from listingGenerator (has title, description, etc.)
 * @returns {Promise<object>} Social content object keyed by platform
 */
async function generateSocialContent(listing) {
  const { keyword, category, title, description, bullets = [] } = listing;

  logger.info(`[socialGenerator] Generating social content for: "${title || keyword}"`);

  const userPrompt = `Create social media content for this product:

Product Title: ${title || keyword}
Category: ${category}
Description: ${description || ''}
Key Benefits:
${bullets.map(b => `- ${b}`).join('\n')}

Generate the following as a JSON object:
{
  "tiktok": {
    "hook": "First 3 seconds — pattern interrupt that stops scrolling",
    "body": "Main content — conversational, 2-3 key points, authentic tone",
    "cta": "Call to action — direct, creates urgency",
    "duration": "estimated read time e.g. '42 seconds'"
  },
  "instagram": [
    "Caption 1 — angle: problem/solution with hashtags",
    "Caption 2 — angle: lifestyle/aspiration with hashtags",
    "Caption 3 — angle: social proof/trending with hashtags",
    "Caption 4 — angle: urgency/scarcity with hashtags",
    "Caption 5 — angle: educational/how-to with hashtags"
  ],
  "adHooks": [
    "Hook 1 — curiosity-based",
    "Hook 2 — FOMO/social proof",
    "Hook 3 — pain point direct"
  ]
}

Return ONLY the JSON, no markdown wrapper.`;

  const result = await chat(SYSTEM_PROMPT, userPrompt, {
    json: true,
    mockKey: 'social',
    maxTokens: config.openai.maxTokensContent,
  });

  return {
    keyword,
    title: title || keyword,
    category,
    ...result,
  };
}

/**
 * Generate social content for a batch of listings.
 * @param {Array} listings
 * @returns {Promise<Array>}
 */
async function generateSocialBatch(listings) {
  const results = [];
  for (const listing of listings) {
    try {
      const content = await generateSocialContent(listing);
      results.push(content);
    } catch (err) {
      logger.error(`[socialGenerator] Failed for "${listing.keyword}": ${err.message}`);
    }
  }
  return results;
}

module.exports = { generateSocialContent, generateSocialBatch };
