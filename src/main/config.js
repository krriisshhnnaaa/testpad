'use strict';

const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

function parseBool(value, fallback) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
}

function parseIntOr(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function parseList(value) {
  if (!value) return [];
  return String(value)
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

const config = {
  env: process.env.NODE_ENV || 'production',
  allowedExamHosts: parseList(process.env.ALLOWED_EXAM_HOSTS),
  uploadPresignUrl: process.env.UPLOAD_PRESIGN_URL || '',
  staticUploadBaseUrl: process.env.STATIC_UPLOAD_BASE_URL || '',
  remoteConfigUrl: process.env.REMOTE_CONFIG_URL || '',
  updateFeedUrl: process.env.UPDATE_FEED_URL || '',
  examWindow: {
    kiosk: parseBool(process.env.EXAM_KIOSK_MODE, false),
    contentProtection: parseBool(process.env.EXAM_CONTENT_PROTECTION, true),
    allowDevTools: parseBool(process.env.EXAM_ALLOW_DEVTOOLS, false),
    fullscreenCheckIntervalMs: 5000,
  },
  upload: {
    pollIntervalMs: parseIntOr(process.env.UPLOAD_POLL_INTERVAL_MS, 15000),
    maxRetries: parseIntOr(process.env.UPLOAD_MAX_RETRIES, 5),
    segmentWaitSeconds: parseIntOr(process.env.UPLOAD_SEGMENT_WAIT_SECONDS, 120),
    requestTimeoutMs: 120000,
  },
};

module.exports = config;
