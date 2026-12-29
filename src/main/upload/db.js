'use strict';

const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3');
const log = require('../util/logger');

const UPLOAD_STATUS = Object.freeze({
  PENDING: 0,
  UPLOADED: 1,
  FAILED: 2,
});

class UploadDatabase {
  constructor() {
    this.db = null;
    this.dbPath = '';
  }

  init(userDataDir) {
    if (this.db) return Promise.resolve();
    fs.mkdirSync(userDataDir, { recursive: true });
    this.dbPath = path.join(userDataDir, 'uploads.sqlite');

    return new Promise((resolve, reject) => {
      this.db = new sqlite3.Database(this.dbPath, (err) => {
        if (err) {
          log.error('[UploadDB] Failed to open SQLite database:', err);
          return reject(err);
        }
        const ddl = `
          CREATE TABLE IF NOT EXISTS Uploads (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            quizId TEXT NOT NULL,
            userId TEXT NOT NULL,
            data TEXT NOT NULL,
            uploaded INTEGER NOT NULL DEFAULT 0,
            max_wait INTEGER,
            createdAt INTEGER NOT NULL,
            updatedAt INTEGER NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_uploads_pending
            ON Uploads (uploaded, max_wait);
        `;
        this.db.exec(ddl, (execErr) => {
          if (execErr) {
            log.error('[UploadDB] Schema creation failed:', execErr);
            return reject(execErr);
          }
          log.info('[UploadDB] Initialized at', this.dbPath);
          resolve();
        });
      });
    });
  }

  createRecord({ quizId, userId, filePath, maxWaitMs = null }) {
    const now = Date.now();
    const payload = JSON.stringify({ path: filePath, attempts: 0, lastError: null });
    return new Promise((resolve, reject) => {
      this.db.run(
        `INSERT INTO Uploads (quizId, userId, data, uploaded, max_wait, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [String(quizId), String(userId), payload, UPLOAD_STATUS.PENDING, maxWaitMs, now, now],
        function onRun(err) {
          if (err) return reject(err);
          resolve(this.lastID);
        }
      );
    });
  }

  markReadyForUpload(id) {
    const now = Date.now();
    return new Promise((resolve, reject) => {
      this.db.run(
        `UPDATE Uploads SET max_wait = NULL, updatedAt = ? WHERE id = ?`,
        [now, Number(id)],
        (err) => (err ? reject(err) : resolve())
      );
    });
  }

  getReadyRecords(now = Date.now(), limit = 10) {
    return new Promise((resolve, reject) => {
      this.db.all(
        `SELECT * FROM Uploads
         WHERE uploaded = ? AND (max_wait IS NULL OR max_wait <= ?)
         ORDER BY createdAt ASC
         LIMIT ?`,
        [UPLOAD_STATUS.PENDING, now, limit],
        (err, rows) => (err ? reject(err) : resolve(rows || []))
      );
    });
  }

  getPendingForSession(userId, quizId) {
    return new Promise((resolve, reject) => {
      this.db.all(
        `SELECT * FROM Uploads
         WHERE uploaded = ? AND userId = ? AND quizId = ?
         ORDER BY createdAt ASC`,
        [UPLOAD_STATUS.PENDING, String(userId), String(quizId)],
        (err, rows) => (err ? reject(err) : resolve(rows || []))
      );
    });
  }

  updateStatus(id, status, dataObj) {
    const now = Date.now();
    const payload = typeof dataObj === 'string' ? dataObj : JSON.stringify(dataObj);
    return new Promise((resolve, reject) => {
      this.db.run(
        `UPDATE Uploads SET uploaded = ?, data = ?, updatedAt = ? WHERE id = ?`,
        [status, payload, now, Number(id)],
        (err) => (err ? reject(err) : resolve())
      );
    });
  }

  close() {
    if (!this.db) return Promise.resolve();
    const dbRef = this.db;
    this.db = null;
    return new Promise((resolve) => {
      dbRef.close((err) => {
        if (err) log.warn('[UploadDB] Close error:', err);
        resolve();
      });
    });
  }
}

module.exports = {
  uploadDb: new UploadDatabase(),
  UPLOAD_STATUS,
};
