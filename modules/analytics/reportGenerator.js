/**
 * modules/analytics/reportGenerator.js
 *
 * Builds a daily Markdown report from analytics data and pipeline results.
 * Saves to outputs/reports/report-YYYY-MM-DD.md
 *
 * Sections:
 *   - Revenue summary (30-day window)
 *   - Top products by quantity sold
 *   - Products added today (from product pipeline output)
 *   - Content generated today
 *   - Rule-based recommended actions
 */

'use strict';

const dayjs = require('dayjs');
const path = require('path');
const config = require('../../config');
const logger = require('../../utils/logger');
const { writeText } = require('../../utils/fileWriter');

const TODAY = dayjs().format('YYYY-MM-DD');

/**
 * Generate a rule-based list of recommended actions based on analytics.
 * In a more advanced system this would use AI — for now, clear heuristics
 * provide deterministic, auditable recommendations.
 *
 * @param {object} analytics  { revenue, topProducts, conversion }
 * @returns {string[]}
 */
function buildRecommendations(analytics) {
  const recs = [];
  const { revenue, conversion } = analytics;

  if (revenue.averageOrderValue < 35) {
    recs.push('🎯 AOV is below $35 — consider adding upsells or bundle offers at checkout');
  }
  if (revenue.averageOrderValue >= 50) {
    recs.push('✅ AOV is strong (≥$50) — test premium product introductions');
  }
  if (conversion.conversionRate < 2) {
    recs.push('⚠️  Conversion rate is below 2% — review product page copy and add social proof');
  }
  if (conversion.conversionRate >= 3) {
    recs.push('✅ Conversion rate is healthy (≥3%) — scale paid traffic to capitalise');
  }
  if (revenue.orderCount < 50) {
    recs.push('📣 Order volume is low — launch an email campaign to warm list subscribers');
  }
  if (revenue.orderCount >= 200) {
    recs.push('🚀 Strong order volume — consider a loyalty/repeat purchase program');
  }

  // Always include content cadence reminder
  recs.push('📱 Post TikTok content at 7pm local time for maximum reach (algorithm peak)');
  recs.push('📧 Deploy abandoned cart email sequence if not already active in Klaviyo/Omnisend');

  return recs;
}

/**
 * Build and save the daily Markdown report.
 *
 * @param {object} params
 * @param {object} params.analytics          { revenue, topProducts, conversion }
 * @param {Array}  params.productsAdded      Array of products added today
 * @param {Array}  params.contentGenerated   Array of social content items
 * @returns {Promise<string>} Path of saved report file
 */
async function generateReport({ analytics, productsAdded = [], contentGenerated = [] }) {
  logger.info('[reportGenerator] Building daily report…');

  const { revenue, topProducts, conversion } = analytics;
  const recommendations = buildRecommendations(analytics);

  // ── Revenue section ──────────────────────────────────────────────────────────
  const revenueSection = `## 💰 Revenue Summary (Last 30 Days)

| Metric | Value |
|--------|-------|
| Total Revenue | $${revenue.totalRevenue.toLocaleString()} ${revenue.currency} |
| Order Count | ${revenue.orderCount} |
| Average Order Value | $${revenue.averageOrderValue} |
| Sessions | ${conversion.sessions.toLocaleString()} |
| Conversion Rate | ${conversion.conversionRate}% |`;

  // ── Top products section ─────────────────────────────────────────────────────
  const topProductRows = topProducts
    .map((p, i) => `| ${i + 1} | ${p.title} | ${p.quantity_sold} | $${p.revenue.toLocaleString()} |`)
    .join('\n');

  const topProductsSection = `## 🏆 Top Products (Last 30 Days)

| Rank | Product | Units Sold | Revenue |
|------|---------|-----------|---------|
${topProductRows}`;

  // ── New products section ─────────────────────────────────────────────────────
  const newProductsSection = productsAdded.length
    ? `## 🆕 Products Added Today (${productsAdded.length})

${productsAdded.map(p => `- **${p.title || p.keyword}** (${p.category}) — Score: ${p.composite_score || 'N/A'} | Price: $${p.price || 'TBD'}`).join('\n')}`
    : `## 🆕 Products Added Today\n\n_No products added today._`;

  // ── Content section ──────────────────────────────────────────────────────────
  const contentSection = contentGenerated.length
    ? `## 📱 Content Generated Today (${contentGenerated.length} products)

${contentGenerated.map(c => `- **${c.title || c.keyword}**\n  - TikTok script: ✅\n  - Instagram captions (×5): ✅\n  - Ad hooks (×3): ✅`).join('\n')}`
    : `## 📱 Content Generated Today\n\n_No content generated today._`;

  // ── Recommendations section ──────────────────────────────────────────────────
  const recsSection = `## 💡 Recommended Actions

${recommendations.map(r => `- ${r}`).join('\n')}`;

  // ── Assemble full report ─────────────────────────────────────────────────────
  const report = [
    `# 📊 Daily Ecommerce Report — ${TODAY}`,
    `> Generated at ${dayjs().format('HH:mm:ss')} by AI Ecom Engine`,
    '',
    revenueSection,
    '',
    topProductsSection,
    '',
    newProductsSection,
    '',
    contentSection,
    '',
    recsSection,
    '',
    '---',
    `_Report auto-generated. Review before sharing externally._`,
  ].join('\n');

  const filePath = path.join(config.outputs.reportsDir, `report-${TODAY}.md`);
  const savedPath = await writeText(filePath, report);
  logger.info(`[reportGenerator] Report saved to ${savedPath}`);

  return savedPath;
}

module.exports = { generateReport };
