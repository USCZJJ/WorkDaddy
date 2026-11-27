'use strict';

const path = require('node:path');
const { parseVersion, validateOfficialVersion } = require('./version');

const PROFILES = new Set(['workbuddy-cn', 'workbuddy-ai', 'codebuddy-cn', 'codebuddy-intl']);
const CHANNELS = new Set(['stable', 'beta']);
const PLATFORMS = new Set(['win32', 'darwin', 'linux']);
const ARCHES = new Set(['x64', 'arm64']);
const ASSET_TYPES = new Set(['setup', 'portable', 'dmg', 'deb']);
const INSTALL_MODES = new Set(['installer', 'portable', 'package-manager']);
const MAX_ASSET_BYTES = 2 * 1024 * 1024 * 1024;

function text(value, label, max = 500) {
  if (value == null) return '';
  if (typeof value !== 'string' || value.length > max) throw new Error(`${label} is invalid`);
  return value.trim();
}

function enumValue(value, allowed, label) {
  if (typeof value !== 'string' || !allowed.has(value)) throw new Error(`${label} is invalid`);
  return value;
}

function validateReleaseInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Release body must be an object');
  const product = text(input.product || 'WorkDaddy', 'product', 80);
  const profile = enumValue(input.profile, PROFILES, 'profile');
  const version = String(input.version || '');
  parseVersion(version, 'version');
  const baseOfficialVersion = validateOfficialVersion(input.baseOfficialVersion);
  const channel = enumValue(input.channel || 'stable', CHANNELS, 'channel');
  const rolloutPercent = input.rolloutPercent == null ? 100 : Number(input.rolloutPercent);
  if (!Number.isInteger(rolloutPercent) || rolloutPercent !== 100) {
    throw new Error('MVP only supports rolloutPercent=100');
  }
  const minSupportedVersion = input.minSupportedVersion == null ? null : String(input.minSupportedVersion);
  if (minSupportedVersion) parseVersion(minSupportedVersion, 'minSupportedVersion');
  const assets = Array.isArray(input.assets) ? input.assets.map(validateAssetDescriptor) : [];
  return {
    product,
    profile,
    version,
    baseOfficialVersion,
    channel,
    notes: text(input.notes, 'notes', 10000),
    mandatory: input.mandatory === true,
    minSupportedVersion,
    rolloutPercent,
    createdBy: text(input.createdBy || 'api', 'createdBy', 120) || 'api',
    assets,
  };
}

function validateAssetDescriptor(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Asset descriptor must be an object');
  const id = text(input.id, 'asset.id', 120);
  if (!id || !/^[a-zA-Z0-9._-]+$/.test(id)) throw new Error('asset.id is invalid');
  const platform = enumValue(input.platform, PLATFORMS, 'asset.platform');
  const arch = enumValue(input.arch, ARCHES, 'asset.arch');
  const type = enumValue(input.type, ASSET_TYPES, 'asset.type');
  const fileName = path.basename(text(input.fileName, 'asset.fileName', 255));
  if (!fileName || fileName === '.' || fileName === '..' || fileName !== text(input.fileName, 'asset.fileName', 255)) {
    throw new Error('asset.fileName must be a plain file name');
  }
  const installMode = input.installMode == null ? (type === 'portable' ? 'portable' : 'installer') : enumValue(input.installMode, INSTALL_MODES, 'asset.installMode');
  return {
    id,
    platform,
    arch,
    type,
    fileName,
    installMode,
    minOs: input.minOs == null ? null : text(input.minOs, 'asset.minOs', 120),
  };
}

module.exports = {
  PROFILES,
  CHANNELS,
  PLATFORMS,
  ARCHES,
  ASSET_TYPES,
  INSTALL_MODES,
  MAX_ASSET_BYTES,
  validateReleaseInput,
  validateAssetDescriptor,
};
