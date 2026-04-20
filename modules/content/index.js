/**
 * modules/content/index.js
 *
 * Barrel export for the content generation module.
 */

'use strict';

const { generateListing, generateListings } = require('./listingGenerator');
const { generateSocialContent, generateSocialBatch } = require('./socialGenerator');
const { generateEmailFlows } = require('./emailGenerator');
const { generateVideosForSchedule, isVideoGenerationEnabled } = require('./videoGenerator');
const { isBufferConfigured, publishScheduleToBuffer } = require('./bufferPublisher');

module.exports = {
  generateListing,
  generateListings,
  generateSocialContent,
  generateSocialBatch,
  generateEmailFlows,
  generateVideosForSchedule,
  isVideoGenerationEnabled,
  isBufferConfigured,
  publishScheduleToBuffer,
};
