const fs = require('fs');
const path = require('path');

const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  dim: '\x1b[2m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  red: '\x1b[31m'
};

class Logger {
  constructor(options = {}) {
    const opts = typeof options === 'string'
      ? { logFilePath: options, append: false }
      : (options || {});
    this.logFilePath = opts.logFilePath || path.join(__dirname, '..', 'reports', 'execution.log');
    this.memoryLogs = [];

    const dir = path.dirname(this.logFilePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    if (!opts.append || !fs.existsSync(this.logFilePath)) {
      fs.writeFileSync(this.logFilePath, `=== OZEROUTE QA AUTOMATION LOG - ${new Date().toISOString()} ===\n\n`, 'utf8');
    }
  }

  log(category, message, details = '') {
    const timestamp = new Date().toISOString();
    const formattedCategory = `[${category.toUpperCase()}]`.padEnd(14);
    const rawLine = `[${timestamp}] ${formattedCategory} ${message}${details ? ' | Détails: ' + details : ''}`;
    
    this.memoryLogs.push({ timestamp, category, message, details, raw: rawLine });
    fs.appendFileSync(this.logFilePath, rawLine + '\n', 'utf8');

    let color = colors.reset;
    if (category.includes('SUCCESS') || category.includes('PASS')) color = colors.green;
    else if (category.includes('WARN') || category.includes('ANOMAL') || category.includes('BUG') || category.includes('SÉCURITÉ')) color = colors.yellow;
    else if (category.includes('FAIL') || category.includes('ERROR')) color = colors.red;
    else if (category.includes('RÉSEAU') || category.includes('TIERS')) color = colors.magenta;

    console.log(`${colors.dim}[${timestamp.substring(11, 19)}]${colors.reset} ${color}${formattedCategory}${colors.reset} ${message}`);
    if (details) {
      console.log(`  ${colors.dim}↳ ${details}${colors.reset}`);
    }
  }

  info(msg, details = '') { this.log('INFO', msg, details); }
  pass(msg, details = '') { this.log('PASS', msg, details); }
  fail(msg, details = '') { this.log('FAIL', msg, details); }
  warn(msg, details = '') { this.log('WARN', msg, details); }
  capture(msg, details = '') { this.log('CAPTURE', msg, details); }

  getEntries() {
    return this.memoryLogs;
  }
}

module.exports = Logger;
