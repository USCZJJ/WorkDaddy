'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

// 后端 package-validator 需要的自动化校验器文件。清单只在这里维护一份。
const FILES = [
  'automation.js',
  'automation-packages.js',
  'automation-compatibility.js',
  'toast-options.js',
  'automation-model.js',
];

function targetDir() {
  return path.join(ROOT, 'packages', 'contracts', 'vendor', 'automation');
}

function sync() {
  const dir = targetDir();
  fs.mkdirSync(dir, { recursive: true });
  for (const file of FILES) {
    fs.copyFileSync(path.join(ROOT, 'scripts', file), path.join(dir, file));
    console.log(`synced ${file}`);
  }
}

if (require.main === module) sync();

module.exports = { ROOT, FILES, targetDir, sync };
