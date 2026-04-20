/**
 * utils/logger.js
 *
 * Winston-based logger used across every module. Outputs structured logs with
 * timestamps so we can tail the process or pipe to a log aggregator later.
 * In production you'd add a file transport; for now console is sufficient.
 */

'use strict';

const { createLogger, format, transports } = require('winston');
const { combine, timestamp, printf, colorize, errors } = format;

// Custom log line format: "[2024-01-15 08:32:11] INFO  productPipeline — message"
const logFormat = printf(({ level, message, timestamp, label, stack }) => {
  const src = label ? `${label} — ` : '';
  return `[${timestamp}] ${level.toUpperCase().padEnd(5)} ${src}${stack || message}`;
});

const logger = createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: combine(
    errors({ stack: true }),   // capture stack traces on Error objects
    timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    logFormat
  ),
  transports: [
    new transports.Console({
      format: combine(
        colorize({ all: true }),
        errors({ stack: true }),
        timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
        logFormat
      ),
    }),
  ],
});

/**
 * Returns a child logger tagged with a module label so log lines are easy to
 * filter: logger.child('productPipeline')
 */
logger.child = (label) =>
  logger.child ? Object.assign(Object.create(logger), {
    info: (msg, meta) => logger.info(msg, { label, ...meta }),
    warn: (msg, meta) => logger.warn(msg, { label, ...meta }),
    error: (msg, meta) => logger.error(msg, { label, ...meta }),
    debug: (msg, meta) => logger.debug(msg, { label, ...meta }),
  }) : logger;

module.exports = logger;
