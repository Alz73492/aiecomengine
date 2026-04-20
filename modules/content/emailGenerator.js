/**
 * modules/content/emailGenerator.js
 *
 * Generates three email automation flows:
 *   1. Welcome Series (3 emails) — onboard, showcase, convert
 *   2. Abandoned Cart (2 emails) — reminder, discount nudge
 *   3. Post-Purchase (2 emails) — confirmation, review request
 *
 * Each email has: subject, previewText, body, cta { text, url }
 *
 * Flows are generated once per run (not per product) since they are
 * store-level automations, not product-specific content.
 */

'use strict';

const { chat, MOCK_RESPONSES } = require('../../utils/openai');
const config = require('../../config');
const logger = require('../../utils/logger');

const SYSTEM_PROMPT = `You are an expert email marketing copywriter for DTC ecommerce brands.
You write emails that feel personal, not promotional. Your subject lines get opened.
Your body copy creates genuine desire. Your CTAs are clear and action-oriented.

Each email should feel like it was written by a human brand founder, not a corporation.
Use "{{first_name}}" for personalisation tokens and "{{store_url}}" for the store link.

Always return valid JSON matching the exact schema provided.`;

const EMAIL_SCHEMA = `{
  "flows": [
    {
      "name": "welcome_series",
      "emails": [
        { "subject": "", "previewText": "", "body": "", "cta": { "text": "", "url": "" } },
        { "subject": "", "previewText": "", "body": "", "cta": { "text": "", "url": "" } },
        { "subject": "", "previewText": "", "body": "", "cta": { "text": "", "url": "" } }
      ]
    },
    {
      "name": "abandoned_cart",
      "emails": [
        { "subject": "", "previewText": "", "body": "", "cta": { "text": "", "url": "" } },
        { "subject": "", "previewText": "", "body": "", "cta": { "text": "", "url": "" } }
      ]
    },
    {
      "name": "post_purchase",
      "emails": [
        { "subject": "", "previewText": "", "body": "", "cta": { "text": "", "url": "" } },
        { "subject": "", "previewText": "", "body": "", "cta": { "text": "", "url": "" } }
      ]
    }
  ]
}`;

/**
 * Generate all 3 email flows for the store.
 *
 * @param {object} [context]  Optional context (storeName, topProducts list, etc.)
 * @returns {Promise<object>} Email flows object
 */
async function generateEmailFlows(context = {}) {
  const { storeName = '[Store]', topProducts = [] } = context;

  logger.info('[emailGenerator] Generating email automation flows…');

  const productContext = topProducts.length
    ? `Top products this week: ${topProducts.map(p => p.title || p.keyword).join(', ')}`
    : 'General ecommerce store';

  const userPrompt = `Create email automation flows for an ecommerce brand.

Store: ${storeName}
${productContext}

Write all 7 emails (3 welcome, 2 abandoned cart, 2 post-purchase) in this JSON schema:
${EMAIL_SCHEMA}

Guidelines:
- Subject lines: 6-9 words, curiosity or benefit-driven, A/B-test friendly
- Preview text: Complements the subject, adds intrigue (not a repeat)
- Body: 3-5 short paragraphs, conversational, one idea per paragraph
- CTAs: Action verbs (Shop, Claim, Complete, Leave) — avoid "Click Here"
- Personalisation: Use {{first_name}}, {{order_number}}, {{cart_url}}, {{store_url}} tokens
- Urgency in cart/win-back emails, warmth in welcome/post-purchase

Return ONLY the JSON object.`;

  const result = await chat(SYSTEM_PROMPT, userPrompt, {
    json: true,
    mockKey: 'email',
    maxTokens: config.openai.maxTokensContent,
  });

  return result;
}

module.exports = { generateEmailFlows };
