/**
 * modules/content/listingGenerator.js
 *
 * Uses GPT-4o to generate a full, SEO-optimised Shopify product listing from
 * a trend keyword. Output format is structured JSON containing:
 *   - title, description, bullets, price, priceReasoning, tags
 *
 * In mock mode, returns a rich pre-written listing to keep the pipeline running
 * without API credits.
 */

'use strict';

const { chat } = require('../../utils/openai');
const config = require('../../config');
const logger = require('../../utils/logger');

const SYSTEM_PROMPT = `You are an expert dropshipping copywriter for a Shopify pet store.
Your ONLY audience is pet owners — dog moms, cat dads, and multi-pet households who love spoiling their animals.
You write product listings for REAL physical pet products that pet owners impulse-buy online.
These are actual items — pet toys, grooming tools, feeders, harnesses, travel gear, calming aids, pet tech —
not articles, news, or non-pet products.

Your buyer is emotionally invested in their pet's happiness and health. They buy on emotion, not logic.
Speak to the bond between owner and pet. Make them picture their dog or cat using this product right now.
Copy ranks on Google, converts cold social traffic into buyers, and creates urgency.

When asked to create a product listing, always respond with valid JSON in this exact schema:
{
  "title": "string — SEO product title with main keyword (60-80 chars, no ALL CAPS, includes pet type e.g. 'Dog' or 'Cat')",
  "description": "string — 3 paragraphs: hook (relatable pet owner problem or desire), benefits (how it makes your pet happier/healthier/safer), CTA (urgency + free shipping). Each paragraph 2-3 sentences. Separated by \\n\\n",
  "bullets": ["string x5 — specific measurable feature/benefit written for a pet owner, start each with an emoji"],
  "price": number — realistic Shopify retail price with 2.5–4x markup over typical AliExpress/supplier cost,
  "priceReasoning": "string — brief pricing rationale",
  "tags": ["string x10 — mix of buyer-intent pet owner search tags e.g. 'dog toys', 'cat accessories', 'pet gifts'"]
}`;

/**
 * Generate a full product listing for a given trend keyword.
 *
 * @param {{ keyword: string, category: string, trend_score: number }} product
 * @returns {Promise<object>} Structured listing object
 */
async function generateListing(product) {
  const { keyword, category, trend_score } = product;

  logger.info(`[listingGenerator] Generating listing for: "${keyword}"`);

  const sourcePrice = product.price ? ` (found at $${product.price} retail — price competitively above this)` : '';
  const userPrompt = `Create a complete Shopify dropship product listing for this REAL physical pet product:

Product: "${keyword}"
Category: ${category}
Trend Score: ${trend_score}/100
Market Price: ${sourcePrice || 'unknown — estimate a realistic retail price'}

TARGET AUDIENCE: Pet owners (primarily dog and cat owners). They are emotionally driven buyers who will spend freely on anything that makes their pet happier, healthier, or safer. They follow pet accounts on TikTok and Instagram, share photos of their pets constantly, and treat their animals like family.

Write copy that makes a pet owner stop mid-scroll and think "my dog/cat NEEDS this."

- Title: Include the pet type (dog/cat/pet), SEO keyword-rich, natural phrasing
- Description: Open with a relatable pet owner moment or pain point, transition to how this product solves it, close with urgency and free shipping
- Bullets: Specific specs AND emotional benefits — what the pet gets out of it, safety features, ease of use for the owner
- Price: Set at 2.5–3.5x supplier cost. Should feel affordable compared to a vet bill or premium pet store.
- Tags: Terms a pet owner actually searches — include breed-specific and pet-type-specific tags

Return ONLY the JSON object, no markdown, no explanation.`;

  const result = await chat(SYSTEM_PROMPT, userPrompt, {
    json: true,
    mockKey: 'listing',
    maxTokens: config.openai.maxTokensListing,
  });

  // Merge: preserve all discovery fields (composite_score etc.) then overlay AI result.
  // Spread order matters — AI result takes precedence on conflicting keys like title.
  return {
    ...product,   // carries composite_score, search_volume, competition, margin_potential
    ...result,    // AI-generated title, description, bullets, price, tags
    keyword,      // ensure original keyword is never overwritten
    category,
    trend_score,
  };
}

/**
 * Generate listings for a batch of products (sequential to respect rate limits).
 * @param {Array} products
 * @returns {Promise<Array>}
 */
async function generateListings(products) {
  const results = [];
  for (const product of products) {
    try {
      const listing = await generateListing(product);
      results.push(listing);
    } catch (err) {
      logger.error(`[listingGenerator] Failed for "${product.keyword}": ${err.message}`);
      // Skip failed product — don't crash the whole batch
    }
  }
  return results;
}

module.exports = { generateListing, generateListings };
