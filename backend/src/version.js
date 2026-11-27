'use strict';

const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const OFFICIAL_VERSION_RE = /^[0-9xX*]+(?:\.[0-9xX*]+){2,3}$/;

function parseVersion(value, label = 'version') {
  if (typeof value !== 'string' || !SEMVER_RE.test(value)) {
    throw new Error(`${label} must use major.minor.patch format`);
  }
  const parts = value.split('.').map(Number);
  if (!parts.every(Number.isSafeInteger)) throw new Error(`${label} is out of range`);
  return parts;
}

function compareVersions(left, right) {
  const a = parseVersion(left, 'version');
  const b = parseVersion(right, 'version');
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] > b[index] ? 1 : -1;
  }
  return 0;
}

function validateOfficialVersion(value) {
  if (typeof value !== 'string' || !OFFICIAL_VERSION_RE.test(value.trim())) {
    throw new Error('baseOfficialVersion must look like 1.2.23 or 1.x.xx');
  }
  return value.trim();
}

module.exports = {
  SEMVER_RE,
  parseVersion,
  compareVersions,
  validateOfficialVersion,
};
