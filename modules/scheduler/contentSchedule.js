/**
 * modules/scheduler/contentSchedule.js
 *
 * Assigns generated social content to posting slots across the day.
 * Outputs a structured schedule object (and saves it alongside the content file)
 * that can be fed into a social media scheduling tool (Buffer, Later, etc.).
 *
 * Slot strategy (based on platform peak engagement data):
 *   - Morning   08:00 — educational / awareness content
 *   - Afternoon 12:30 — lifestyle / aspirational content
 *   - Evening   19:00 — entertainment / viral content (TikTok peak)
 *
 * If there are more content items than slots, items overflow to next-day slots.
 */

'use strict';

const dayjs = require('dayjs');
const logger = require('../../utils/logger');

const TODAY = dayjs().format('YYYY-MM-DD');

// Posting slots: { label, time, platform, contentAngle }
const SLOTS = [
  { label: 'morning',   time: '08:00', platform: 'instagram', contentAngle: 1 },  // educational
  { label: 'afternoon', time: '12:30', platform: 'instagram', contentAngle: 3 },  // social proof
  { label: 'evening',   time: '19:00', platform: 'tiktok',    contentAngle: 0 },  // viral/entertainment
];

/**
 * Build a posting schedule from a list of generated social content items.
 *
 * @param {Array} contentItems   Output from socialGenerator (one per product)
 * @param {string} [date]        Date string YYYY-MM-DD (defaults to today)
 * @returns {object}             Schedule object with dated posting slots
 */
function buildContentSchedule(contentItems, date = TODAY) {
  logger.info(`[contentSchedule] Building schedule for ${contentItems.length} content items on ${date}…`);

  const schedule = {
    date,
    generatedAt: new Date().toISOString(),
    totalItems: contentItems.length,
    slots: [],
  };

  contentItems.forEach((item, index) => {
    // Cycle through slots; overflow to next day if more items than slots
    const dayOffset = Math.floor(index / SLOTS.length);
    const slotIndex = index % SLOTS.length;
    const slot = SLOTS[slotIndex];
    const baseDate = dayjs(date).add(dayOffset, 'day');
    let postDateTime = dayjs(`${baseDate.format('YYYY-MM-DD')}T${slot.time}:00`);

    // If the scheduled slot is already in the past, move it forward by day
    // until Buffer can accept it as a future-dated post.
    while (!postDateTime.isAfter(dayjs())) {
      postDateTime = postDateTime.add(1, 'day');
    }

    const scheduledSlot = {
      postAt: postDateTime.toISOString(),
      platform: slot.platform,
      label: slot.label,
      product: item.title || item.keyword,
      category: item.category,
      content: slot.platform === 'tiktok'
        ? {
            type: 'video_script',
            hook: item.tiktok?.hook || '',
            body: item.tiktok?.body || '',
            cta: item.tiktok?.cta || '',
            estimatedDuration: item.tiktok?.duration || '~45 seconds',
          }
        : {
            type: 'image_caption',
            caption: (item.instagram || [])[slot.contentAngle] || (item.instagram || [])[0] || '',
          },
      adHooks: item.adHooks || [],
      status: 'scheduled',
    };

    schedule.slots.push(scheduledSlot);
  });

  logger.info(`[contentSchedule] Schedule built — ${schedule.slots.length} posting slots across ${Math.ceil(contentItems.length / SLOTS.length)} day(s)`);
  return schedule;
}

module.exports = { buildContentSchedule, SLOTS };
