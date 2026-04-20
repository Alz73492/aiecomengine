/**
 * utils/openai.js
 *
 * Thin OpenAI client wrapper. All modules call `chat()` instead of
 * instantiating the SDK directly — this lets us:
 *   1. Centralise API key / model config
 *   2. Add JSON-mode support in one place
 *   3. Return realistic mock responses when USE_MOCK_DATA=true so the
 *      full pipeline can be tested without spending API credits.
 */

'use strict';

const OpenAI = require('openai');
const config = require('../config');
const logger = require('./logger');

// Lazily initialised so missing API key doesn't crash modules that use mock mode
let _client = null;

function getClient() {
  if (!_client) {
    if (!config.openai.apiKey) {
      throw new Error('OPENAI_API_KEY is not set. Set USE_MOCK_DATA=true to bypass.');
    }
    _client = new OpenAI({ apiKey: config.openai.apiKey });
  }
  return _client;
}

// ── Mock responses ────────────────────────────────────────────────────────────
// Keyed by a rough type-string so callers can request a specific mock shape.

const MOCK_RESPONSES = {
  listing: {
    title: 'Premium Bamboo Yoga Mat — Non-Slip, Eco-Friendly, 6mm Thick',
    description: [
      'Upgrade your practice with our studio-quality bamboo yoga mat. Engineered for grip and comfort, it keeps you locked in on every pose — even the sweatiest hot-yoga sessions.',
      'Made from sustainably harvested bamboo fibre blended with natural rubber, the mat delivers 6mm of cushioning where you need it most. Alignment lines guide beginners while the 183 × 61 cm surface suits every body type.',
      'Roll it up in seconds with the included carry strap and take your practice anywhere. Order today and receive free express shipping — because your wellness journey shouldn\'t wait.',
    ].join('\n\n'),
    bullets: [
      'Ultra-grip bamboo-rubber surface — stays put on hardwood, tile, and carpet',
      '6 mm thick cushioning protects joints during flow and restorative sessions',
      'Eco-certified: sustainably sourced bamboo, no PVC or toxic adhesives',
      'Built-in alignment lines for perfect posture correction',
      'Lightweight (1.8 kg) with included adjustable carry strap',
    ],
    price: 49.99,
    priceReasoning: 'Positions above mass-market mats ($25–35) and below premium cork competitors ($65+), capturing the eco-conscious mid-market.',
    tags: ['yoga', 'fitness', 'eco-friendly', 'bamboo', 'yoga mat', 'non-slip', 'workout', 'wellness', 'home gym', 'sustainable'],
  },

  social: {
    tiktok: {
      hook: 'POV: You finally found a yoga mat that doesn\'t slide all over the place 🧘',
      body: 'I\'ve tried so many mats and this bamboo one is different. It grips every surface, it\'s actually eco-friendly (not just labeled that way), and the 6mm cushioning means my knees aren\'t dying in pigeon pose anymore. Alignment lines are a game changer if you\'re still learning form.',
      cta: 'Link in bio — they\'re shipping same day right now. Drop a 🌿 if you want the discount code.',
      duration: '38 seconds',
    },
    instagram: [
      'Your mat should work as hard as you do 🧘‍♀️✨ Our bamboo yoga mat grips every surface, cushions every joint, and looks stunning in your space. Eco-certified, studio-quality, shipped free. Shop now → link in bio. #yoga #fitness #wellnessjourney #ecoFriendly #yogamat #homegym #selfcare #pilates #mindfulness #sustainableliving',
      'Hot yoga tested. Zero slip. Zero guilt. 🌿 Switch to our bamboo yoga mat and feel the difference from day one. #yoga #bambooyogamat #sustainableyoga #fitnessmotivation #yogalife #ecoliving #nonslip #workoutgear #wellness #yogagirl',
      'The only mat your joints will thank you for 💚 6mm bamboo-rubber cushioning + alignment lines = faster progress, less pain. Free shipping today only. #yogamat #jointhealth #pilates #yogapractice #ecofitness #homeWorkout #yogacommunity #healthylifestyle #mindandbody #namaste',
      'Sustainability meets performance 🌱 Our bamboo yoga mat is crafted for the yogi who cares about the planet AND their practice. Tap the link to shop. #sustainableliving #yogagear #ecoyoga #bamboo #greenliving #yogafit #wellbeing #naturalliving #yogainspiration #fitnessgear',
      'Rolling out the mat = committing to yourself 🙌 Make it worth it with gear that actually performs. Shop our eco yoga mat — link in bio. #morningyoga #yogaeveryday #selflove #fitnessjourney #yogapose #ecofriendly #yogalovers #healthyhabits #mindfulness #activewear',
    ],
    adHooks: [
      'The yoga mat that doesn\'t quit — even when you\'re dripping in hot yoga.',
      'Finally, an eco-friendly mat that\'s actually eco-friendly (and actually grips).',
      'Your knees called. They want the bamboo mat.',
    ],
  },

  email: {
    flows: [
      {
        name: 'welcome_series',
        emails: [
          {
            subject: 'Welcome to [Store] — here\'s what\'s waiting for you 🎉',
            previewText: 'Your first order discount is inside',
            body: 'Hi {{first_name}},\n\nThank you for joining us! We curate only the products that actually make a difference — no fluff, no fillers.\n\nAs a welcome gift, use code WELCOME15 at checkout for 15% off your first order.\n\nShop now and see what everyone\'s talking about.\n\n— The [Store] Team',
            cta: { text: 'Shop Now', url: '{{store_url}}' },
          },
          {
            subject: 'Our bestsellers this week (you might have missed these)',
            previewText: 'Real customer favourites, curated for you',
            body: 'Hi {{first_name}},\n\nWe thought you\'d want to know what\'s flying off the shelves this week.\n\n[DYNAMIC PRODUCT BLOCK]\n\nThese move fast — grab yours before stock runs out.\n\n— The [Store] Team',
            cta: { text: 'See Bestsellers', url: '{{store_url}}/collections/best-sellers' },
          },
          {
            subject: 'One last thing before you go… 🌿',
            previewText: 'Your welcome discount expires in 48 hours',
            body: 'Hi {{first_name}},\n\nYour WELCOME15 discount is about to expire. Don\'t let 15% go to waste!\n\nThousands of customers have already upgraded their routines with our products. Join them today.\n\n— The [Store] Team',
            cta: { text: 'Claim My Discount', url: '{{store_url}}?discount=WELCOME15' },
          },
        ],
      },
      {
        name: 'abandoned_cart',
        emails: [
          {
            subject: 'You left something behind 👀',
            previewText: 'Your cart is still waiting for you',
            body: 'Hi {{first_name}},\n\nLooks like life got in the way! Your cart is saved and ready.\n\n[CART ITEMS BLOCK]\n\nFree shipping is still on your order. Complete checkout in the next 24 hours to lock it in.\n\n— The [Store] Team',
            cta: { text: 'Complete My Order', url: '{{cart_url}}' },
          },
          {
            subject: 'Still thinking it over? Here\'s 10% off to help you decide',
            previewText: 'Use code CART10 — expires tonight',
            body: 'Hi {{first_name}},\n\nWe get it — decisions are hard. So here\'s a little push: use CART10 at checkout for 10% off your saved items.\n\nThis code expires at midnight, so don\'t wait.\n\n— The [Store] Team',
            cta: { text: 'Get My 10% Off', url: '{{cart_url}}?discount=CART10' },
          },
        ],
      },
      {
        name: 'post_purchase',
        emails: [
          {
            subject: 'Your order is confirmed — here\'s what happens next 📦',
            previewText: 'Tracking info inside',
            body: 'Hi {{first_name}},\n\nYour order #{{order_number}} is confirmed and being packed right now.\n\n[ORDER SUMMARY BLOCK]\n\nYou\'ll receive a shipping confirmation with tracking as soon as your package leaves our warehouse (usually within 1 business day).\n\n— The [Store] Team',
            cta: { text: 'Track My Order', url: '{{order_tracking_url}}' },
          },
          {
            subject: 'How\'s your new [product]? We\'d love to know 🌟',
            previewText: 'Leave a review and get 10% off your next order',
            body: 'Hi {{first_name}},\n\nYou\'ve had a chance to try your order — we hope you love it!\n\nYour honest review helps other shoppers make great decisions and helps us keep improving.\n\nLeave a review and we\'ll send you a 10% off code for your next order as a thank-you.\n\n— The [Store] Team',
            cta: { text: 'Leave a Review', url: '{{review_url}}' },
          },
        ],
      },
    ],
  },
};

/**
 * Send a chat completion request to OpenAI (or return mock data).
 *
 * @param {string} systemPrompt  Sets the assistant's persona/instructions
 * @param {string} userPrompt    The actual request
 * @param {object} [options]
 * @param {boolean} [options.json=false]     Request JSON-mode output
 * @param {string}  [options.mockKey]        Key into MOCK_RESPONSES for mock mode
 * @param {number}  [options.maxTokens]      Override default max tokens
 * @returns {Promise<string|object>}  Raw string or parsed JSON object
 */
async function chat(systemPrompt, userPrompt, options = {}) {
  const { json = false, mockKey = null, maxTokens } = options;

  // ── Mock mode ───────────────────────────────────────────────────────────────
  if (config.useMockData || !config.openai.apiKey) {
    logger.debug(`[openai] Mock mode — returning mock response for key="${mockKey}"`);
    if (mockKey && MOCK_RESPONSES[mockKey]) {
      // For listings: derive a per-keyword title from the userPrompt so each
      // product has a unique name in the report and output files.
      if (mockKey === 'listing') {
        const kwMatch = userPrompt.match(/Keyword:\s*"([^"]+)"/);
        const keyword = kwMatch ? kwMatch[1] : '';
        const titleCased = keyword
          .split(' ')
          .map(w => w.charAt(0).toUpperCase() + w.slice(1))
          .join(' ');
        return {
          ...MOCK_RESPONSES[mockKey],
          title: titleCased
            ? `${titleCased} — Premium Quality, Fast Shipping`
            : MOCK_RESPONSES[mockKey].title,
        };
      }
      // For social: derive per-keyword content from userPrompt title line
      if (mockKey === 'social') {
        const titleMatch = userPrompt.match(/Product Title:\s*(.+)/);
        const title = titleMatch ? titleMatch[1].trim() : 'this product';
        const base = MOCK_RESPONSES[mockKey];
        return {
          ...base,
          tiktok: {
            ...base.tiktok,
            hook: `POV: You finally found the perfect ${title.split('—')[0].trim()} 🔥`,
          },
        };
      }
      return MOCK_RESPONSES[mockKey];
    }
    // Generic mock string when no key provided
    return json
      ? { mock: true, message: 'Mock OpenAI response' }
      : 'This is a mock OpenAI response generated because USE_MOCK_DATA=true.';
  }

  // ── Live mode ────────────────────────────────────────────────────────────────
  try {
    const client = getClient();
    const requestParams = {
      model: config.openai.model,
      temperature: config.openai.temperature,
      max_tokens: maxTokens || config.openai.maxTokensListing,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    };

    if (json) {
      requestParams.response_format = { type: 'json_object' };
    }

    const response = await client.chat.completions.create(requestParams);
    const content = response.choices[0].message.content;

    if (json) {
      return JSON.parse(content);
    }
    return content;
  } catch (err) {
    logger.error(`[openai] API call failed: ${err.message}`);
    // Return mock fallback on error so the pipeline can continue
    if (mockKey && MOCK_RESPONSES[mockKey]) {
      logger.warn('[openai] Falling back to mock response after API error');
      return MOCK_RESPONSES[mockKey];
    }
    throw err;
  }
}

module.exports = { chat, MOCK_RESPONSES };
