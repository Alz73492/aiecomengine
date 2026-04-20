/**
 * modules/scheduler/index.js
 *
 * Barrel export for the scheduler module.
 */

'use strict';

const { buildContentSchedule, SLOTS } = require('./contentSchedule');

module.exports = { buildContentSchedule, SLOTS };
