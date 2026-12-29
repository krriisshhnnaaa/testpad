'use strict';

const log = require('electron-log');

log.transports.file.level = 'info';
log.transports.console.level = process.env.NODE_ENV === 'development' ? 'debug' : 'info';

module.exports = log;
