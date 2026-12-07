'use strict';

// 客户端与分发服务共用的枚举。任何一侧新增 profile / 平台 / 资产类型，
// 必须同时改这里，并在 packages/contracts/spec 下更新对应契约文档。
const PROFILES = new Set(['workbuddy-cn', 'workbuddy-ai', 'codebuddy-cn', 'codebuddy-intl']);
const CHANNELS = new Set(['stable', 'beta']);
const PLATFORMS = new Set(['win32', 'darwin', 'linux']);
const ARCHES = new Set(['x64', 'arm64']);
const ASSET_TYPES = new Set(['setup', 'portable', 'dmg', 'deb']);
const INSTALL_MODES = new Set(['installer', 'portable', 'package-manager']);
const MAX_ASSET_BYTES = 2 * 1024 * 1024 * 1024;

module.exports = {
  PROFILES,
  CHANNELS,
  PLATFORMS,
  ARCHES,
  ASSET_TYPES,
  INSTALL_MODES,
  MAX_ASSET_BYTES,
};
