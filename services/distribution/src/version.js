'use strict';

// 兼容入口：版本比较的唯一实现已迁到 packages/contracts/src/version.js。
// 保留本文件是为了让 server.js / store.js 继续 require('./version') 而不必改动。
module.exports = require('../../../packages/contracts/src/version');
