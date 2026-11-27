'use strict';

const { previewPackage } = require('../../scripts/automation-packages');
const { CAPABILITIES } = require('../../scripts/automation');

const MAX_PACKAGE_BYTES = 1024 * 1024;

function parsePackageBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new Error('Plugin package is empty');
  if (buffer.length > MAX_PACKAGE_BYTES) throw new Error(`Plugin package exceeds ${MAX_PACKAGE_BYTES} bytes`);
  let document;
  try {
    document = JSON.parse(buffer.toString('utf8').replace(/^\uFEFF/, ''));
  } catch (_) {
    throw new Error('Plugin package must be valid JSON');
  }
  if (!document || typeof document !== 'object' || Array.isArray(document)) throw new Error('Plugin package must be a JSON object');
  return document;
}

function createValidationRuntime(document) {
  const requires = document.requires || {};
  const capabilities = new Set(CAPABILITIES.filter((item) => item.available !== false).map((item) => item.id));
  for (const item of requires.capabilities || []) capabilities.add(item);
  return {
    version: '999.999.999',
    profileId: Array.isArray(requires.profiles) && requires.profiles.length ? requires.profiles[0] : undefined,
    platform: Array.isArray(requires.platforms) && requires.platforms.length ? requires.platforms[0] : undefined,
    capabilities: [...capabilities],
  };
}

function validatePackageBuffer(buffer) {
  const document = parsePackageBuffer(buffer);
  let preview;
  try {
    preview = previewPackage(buffer, { runtime: createValidationRuntime(document) });
  } catch (error) {
    error.statusCode = error.statusCode || 422;
    error.code = error.code || 'invalid_plugin_package';
    throw error;
  }
  const blockingIssues = (preview.issues || []).filter((issue) => issue.code !== 'input_required');
  if (blockingIssues.length) {
    const error = new Error('Plugin package failed validation');
    error.statusCode = 422;
    error.code = 'invalid_plugin_package';
    error.details = blockingIssues;
    throw error;
  }
  return {
    document,
    preview,
    sha256: preview.sha256,
    sizeBytes: buffer.length,
  };
}

function packageMetadata(result) {
  const { document, preview } = result;
  return {
    id: document.id,
    version: document.version,
    name: document.name,
    description: document.description || '',
    author: document.author || '',
    license: document.license || '',
    tags: document.tags || [],
    requires: document.requires,
    analysis: preview.analysis,
    inputs: document.inputs || {},
    defaultEnabled: false,
  };
}

module.exports = {
  MAX_PACKAGE_BYTES,
  parsePackageBuffer,
  validatePackageBuffer,
  packageMetadata,
};
