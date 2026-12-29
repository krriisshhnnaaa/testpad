'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const log = require('../util/logger');

function sanitizeSegment(value) {
  const cleaned = String(value || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 64);
  return cleaned || 'default';
}

/**
 * Manages chunked recording file streams strictly in the main process,
 * keeping renderer/preload sandboxed with no direct filesystem access.
 */
class RecordingWriterManager {
  constructor() {
    this.baseDir = '';
    this.streams = new Map();
  }

  init(userDataDir) {
    this.baseDir = path.join(userDataDir, 'recordings');
    fs.mkdirSync(this.baseDir, { recursive: true });
  }

  getSessionDir(quizId, userId) {
    if (!this.baseDir) throw new Error('RecordingWriterManager not initialized');
    const dir = path.resolve(this.baseDir, sanitizeSegment(quizId), sanitizeSegment(userId));
    if (!dir.startsWith(path.resolve(this.baseDir) + path.sep)) {
      throw new Error('Resolved recording path escaped base directory');
    }
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  openSegment({ quizId, userId, extension = 'webm' }) {
    const allowedExt = new Set(['mp4', 'webm']);
    const ext = allowedExt.has(extension) ? extension : 'webm';
    const sessionDir = this.getSessionDir(quizId, userId);
    const fileName = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
    const filePath = path.join(sessionDir, fileName);
    const stream = fs.createWriteStream(filePath, { flags: 'a' });
    const handleId = crypto.randomUUID();

    stream.on('error', (err) => {
      log.error('[RecordingWriter] Stream error for', filePath, err);
    });

    this.streams.set(handleId, { stream, filePath, bytesWritten: 0 });
    return { handleId, filePath };
  }

  writeChunk(handleId, chunk) {
    const entry = this.streams.get(handleId);
    if (!entry) throw new Error('Unknown recording handle');
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    return new Promise((resolve, reject) => {
      entry.stream.write(buffer, (err) => {
        if (err) return reject(err);
        entry.bytesWritten += buffer.length;
        resolve(entry.bytesWritten);
      });
    });
  }

  closeSegment(handleId) {
    const entry = this.streams.get(handleId);
    if (!entry) return Promise.resolve(null);
    this.streams.delete(handleId);

    return new Promise((resolve) => {
      entry.stream.end(() => {
        resolve({ filePath: entry.filePath, bytesWritten: entry.bytesWritten });
      });
    });
  }

  async closeAll() {
    const ids = Array.from(this.streams.keys());
    await Promise.all(ids.map((id) => this.closeSegment(id)));
  }
}

module.exports = new RecordingWriterManager();
