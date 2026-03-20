'use strict';

const fs = require('fs');
const path = require('path');

let _logPath = null;

function init(logPath) {
  _logPath = logPath;
  if (!fs.existsSync(logPath)) {
    fs.mkdirSync(logPath, { recursive: true });
  }
}

function _logFile() {
  const today = new Date().toISOString().slice(0, 10); // yyyy-mm-dd
  return path.join(_logPath || 'C:\\_GflowRC\\logs', `gflowrc-${today}.log`);
}

function _format(level, msg, data) {
  const ts = new Date().toISOString();
  let line = `[${ts}] [${level}] ${msg}`;
  if (data !== undefined) {
    try {
      line += ' ' + JSON.stringify(data);
    } catch {
      line += ' [no serializable]';
    }
  }
  return line;
}

function _write(level, msg, data) {
  const line = _format(level, msg, data);
  console.log(line);
  if (_logPath) {
    try {
      fs.appendFileSync(_logFile(), line + '\n', 'utf8');
    } catch {
      // no interrumpir el flujo si falla el log
    }
  }
}

module.exports = {
  init,
  info:  (msg, data) => _write('INFO ', msg, data),
  warn:  (msg, data) => _write('WARN ', msg, data),
  error: (msg, data) => _write('ERROR', msg, data),
};
