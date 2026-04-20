/**
 * modules/discovery/productScorer.js
 *
 * Scores and ranks raw trend data using a weighted composite formula:
 *
 *   composite = (trend_score × 0.40)
 *             + (search_volume × 0.30)
 *             + ((100 - competition) × 0.20)   ← lower competition = higher score
 *             + (margin_potential × 0.10)
 *
 * All inputs are normalised 0–100. Only products scoring above the configured
 * minimum are returned, and we take the top-N highest scorers.
 */

'use strict';

const config = require('../../config');
const logger = require('../../utils/logger');

const {
  trendWeight,
  searchVolumeWeight,
  competitionInverseWeight,
  marginPotentialWeight,
  minimumScore,
  topN,
} = config.scoring;

/**
 * Estimate margin potential from category. In a real system this would
 * hit a pricing API or use historical data. Here we use reasonable heuristics.
 *
 * @param {string} category
 * @returns {number} 0–100 score
 */
function estimateMarginPotential(category, price) {
  // Dropship sweet spot: $15–$60 retail price = 3–5x markup potential
  let baseMargin = 65;
  if (price) {
    if (price >= 15 && price <= 60)  baseMargin = 80; // ideal impulse-buy range
    else if (price > 60 && price <= 100) baseMargin = 65;
    else if (price > 100)            baseMargin = 50; // harder to sell cold
    else if (price < 10)             baseMargin = 55; // low ticket = low margin $
  }
  const categoryBonus = {
    'gadgets':        5,
    'beauty':         8,
    'home & kitchen': 6,
    'fitness':        4,
    'pet':            7,
    'car accessories':6,
    'outdoor':        4,
  };
  return Math.min(100, baseMargin + (categoryBonus[category] || 0));
}

/**
 * Compute composite score for a single product.
 * @param {{ trend_score, search_volume, competition, category }} product
 * @returns {number} Composite score 0–100 (two decimal places)
 */
function computeScore(product) {
  const { trend_score, search_volume, competition, category, price } = product;
  const marginPotential = estimateMarginPotential(category, price);
  const competitionInverse = 100 - competition; // invert: low competition = good

  const score =
    trend_score * trendWeight +
    search_volume * searchVolumeWeight +
    competitionInverse * competitionInverseWeight +
    marginPotential * marginPotentialWeight;

  return Math.round(score * 100) / 100;
}

/**
 * Score, filter, and rank a list of trend products.
 *
 * @param {Array<{keyword, trend_score, search_volume, competition, category}>} products
 * @returns {Array} Top-N products above minimumScore, sorted descending
 */
function scoreProducts(products) {
  logger.info(`[productScorer] Scoring ${products.length} trend candidates…`);

  const scored = products.map(p => ({
    ...p,
    margin_potential: estimateMarginPotential(p.category, p.price),
    composite_score: computeScore(p),
  }));

  const filtered = scored.filter(p => p.composite_score >= minimumScore);
  logger.info(`[productScorer] ${filtered.length} products passed minimum score threshold (${minimumScore})`);

  const ranked = filtered
    .sort((a, b) => b.composite_score - a.composite_score)
    .slice(0, topN);

  ranked.forEach((p, i) => {
    logger.info(`[productScorer] #${i + 1} "${p.keyword}" — score: ${p.composite_score}`);
  });

  return ranked;
}

module.exports = { scoreProducts, computeScore };
