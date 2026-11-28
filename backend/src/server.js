'use strict';

const http = require('node:http');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const { createStore } = require('./store');
const { createAuthenticator } = require('./auth');
const { parseVersion } = require('./version');
const { validateReleaseInput, PROFILES, CHANNELS, PLATFORMS, ARCHES, ASSET_TYPES, MAX_ASSET_BYTES } = require('./validation');
const { ensureDirectory, resolveStoragePath, createStorageKey, writeBuffer, writeStream } = require('./storage');
const { validatePackageBuffer, packageMetadata, MAX_PACKAGE_BYTES } = require('./package-validator');

const JSON_BODY_LIMIT = 2 * 1024 * 1024;
const REQUEST_ID_RE = /^[a-zA-Z0-9._-]{1,120}$/;

class HttpError extends Error {
  constructor(statusCode, code, message, details) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

function requestIdFor(request) {
  const supplied = request.headers['x-request-id'];
  return typeof supplied === 'string' && REQUEST_ID_RE.test(supplied)
    ? supplied
    : crypto.randomUUID();
}

function sendJson(response, statusCode, body, headers = {}) {
  const bytes = Buffer.from(JSON.stringify(body));
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': bytes.length,
    'Cache-Control': statusCode >= 400 ? 'no-store' : 'public, max-age=0, must-revalidate',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  response.end(bytes);
}

function errorBody(error, requestId) {
  const status = Number.isInteger(error.statusCode) ? error.statusCode : 500;
  return {
    status,
    body: {
      ok: false,
      error: {
        code: error.code || (status >= 500 ? 'internal_error' : 'bad_request'),
        message: status >= 500 ? '服务器暂时无法处理请求' : error.message,
        ...(error.details ? { details: error.details } : {}),
        requestId,
      },
    },
  };
}

async function readBody(request, limit = JSON_BODY_LIMIT) {
  const headerSize = Number(request.headers['content-length']);
  if (Number.isFinite(headerSize) && headerSize > limit) {
    request.resume();
    throw new HttpError(413, 'payload_too_large', `请求内容超过 ${limit} 字节`);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'payload_too_large', `请求内容超过 ${limit} 字节`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(request, limit = JSON_BODY_LIMIT) {
  const bytes = await readBody(request, limit);
  if (!bytes.length) throw new HttpError(400, 'empty_body', '请求内容不能为空');
  const contentType = String(request.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') throw new HttpError(415, 'unsupported_media_type', '请求必须使用 application/json');
  try {
    return { value: JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')), bytes };
  } catch (_) {
    throw new HttpError(400, 'invalid_json', '请求内容不是有效的 JSON');
  }
}

function etagFor(value) {
  const hash = crypto.createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
  return `"${hash}"`;
}

function isNotModified(request, tag) {
  return String(request.headers['if-none-match'] || '').split(',').map((value) => value.trim()).includes(tag);
}

function sendCacheableJson(request, response, body) {
  const tag = etagFor(body);
  if (isNotModified(request, tag)) {
    response.writeHead(304, { ETag: tag, 'Cache-Control': 'public, max-age=0, must-revalidate' });
    response.end();
    return;
  }
  sendJson(response, 200, body, { ETag: tag });
}

function rangeFor(value, size) {
  if (!value) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim());
  if (!match || (!match[1] && !match[2])) return false;
  let start;
  let end;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return false;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) return false;
  return { start, end: Math.min(end, size - 1) };
}

function filenameHeader(fileName) {
  const fallback = fileName.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

async function streamFile(request, response, filePath, options) {
  const stat = await fsp.stat(filePath);
  const tag = `"${options.sha256}"`;
  if (isNotModified(request, tag)) {
    response.writeHead(304, { ETag: tag, 'Cache-Control': options.cacheControl || 'public, max-age=31536000, immutable' });
    response.end();
    return;
  }
  const range = rangeFor(request.headers.range, stat.size);
  if (range === false) {
    response.writeHead(416, { 'Content-Range': `bytes */${stat.size}`, 'Accept-Ranges': 'bytes', ETag: tag });
    response.end();
    return;
  }
  const status = range ? 206 : 200;
  const start = range ? range.start : 0;
  const end = range ? range.end : stat.size - 1;
  const headers = {
    'Content-Type': options.contentType || 'application/octet-stream',
    'Content-Length': Math.max(0, end - start + 1),
    'Content-Disposition': filenameHeader(options.fileName),
    'Accept-Ranges': 'bytes',
    ETag: tag,
    'Cache-Control': options.cacheControl || 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
  };
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
  response.writeHead(status, headers);
  if (request.method === 'HEAD' || stat.size === 0) {
    response.end();
    return;
  }
  const stream = fs.createReadStream(filePath, { start, end });
  stream.on('error', () => response.destroy());
  stream.pipe(response);
}

function releaseResponse(release) {
  if (!release) return null;
  return {
    id: release.id,
    product: release.product,
    profile: release.profile,
    version: release.version,
    baseOfficialVersion: release.base_official_version,
    channel: release.channel,
    status: release.status,
    notes: release.notes,
    mandatory: Boolean(release.mandatory),
    minSupportedVersion: release.min_supported_version,
    rolloutPercent: release.rollout_percent,
    createdBy: release.created_by,
    createdAt: release.created_at,
    publishedAt: release.published_at,
    yankedAt: release.yanked_at,
    assets: (release.assets || []).map((asset) => ({
      id: asset.id,
      platform: asset.platform,
      arch: asset.arch,
      type: asset.type,
      fileName: asset.file_name,
      installMode: asset.install_mode,
      minOs: asset.min_os,
      size: asset.size_bytes,
      sha256: asset.sha256,
      status: asset.status,
    })),
  };
}

function publicPlugin(plugin, publicBaseUrl) {
  return {
    id: plugin.id,
    version: plugin.version,
    status: plugin.status,
    name: plugin.name,
    description: plugin.description,
    author: plugin.author,
    license: plugin.license,
    tags: plugin.tags,
    requires: plugin.requires,
    analysis: plugin.analysis,
    inputs: plugin.inputs,
    compatible: plugin.compatible,
    defaultEnabled: false,
    sha256: plugin.sha256,
    size: plugin.sizeBytes,
    releaseNotes: plugin.releaseNotes,
    publishedAt: plugin.publishedAt,
    artifactUrl: `${publicBaseUrl}/api/v1/plugins/${encodeURIComponent(plugin.id)}/${encodeURIComponent(plugin.version)}/artifact`,
  };
}

function validateUpdateQuery(searchParams) {
  const product = searchParams.get('product') || 'WorkDaddy';
  const profile = searchParams.get('profile') || '';
  const platform = searchParams.get('platform') || '';
  const arch = searchParams.get('arch') || '';
  const channel = searchParams.get('channel') || 'stable';
  const currentVersion = searchParams.get('currentVersion') || '';
  if (typeof product !== 'string' || !/^[a-zA-Z0-9 _-]{1,80}$/.test(product)) throw new HttpError(400, 'invalid_product', 'product 参数无效');
  if (!PROFILES.has(profile)) throw new HttpError(400, 'invalid_profile', 'profile 参数无效');
  if (!PLATFORMS.has(platform)) throw new HttpError(400, 'invalid_platform', 'platform 参数无效');
  if (!ARCHES.has(arch)) throw new HttpError(400, 'invalid_arch', 'arch 参数无效');
  if (!CHANNELS.has(channel)) throw new HttpError(400, 'invalid_channel', 'channel 参数无效');
  try { parseVersion(currentVersion, 'currentVersion'); } catch (error) { throw new HttpError(400, 'invalid_current_version', error.message); }
  return { product, profile, platform, arch, channel, currentVersion };
}

function validateDownloadQuery(searchParams) {
  const product = searchParams.get('product') || 'WorkDaddy';
  const profile = searchParams.get('profile') || '';
  const platform = searchParams.get('platform') || '';
  const arch = searchParams.get('arch') || '';
  const channel = searchParams.get('channel') || 'stable';
  const defaultType = { win32: 'setup', darwin: 'dmg', linux: 'deb' }[platform] || '';
  const type = searchParams.get('type') || defaultType;
  if (typeof product !== 'string' || !/^[a-zA-Z0-9 _-]{1,80}$/.test(product)) throw new HttpError(400, 'invalid_product', 'product 参数无效');
  if (!PROFILES.has(profile)) throw new HttpError(400, 'invalid_profile', 'profile 参数无效');
  if (!PLATFORMS.has(platform)) throw new HttpError(400, 'invalid_platform', 'platform 参数无效');
  if (!ARCHES.has(arch)) throw new HttpError(400, 'invalid_arch', 'arch 参数无效');
  if (!CHANNELS.has(channel)) throw new HttpError(400, 'invalid_channel', 'channel 参数无效');
  if (!ASSET_TYPES.has(type)) throw new HttpError(400, 'invalid_asset_type', 'type 参数无效');
  return { product, profile, platform, arch, channel, type };
}

function validatePluginQuery(searchParams) {
  const query = {
    profile: searchParams.get('profile') || '',
    platform: searchParams.get('platform') || '',
    clientVersion: searchParams.get('clientVersion') || '',
    compatibleOnly: searchParams.get('compatibleOnly') === 'true' || searchParams.get('compatibleOnly') === '1',
  };
  if (query.profile && !PROFILES.has(query.profile)) throw new HttpError(400, 'invalid_profile', 'profile 参数无效');
  if (query.platform && !PLATFORMS.has(query.platform)) throw new HttpError(400, 'invalid_platform', 'platform 参数无效');
  if (query.clientVersion) {
    try { parseVersion(query.clientVersion, 'clientVersion'); } catch (error) { throw new HttpError(400, 'invalid_client_version', error.message); }
  }
  return query;
}

function createDistributionServer(options = {}) {
  const dataDir = path.resolve(options.dataDir || process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
  const assetDir = path.resolve(options.assetDir || process.env.ASSET_DIR || path.join(__dirname, '..', 'assets'));
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(assetDir, { recursive: true });
  const store = options.store || createStore({ dbPath: options.dbPath || process.env.DB_PATH || path.join(dataDir, 'distribution.sqlite') });
  const authenticate = options.authenticate || createAuthenticator(options);
  const publicBaseUrl = String(options.publicBaseUrl || process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');
  const appBaseUrl = publicBaseUrl || 'http://localhost:8080';
  const server = http.createServer(async (request, response) => {
    const requestId = requestIdFor(request);
    response.setHeader('X-Request-Id', requestId);
    let url;
    try {
      url = new URL(request.url, 'http://localhost');
      const method = request.method || 'GET';
      const pathname = decodeURI(url.pathname);

      if (pathname === '/healthz' && method === 'GET') {
        store.db.prepare('SELECT 1').get();
        await ensureDirectory(assetDir);
        return sendJson(response, 200, { ok: true, service: 'workdaddy-distribution', database: 'ok', storage: 'ok' });
      }

      if (pathname.startsWith('/api/v1/admin/')) authenticate(request, 'publish');

      if (pathname === '/api/v1/updates/latest' && method === 'GET') {
        const query = validateUpdateQuery(url.searchParams);
        const manifest = store.updateManifest(query, appBaseUrl);
        return sendCacheableJson(request, response, manifest);
      }

      // 固定不变的下载别名：永远指向符合目标平台的最新已发布安装包。
      // 直接流式返回（不重定向），保留 Range / ETag / SHA-256 校验链路。
      if (pathname === '/api/v1/updates/latest/download' && ['GET', 'HEAD'].includes(method)) {
        const query = validateDownloadQuery(url.searchParams);
        const release = store.latestRelease(query);
        if (!release) throw new HttpError(404, 'no_published_release', '当前没有已发布的安装包');
        const storedRelease = store.getRelease(release.id);
        const asset = (storedRelease.assets || []).find(
          (item) => item.platform === query.platform && item.arch === query.arch && item.type === query.type,
        );
        if (!asset) throw new HttpError(404, 'asset_not_found', `最新版本没有 ${query.type} 类型的安装包`);
        const publicAsset = store.getPublicAsset(asset.id);
        if (!publicAsset) throw new HttpError(404, 'asset_not_found', '安装包尚未发布');
        const filePath = resolveStoragePath(assetDir, publicAsset.storage_key);
        return await streamFile(request, response, filePath, {
          sha256: publicAsset.sha256,
          fileName: publicAsset.file_name,
          cacheControl: 'no-cache',
        });
      }

      const assetMatch = /^\/api\/v1\/updates\/assets\/([a-zA-Z0-9._-]+)$/.exec(pathname);
      if (assetMatch && ['GET', 'HEAD'].includes(method)) {
        const storedAsset = store.getAsset(assetMatch[1]);
        if (!storedAsset) throw new HttpError(404, 'asset_not_found', '安装包不存在');
        if (storedAsset.release_status === 'yanked') throw new HttpError(410, 'asset_yanked', '安装包已撤回');
        const asset = store.getPublicAsset(assetMatch[1]);
        if (!asset) throw new HttpError(404, 'asset_not_found', '安装包尚未发布');
        const filePath = resolveStoragePath(assetDir, asset.storage_key);
        return await streamFile(request, response, filePath, { sha256: asset.sha256, fileName: asset.file_name });
      }

      if (pathname === '/api/v1/plugins/catalog' && method === 'GET') {
        const query = validatePluginQuery(url.searchParams);
        query.publicBaseUrl = appBaseUrl;
        return sendCacheableJson(request, response, {
          ok: true,
          plugins: store.pluginCatalog(query).map((plugin) => publicPlugin(plugin, appBaseUrl)),
        });
      }

      const pluginArtifactMatch = /^\/api\/v1\/plugins\/(.+)\/([^/]+)\/artifact$/.exec(pathname);
      if (pluginArtifactMatch && ['GET', 'HEAD'].includes(method)) {
        const pluginId = decodeURIComponent(pluginArtifactMatch[1]);
        const version = decodeURIComponent(pluginArtifactMatch[2]);
        const storedPlugin = store.getPlugin(pluginId, version, false);
        if (storedPlugin && storedPlugin.status === 'yanked') throw new HttpError(410, 'plugin_yanked', '插件版本已撤回');
        const artifact = store.findPluginArtifact(pluginId, version);
        if (!artifact) throw new HttpError(404, 'plugin_not_found', '插件版本不存在或已撤回');
        const filePath = resolveStoragePath(assetDir, artifact.storage_key);
        return await streamFile(request, response, filePath, {
          sha256: artifact.sha256,
          fileName: `${pluginId}-${version}.workdaddy.json`,
          contentType: 'application/json; charset=utf-8',
        });
      }

      const pluginVersionMatch = /^\/api\/v1\/plugins\/(.+)\/([^/]+)$/.exec(pathname);
      if (pluginVersionMatch && method === 'GET') {
        const pluginId = decodeURIComponent(pluginVersionMatch[1]);
        const version = decodeURIComponent(pluginVersionMatch[2]);
        const plugin = store.getPlugin(pluginId, version);
        if (!plugin) throw new HttpError(404, 'plugin_not_found', '插件版本不存在或已撤回');
        return sendCacheableJson(request, response, { ok: true, plugin: publicPlugin(plugin, appBaseUrl) });
      }

      if (pathname === '/api/v1/admin/releases' && method === 'POST') {
        const { value, bytes } = await readJson(request);
        const input = validateReleaseInput(value);
        const release = store.createRelease(input);
        store.audit({ actor: input.createdBy, action: 'release.request', resourceType: 'release', resourceId: release.id, requestId, detail: { requestSha256: crypto.createHash('sha256').update(bytes).digest('hex') } });
        return sendJson(response, 201, { ok: true, release: releaseResponse(release) });
      }

      const uploadMatch = /^\/api\/v1\/admin\/releases\/([a-zA-Z0-9._-]+)\/assets\/([a-zA-Z0-9._-]+)$/.exec(pathname);
      if (uploadMatch && method === 'PUT') {
        const release = store.getRelease(uploadMatch[1]);
        if (!release) throw new HttpError(404, 'release_not_found', '发布记录不存在');
        if (release.status !== 'draft') throw new HttpError(409, 'release_not_draft', '只有草稿状态可以上传安装包');
        const asset = release.assets.find((item) => item.id === uploadMatch[2]);
        if (!asset) throw new HttpError(404, 'asset_not_found', '资产定义不存在');
        const mediaType = String(request.headers['content-type'] || '').split(';')[0].toLowerCase();
        if (!mediaType || mediaType === 'application/json' || mediaType === 'text/plain') throw new HttpError(415, 'invalid_asset_type', '安装包必须以二进制内容上传');
        const storageKey = createStorageKey('releases', asset.id, path.extname(asset.file_name) || '.bin');
        let uploaded;
        try {
          uploaded = await writeStream(assetDir, storageKey, request, MAX_ASSET_BYTES);
          if (!uploaded.sizeBytes) throw new HttpError(422, 'empty_asset', '安装包不能为空');
          store.updateAssetUploaded(release.id, asset.id, { storageKey, sizeBytes: uploaded.sizeBytes, sha256: uploaded.sha256 });
        } catch (error) {
          await fsp.rm(resolveStoragePath(assetDir, storageKey), { force: true }).catch(() => {});
          throw error;
        }
        store.audit({ actor: 'api', action: 'release.asset.upload', resourceType: 'asset', resourceId: asset.id, requestId, detail: { sizeBytes: uploaded.sizeBytes, sha256: uploaded.sha256 } });
        return sendJson(response, 200, { ok: true, asset: { id: asset.id, size: uploaded.sizeBytes, sha256: uploaded.sha256 } });
      }

      const validateReleaseMatch = /^\/api\/v1\/admin\/releases\/([a-zA-Z0-9._-]+)\/validate$/.exec(pathname);
      if (validateReleaseMatch && method === 'POST') {
        const release = store.validateRelease(validateReleaseMatch[1], requestId);
        if (!release) throw new HttpError(404, 'release_not_found', '发布记录不存在');
        return sendJson(response, 200, { ok: true, release: releaseResponse(release) });
      }

      const publishReleaseMatch = /^\/api\/v1\/admin\/releases\/([a-zA-Z0-9._-]+)\/publish$/.exec(pathname);
      if (publishReleaseMatch && method === 'POST') {
        const release = store.publishRelease(publishReleaseMatch[1], requestId);
        if (!release) throw new HttpError(404, 'release_not_found', '发布记录不存在');
        return sendJson(response, 200, { ok: true, release: releaseResponse(release) });
      }

      const yankReleaseMatch = /^\/api\/v1\/admin\/releases\/([a-zA-Z0-9._-]+)\/yank$/.exec(pathname);
      if (yankReleaseMatch && method === 'POST') {
        const release = store.yankRelease(yankReleaseMatch[1], requestId);
        if (!release) throw new HttpError(404, 'release_not_found', '发布记录不存在');
        return sendJson(response, 200, { ok: true, release: releaseResponse(release) });
      }

      if (pathname === '/api/v1/admin/plugins/validate' && method === 'POST') {
        const { value } = await readJson(request, MAX_PACKAGE_BYTES + 1024);
        const packageValue = value && value.package ? value.package : value;
        const buffer = Buffer.from(JSON.stringify(packageValue));
        const result = validatePackageBuffer(buffer);
        const metadata = packageMetadata(result);
        store.audit({ actor: 'api', action: 'plugin.prevalidate', resourceType: 'plugin', resourceId: `${metadata.id}@${metadata.version}`, requestId, detail: { sha256: result.sha256 } });
        return sendJson(response, 200, { ok: true, plugin: metadata, sha256: result.sha256, size: result.sizeBytes, analysis: result.preview.analysis, issues: result.preview.issues });
      }

      const createPluginMatch = /^\/api\/v1\/admin\/plugins\/([^/]+)\/versions$/.exec(pathname);
      if (createPluginMatch && method === 'POST') {
        const { value } = await readJson(request, MAX_PACKAGE_BYTES + 4096);
        const packageValue = value && value.package ? value.package : value;
        const buffer = Buffer.from(JSON.stringify(packageValue));
        const result = validatePackageBuffer(buffer);
        const metadata = packageMetadata(result);
        const pluginId = decodeURIComponent(createPluginMatch[1]);
        if (pluginId !== metadata.id) throw new HttpError(400, 'plugin_id_mismatch', '路径中的插件 ID 与包内 ID 不一致');
        const releaseNotes = value && typeof value.releaseNotes === 'string' ? value.releaseNotes.slice(0, 10000) : '';
        const storageKey = createStorageKey('plugins', `${metadata.id}-${metadata.version}`, '.json');
        const stored = await writeBuffer(assetDir, storageKey, Buffer.from(JSON.stringify(packageValue)));
        try {
          const plugin = store.createPluginVersion({
            metadata,
            analysis: result.preview.analysis,
            storageKey,
            sizeBytes: stored.sizeBytes,
            sha256: stored.sha256,
            releaseNotes,
            createdBy: 'api',
            requestId,
          });
          return sendJson(response, 201, { ok: true, plugin: publicPlugin(plugin, appBaseUrl) });
        } catch (error) {
          await fsp.rm(resolveStoragePath(assetDir, storageKey), { force: true }).catch(() => {});
          throw error;
        }
      }

      const publishPluginMatch = /^\/api\/v1\/admin\/plugins\/(.+)\/([^/]+)\/publish$/.exec(pathname);
      if (publishPluginMatch && method === 'POST') {
        const pluginId = decodeURIComponent(publishPluginMatch[1]);
        const version = decodeURIComponent(publishPluginMatch[2]);
        const plugin = store.publishPlugin(pluginId, version, requestId);
        if (!plugin) throw new HttpError(404, 'plugin_not_found', '插件草稿不存在');
        return sendJson(response, 200, { ok: true, plugin: publicPlugin(plugin, appBaseUrl) });
      }

      const yankPluginMatch = /^\/api\/v1\/admin\/plugins\/(.+)\/([^/]+)\/yank$/.exec(pathname);
      if (yankPluginMatch && method === 'POST') {
        const pluginId = decodeURIComponent(yankPluginMatch[1]);
        const version = decodeURIComponent(yankPluginMatch[2]);
        const plugin = store.yankPlugin(pluginId, version, requestId);
        if (!plugin) throw new HttpError(404, 'plugin_not_found', '插件版本不存在');
        return sendJson(response, 200, { ok: true, plugin: { id: plugin.id, version: plugin.version, status: plugin.status } });
      }

      if (pathname === '/api/v1/admin/audit' && method === 'GET') {
        authenticate(request, 'admin');
        return sendJson(response, 200, { ok: true, records: store.listAudit(url.searchParams.get('limit')) });
      }

      throw new HttpError(404, 'not_found', '接口不存在');
    } catch (error) {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      const result = errorBody(error, requestId);
      if (result.status >= 500) process.stderr.write(`[distribution] requestId=${requestId} code=${result.body.error.code}\n`);
      return sendJson(response, result.status, result.body);
    }
  });

  return {
    server,
    store,
    listen(port = Number(process.env.PORT || 8080), host = process.env.HOST || '0.0.0.0') {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.removeListener('error', reject);
          resolve(server.address());
        });
      });
    },
    close() {
      return new Promise((resolve, reject) => {
        server.close((error) => {
          store.close();
          error ? reject(error) : resolve();
        });
      });
    },
  };
}

if (require.main === module) {
  let app;
  try {
    app = createDistributionServer();
  } catch (error) {
    process.stderr.write(`[distribution] startup failed: ${error.message}\n`);
    process.exitCode = 1;
  }
  if (app) {
    app.listen().then((address) => {
      process.stdout.write(`[distribution] listening on ${address.address}:${address.port}\n`);
    }).catch((error) => {
      process.stderr.write(`[distribution] listen failed: ${error.message}\n`);
      process.exitCode = 1;
      app.close().catch(() => {});
    });
    const shutdown = () => app.close().finally(() => process.exit(0));
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  }
}

module.exports = {
  createDistributionServer,
  readBody,
  rangeFor,
  validateUpdateQuery,
};
