'use strict';

const fs = require('fs');
const path = require('path');
const axios = require('axios');
const FormData = require('form-data');
const config = require('../config');
const log = require('../util/logger');
const { uploadDb, UPLOAD_STATUS } = require('./db');

async function withRetry(fn, maxRetries, baseDelayMs = 1500) {
  let lastError;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastError = err;
      log.warn(`[Uploader] Attempt ${attempt}/${maxRetries} failed:`, err.message);
      if (attempt < maxRetries) {
        const delay = baseDelayMs * Math.pow(2, attempt - 1);
        await new Promise((r) => setTimeout(r, delay));
      }
    }
  }
  throw lastError;
}

class UploadQueueService {
  constructor() {
    this.timer = null;
    this.isProcessing = false;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.processPending().catch((err) => {
        log.error('[Uploader] Poll cycle error:', err);
      });
    }, config.upload.pollIntervalMs);
    log.info('[Uploader] Queue started (interval ms:', config.upload.pollIntervalMs, ')');
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async uploadSingleFile(filePath, quizId, userId) {
    if (!config.uploadPresignUrl) {
      throw new Error('UPLOAD_PRESIGN_URL is not configured; segment kept locally in SQLite queue.');
    }
    if (!fs.existsSync(filePath)) {
      throw new Error(`Recording file missing on disk: ${filePath}`);
    }

    const presignUrl = new URL(config.uploadPresignUrl);
    presignUrl.searchParams.set('quizId', quizId);
    presignUrl.searchParams.set('userId', userId);
    presignUrl.searchParams.set('filename', path.basename(filePath));

    const presignResp = await axios.get(presignUrl.toString(), {
      timeout: config.upload.requestTimeoutMs,
    });
    const targetUrl = presignResp.data?.url;
    const fields = presignResp.data?.fields || {};
    if (!targetUrl) {
      throw new Error('Presign endpoint did not return a target upload URL.');
    }

    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) {
      form.append(k, String(v));
    }
    form.append('file', fs.createReadStream(filePath));

    await axios.post(targetUrl, form, {
      headers: form.getHeaders(),
      timeout: config.upload.requestTimeoutMs,
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
    });
  }

  async uploadRecord(record) {
    let meta;
    try {
      meta = JSON.parse(record.data);
    } catch {
      meta = { path: '', attempts: 0 };
    }
    if (!meta.path) {
      await uploadDb.updateStatus(record.id, UPLOAD_STATUS.FAILED, {
        ...meta,
        lastError: 'Missing file path in record metadata',
      });
      return;
    }

    if (!config.uploadPresignUrl) {
      log.debug('[Uploader] Skipping upload for record', record.id, '(no UPLOAD_PRESIGN_URL set)');
      return;
    }

    try {
      await withRetry(
        () => this.uploadSingleFile(meta.path, record.quizId, record.userId),
        config.upload.maxRetries
      );
      await uploadDb.updateStatus(record.id, UPLOAD_STATUS.UPLOADED, {
        ...meta,
        uploadedAt: Date.now(),
        lastError: null,
      });
      log.info('[Uploader] Uploaded record', record.id, meta.path);
    } catch (err) {
      const attempts = (meta.attempts || 0) + 1;
      const status = attempts >= config.upload.maxRetries ? UPLOAD_STATUS.FAILED : UPLOAD_STATUS.PENDING;
      await uploadDb.updateStatus(record.id, status, {
        ...meta,
        attempts,
        lastError: err.message,
      });
      log.error('[Uploader] Failed record', record.id, ':', err.message);
    }
  }

  async processPending() {
    if (this.isProcessing) return;
    this.isProcessing = true;
    try {
      const rows = await uploadDb.getReadyRecords(Date.now(), 10);
      for (const row of rows) {
        await this.uploadRecord(row);
      }
    } finally {
      this.isProcessing = false;
    }
  }

  async forceUploadSession(userId, quizId) {
    const rows = await uploadDb.getPendingForSession(userId, quizId);
    for (const row of rows) {
      await uploadDb.markReadyForUpload(row.id);
      await this.uploadRecord(row);
    }
    return rows.length;
  }
}

module.exports = new UploadQueueService();
