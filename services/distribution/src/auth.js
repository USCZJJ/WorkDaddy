'use strict';

const crypto = require('node:crypto');

function safeEqual(left, right) {
  const a = Buffer.from(String(left || ''));
  const b = Buffer.from(String(right || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function readBearerToken(request) {
  const header = request.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? match[1].trim() : '';
}

function createAuthenticator(options = {}) {
  const publishToken = String(options.publishToken || process.env.DISTRIBUTION_PUBLISH_TOKEN || '').trim();
  const adminToken = String(options.adminToken || process.env.DISTRIBUTION_ADMIN_TOKEN || '').trim();
  if (!publishToken && !adminToken) {
    throw new Error('DISTRIBUTION_PUBLISH_TOKEN or DISTRIBUTION_ADMIN_TOKEN is required');
  }

  return function authenticate(request, requiredScope = 'publish') {
    const token = readBearerToken(request);
    const matchesPublish = publishToken && safeEqual(token, publishToken);
    const matchesAdmin = adminToken && safeEqual(token, adminToken);
    if (!matchesPublish && !matchesAdmin) {
      const error = new Error('管理凭证无效');
      error.statusCode = token ? 403 : 401;
      error.code = token ? 'invalid_token' : 'missing_token';
      throw error;
    }
    if (requiredScope === 'admin' && !matchesAdmin) {
      const error = new Error('当前凭证没有管理员权限');
      error.statusCode = 403;
      error.code = 'insufficient_scope';
      throw error;
    }
    return { scope: matchesAdmin ? 'admin' : 'publish' };
  };
}

module.exports = { createAuthenticator, readBearerToken };
