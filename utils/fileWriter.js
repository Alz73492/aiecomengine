/**
 * utils/fileWriter.js
 *
 * Thin wrapper around fs-extra for writing pipeline outputs to disk.
 * All outputs are date-stamped JSON or Markdown files under outputs/.
 * Using fs-extra ensures the directory exists before we write (no manual mkdirp).
 */

'use strict';

const fse = require('fs-extra');
const path = require('path');
const dayjs = require('dayjs');
const logger = require('./logger');

const TODAY = dayjs().format('YYYY-MM-DD');

/**
 * Write a JSON object to a file, creating parent directories as needed.
 * @param {string} filePath  Absolute or relative path (relative = project root)
 * @param {object} data      Plain object — will be pretty-printed
 * @returns {Promise<string>} Resolved path of the written file
 */
async function writeJSON(filePath, data) {
  const resolved = path.resolve(filePath);
  await fse.ensureDir(path.dirname(resolved));
  await fse.writeJSON(resolved, data, { spaces: 2 });
  logger.info(`[fileWriter] Wrote JSON → ${resolved}`);
  return resolved;
}

/**
 * Write raw text (e.g. Markdown) to a file.
 * @param {string} filePath
 * @param {string} content
 * @returns {Promise<string>}
 */
async function writeText(filePath, content) {
  const resolved = path.resolve(filePath);
  await fse.ensureDir(path.dirname(resolved));
  await fse.writeFile(resolved, content, 'utf8');
  logger.info(`[fileWriter] Wrote text → ${resolved}`);
  return resolved;
}

/**
 * Read a JSON file. Returns null (and logs a warning) if the file doesn't exist
 * rather than throwing — useful for pipelines that depend on previous runs.
 * @param {string} filePath
 * @returns {Promise<object|null>}
 */
async function readJSON(filePath) {
  const resolved = path.resolve(filePath);
  const exists = await fse.pathExists(resolved);
  if (!exists) {
    logger.warn(`[fileWriter] File not found: ${resolved}`);
    return null;
  }
  return fse.readJSON(resolved);
}

/**
 * Convenience: return today's date string (YYYY-MM-DD) for file naming.
 */
function today() {
  return TODAY;
}

module.exports = { writeJSON, writeText, readJSON, today };
