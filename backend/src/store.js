'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { compareVersions } = require('./version');

function id(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
}

function parseJson(value, fallback = null) {
  if (value == null) return fallback;
  try { return JSON.parse(value); } catch (_) { return fallback; }
}

function createStore(options = {}) {
  const dbPath = path.resolve(options.dbPath || process.env.DB_PATH || path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'distribution.sqlite'));
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS release (
      id TEXT PRIMARY KEY,
      product TEXT NOT NULL,
      profile TEXT NOT NULL,
      version TEXT NOT NULL,
      base_official_version TEXT NOT NULL,
      channel TEXT NOT NULL,
      status TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      mandatory INTEGER NOT NULL DEFAULT 0,
      min_supported_version TEXT,
      rollout_percent INTEGER NOT NULL DEFAULT 100,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      published_at TEXT,
      yanked_at TEXT,
      UNIQUE(product, profile, version, channel)
    );
    CREATE TABLE IF NOT EXISTS release_asset (
      id TEXT PRIMARY KEY,
      release_id TEXT NOT NULL REFERENCES release(id) ON DELETE CASCADE,
      platform TEXT NOT NULL,
      arch TEXT NOT NULL,
      type TEXT NOT NULL,
      file_name TEXT NOT NULL,
      install_mode TEXT NOT NULL,
      min_os TEXT,
      storage_key TEXT,
      size_bytes INTEGER,
      sha256 TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      UNIQUE(release_id, platform, arch, type),
      UNIQUE(release_id, id)
    );
    CREATE TABLE IF NOT EXISTS plugin_version (
      id TEXT PRIMARY KEY,
      plugin_id TEXT NOT NULL,
      version TEXT NOT NULL,
      status TEXT NOT NULL,
      storage_key TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      metadata_json TEXT NOT NULL,
      analysis_json TEXT NOT NULL,
      release_notes TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      published_at TEXT,
      yanked_at TEXT,
      UNIQUE(plugin_id, version)
    );
    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      resource_id TEXT NOT NULL,
      request_id TEXT NOT NULL,
      result TEXT NOT NULL,
      detail_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS idempotency_record (
      key TEXT PRIMARY KEY,
      request_hash TEXT NOT NULL,
      response_status INTEGER NOT NULL,
      response_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_release_lookup ON release(product, profile, channel, status, version);
    CREATE INDEX IF NOT EXISTS idx_asset_release ON release_asset(release_id, status);
    CREATE INDEX IF NOT EXISTS idx_plugin_public ON plugin_version(plugin_id, status, version);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at DESC);
  `);

  const statements = {
    createRelease: db.prepare(`INSERT INTO release
      (id, product, profile, version, base_official_version, channel, status, notes, mandatory, min_supported_version, rollout_percent, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?)`),
    releaseById: db.prepare('SELECT * FROM release WHERE id = ?'),
    releaseAssets: db.prepare('SELECT * FROM release_asset WHERE release_id = ? ORDER BY id'),
    insertAsset: db.prepare(`INSERT INTO release_asset
      (id, release_id, platform, arch, type, file_name, install_mode, min_os, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    assetByReleaseAndId: db.prepare('SELECT * FROM release_asset WHERE release_id = ? AND id = ?'),
    updateAssetUploaded: db.prepare(`UPDATE release_asset SET storage_key = ?, size_bytes = ?, sha256 = ?, status = 'uploaded'
      WHERE release_id = ? AND id = ? AND status = 'pending'`),
    releaseExists: db.prepare(`SELECT id FROM release WHERE product = ? AND profile = ? AND version = ? AND channel = ?`),
    releaseCount: db.prepare('SELECT COUNT(*) AS count FROM release WHERE product = ? AND profile = ? AND channel = ?'),
    releaseAssetsByTarget: db.prepare(`SELECT * FROM release_asset WHERE release_id = ? AND platform = ? AND arch = ? AND status = 'uploaded'`),
    publishedReleases: db.prepare(`SELECT * FROM release WHERE product = ? AND profile = ? AND channel = ? AND status = 'published' ORDER BY version DESC`),
    releaseByIdStatus: db.prepare("SELECT * FROM release WHERE id = ? AND status = 'published'"),
    publicAssetById: db.prepare(`SELECT a.*, r.status AS release_status FROM release_asset a
      JOIN release r ON r.id = a.release_id WHERE a.id = ?`),
    updateReleaseStatus: db.prepare('UPDATE release SET status = ?, published_at = ?, yanked_at = ? WHERE id = ?'),
    createPlugin: db.prepare(`INSERT INTO plugin_version
      (id, plugin_id, version, status, storage_key, size_bytes, sha256, metadata_json, analysis_json, release_notes, created_by, created_at)
      VALUES (?, ?, ?, 'validated', ?, ?, ?, ?, ?, ?, ?, ?)`),
    pluginByIdVersion: db.prepare('SELECT * FROM plugin_version WHERE plugin_id = ? AND version = ?'),
    pluginByIdVersionPublished: db.prepare("SELECT * FROM plugin_version WHERE plugin_id = ? AND version = ? AND status = 'published'"),
    pluginVersions: db.prepare("SELECT * FROM plugin_version WHERE plugin_id = ? AND status = 'published' ORDER BY version DESC"),
    pluginCatalog: db.prepare("SELECT * FROM plugin_version WHERE status = 'published' ORDER BY plugin_id, version DESC"),
    updatePluginStatus: db.prepare('UPDATE plugin_version SET status = ?, published_at = ?, yanked_at = ? WHERE plugin_id = ? AND version = ?'),
    audit: db.prepare(`INSERT INTO audit_log (actor, action, resource_type, resource_id, request_id, result, detail_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`),
    auditRecent: db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?'),
    idempotencyGet: db.prepare('SELECT * FROM idempotency_record WHERE key = ?'),
    idempotencyInsert: db.prepare(`INSERT INTO idempotency_record (key, request_hash, response_status, response_json, created_at)
      VALUES (?, ?, ?, ?, ?)`),
  };

  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function audit(entry) {
    statements.audit.run(
      entry.actor || 'api', entry.action, entry.resourceType, entry.resourceId,
      entry.requestId || 'unknown', entry.result || 'success', JSON.stringify(entry.detail || {}),
      new Date().toISOString(),
    );
  }

  function createRelease(input) {
    const releaseId = id('rel');
    const createdAt = new Date().toISOString();
    transaction(() => {
      if (statements.releaseExists.get(input.product, input.profile, input.version, input.channel)) {
        const error = new Error('该项目版本已存在，发布版本不可覆盖');
        error.statusCode = 409;
        error.code = 'release_exists';
        throw error;
      }
      const existingCount = Number(statements.releaseCount.get(input.product, input.profile, input.channel).count);
      if (existingCount === 0 && input.version !== '1.0.0') {
        const error = new Error('该产品和渠道的首个项目方版本必须是 1.0.0');
        error.statusCode = 422;
        error.code = 'first_release_must_be_1_0_0';
        throw error;
      }
      statements.createRelease.run(
        releaseId, input.product, input.profile, input.version, input.baseOfficialVersion,
        input.channel, input.notes, input.mandatory ? 1 : 0, input.minSupportedVersion,
        input.rolloutPercent, input.createdBy, createdAt,
      );
      for (const asset of input.assets) {
        const assetId = `${releaseId}_${asset.id}`;
        statements.insertAsset.run(
          assetId, releaseId, asset.platform, asset.arch, asset.type, asset.fileName,
          asset.installMode, asset.minOs, createdAt,
        );
      }
      audit({ actor: input.createdBy, action: 'release.create', resourceType: 'release', resourceId: releaseId, detail: { profile: input.profile, version: input.version, baseOfficialVersion: input.baseOfficialVersion, assetCount: input.assets.length } });
    });
    return getRelease(releaseId);
  }

  function getRelease(releaseId) {
    const row = statements.releaseById.get(releaseId);
    return row ? { ...row, mandatory: Boolean(row.mandatory), assets: statements.releaseAssets.all(releaseId) } : null;
  }

  function updateAssetUploaded(releaseId, assetId, upload) {
    const changes = statements.updateAssetUploaded.run(upload.storageKey, upload.sizeBytes, upload.sha256, releaseId, assetId).changes;
    if (!changes) {
      const error = new Error('资产不存在、已上传或发布不可再修改');
      error.statusCode = 409;
      error.code = 'asset_not_uploadable';
      throw error;
    }
    return statements.assetByReleaseAndId.get(releaseId, assetId);
  }

  function validateRelease(releaseId, requestId) {
    const release = getRelease(releaseId);
    if (!release) return null;
    if (release.status !== 'draft') {
      const error = new Error('只有草稿状态的发布可以校验');
      error.statusCode = 409;
      error.code = 'release_not_draft';
      throw error;
    }
    const assets = release.assets;
    if (!assets.length) throw validationError('发布至少需要一个安装包');
    if (assets.some((asset) => asset.status !== 'uploaded' || !asset.sha256 || !asset.size_bytes)) {
      throw validationError('所有已登记资产都必须上传完成');
    }
    if (assets.some((asset) => !asset.file_name.includes(release.version))) {
      throw validationError('安装包文件名必须包含项目方版本号');
    }
    const keys = new Set(assets.map((asset) => `${asset.platform}:${asset.arch}:${asset.type}`));
    if (keys.size !== assets.length) throw validationError('同一系统、架构和资产类型不能重复');
    transaction(() => {
      db.prepare("UPDATE release SET status = 'validated' WHERE id = ? AND status = 'draft'").run(releaseId);
      audit({ actor: 'api', action: 'release.validate', resourceType: 'release', resourceId: releaseId, requestId });
    });
    return getRelease(releaseId);
  }

  function publishRelease(releaseId, requestId) {
    const release = statements.releaseById.get(releaseId);
    if (!release) return null;
    if (release.status !== 'validated') {
      const error = new Error('发布前必须完成校验');
      error.statusCode = 409;
      error.code = 'release_not_validated';
      throw error;
    }
    const timestamp = new Date().toISOString();
    transaction(() => {
      statements.updateReleaseStatus.run('published', timestamp, null, releaseId);
      audit({ actor: 'api', action: 'release.publish', resourceType: 'release', resourceId: releaseId, requestId, detail: { version: release.version, baseOfficialVersion: release.base_official_version } });
    });
    return getRelease(releaseId);
  }

  function yankRelease(releaseId, requestId) {
    const release = statements.releaseById.get(releaseId);
    if (!release) return null;
    if (release.status !== 'published' && release.status !== 'validated') {
      const error = new Error('只有已发布或已校验的版本可以撤回');
      error.statusCode = 409;
      error.code = 'release_not_yankable';
      throw error;
    }
    const timestamp = new Date().toISOString();
    transaction(() => {
      statements.updateReleaseStatus.run('yanked', release.published_at, timestamp, releaseId);
      audit({ actor: 'api', action: 'release.yank', resourceType: 'release', resourceId: releaseId, requestId });
    });
    return getRelease(releaseId);
  }

  function latestRelease(query) {
    const candidates = statements.publishedReleases.all(query.product, query.profile, query.channel);
    candidates.sort((left, right) => compareVersions(right.version, left.version));
    return candidates.find((release) => statements.releaseAssetsByTarget.all(release.id, query.platform, query.arch).length > 0) || null;
  }

  function updateManifest(query, publicBaseUrl) {
    const latest = latestRelease(query);
    const hasUpdate = Boolean(latest && compareVersions(latest.version, query.currentVersion) > 0);
    const release = hasUpdate ? latest : null;
    const assets = release ? statements.releaseAssetsByTarget.all(release.id, query.platform, query.arch).map((asset) => ({
      id: asset.id,
      type: asset.type,
      fileName: asset.file_name,
      size: asset.size_bytes,
      sha256: asset.sha256,
      installMode: asset.install_mode,
      minOs: asset.min_os,
      downloadUrl: `${publicBaseUrl}/api/v1/updates/assets/${encodeURIComponent(asset.id)}`,
    })) : [];
    return {
      ok: true,
      product: query.product,
      profile: query.profile,
      platform: query.platform,
      arch: query.arch,
      channel: query.channel,
      currentVersion: query.currentVersion,
      latestVersion: release ? release.version : (latest ? latest.version : query.currentVersion),
      baseOfficialVersion: release ? release.base_official_version : (latest ? latest.base_official_version : null),
      hasUpdate,
      mandatory: Boolean(release && release.mandatory),
      releaseId: release ? release.id : null,
      notes: release ? release.notes : '',
      assets,
    };
  }

  function getPublicAsset(assetId) {
    const asset = statements.publicAssetById.get(assetId);
    return asset && asset.release_status === 'published' && asset.status === 'uploaded' ? asset : null;
  }

  function getAsset(assetId) {
    return statements.publicAssetById.get(assetId) || null;
  }

  function createPluginVersion(input) {
    const pluginId = input.metadata.id;
    const pluginVersion = input.metadata.version;
    if (statements.pluginByIdVersion.get(pluginId, pluginVersion)) {
      const error = new Error('该插件版本已存在，插件版本不可覆盖');
      error.statusCode = 409;
      error.code = 'plugin_version_exists';
      throw error;
    }
    const rowId = id('plg');
    transaction(() => {
      statements.createPlugin.run(
        rowId, pluginId, pluginVersion, input.storageKey, input.sizeBytes, input.sha256,
        JSON.stringify(input.metadata), JSON.stringify(input.analysis), input.releaseNotes || '',
        input.createdBy || 'api', new Date().toISOString(),
      );
      audit({ actor: input.createdBy || 'api', action: 'plugin.validate', resourceType: 'plugin', resourceId: `${pluginId}@${pluginVersion}`, requestId: input.requestId, detail: { sha256: input.sha256 } });
    });
    return getPlugin(pluginId, pluginVersion, false);
  }

  function getPlugin(pluginId, version, publicOnly = true) {
    const row = publicOnly ? statements.pluginByIdVersionPublished.get(pluginId, version) : statements.pluginByIdVersion.get(pluginId, version);
    return row ? pluginRow(row) : null;
  }

  function pluginRow(row) {
    return {
      id: row.plugin_id,
      version: row.version,
      status: row.status,
      storageKey: row.storage_key,
      sizeBytes: row.size_bytes,
      sha256: row.sha256,
      ...parseJson(row.metadata_json, {}),
      analysis: parseJson(row.analysis_json, {}),
      releaseNotes: row.release_notes,
      publishedAt: row.published_at,
    };
  }

  function publishPlugin(pluginId, version, requestId) {
    const row = statements.pluginByIdVersion.get(pluginId, version);
    if (!row) return null;
    if (row.status !== 'validated') {
      const error = new Error('插件版本必须处于 validated 状态才能发布');
      error.statusCode = 409;
      error.code = 'plugin_not_validated';
      throw error;
    }
    const timestamp = new Date().toISOString();
    transaction(() => {
      statements.updatePluginStatus.run('published', timestamp, null, pluginId, version);
      audit({ actor: 'api', action: 'plugin.publish', resourceType: 'plugin', resourceId: `${pluginId}@${version}`, requestId });
    });
    return getPlugin(pluginId, version);
  }

  function yankPlugin(pluginId, version, requestId) {
    const row = statements.pluginByIdVersion.get(pluginId, version);
    if (!row) return null;
    if (row.status !== 'published' && row.status !== 'validated') {
      const error = new Error('只有已发布或已校验的插件可以撤回');
      error.statusCode = 409;
      error.code = 'plugin_not_yankable';
      throw error;
    }
    transaction(() => {
      statements.updatePluginStatus.run('yanked', row.published_at, new Date().toISOString(), pluginId, version);
      audit({ actor: 'api', action: 'plugin.yank', resourceType: 'plugin', resourceId: `${pluginId}@${version}`, requestId });
    });
    return getPlugin(pluginId, version, false);
  }

  function pluginCatalog(query = {}) {
    const rows = query.pluginId ? statements.pluginVersions.all(query.pluginId) : statements.pluginCatalog.all();
    rows.sort((left, right) => left.plugin_id === right.plugin_id
      ? compareVersions(right.version, left.version)
      : left.plugin_id.localeCompare(right.plugin_id));
    const seen = new Set();
    const result = [];
    for (const row of rows) {
      if (seen.has(row.plugin_id)) continue;
      const item = pluginRow(row);
      const requires = item.requires || {};
      const hasRuntime = Boolean(query.profile || query.platform || query.clientVersion);
      const compatible = hasRuntime
        ? (!requires.profiles || !query.profile || requires.profiles.includes(query.profile))
          && (!requires.platforms || !query.platform || requires.platforms.includes(query.platform))
          && (!query.clientVersion || !requires.minWorkDaddyVersion || compareVersions(query.clientVersion, requires.minWorkDaddyVersion) >= 0)
        : null;
      if (query.compatibleOnly && compatible !== true) continue;
      seen.add(row.plugin_id);
      item.compatible = compatible;
      item.artifactUrl = `${query.publicBaseUrl}/api/v1/plugins/${encodeURIComponent(item.id)}/${encodeURIComponent(item.version)}/artifact`;
      delete item.storageKey;
      result.push(item);
    }
    return result;
  }

  function findPluginArtifact(pluginId, version) {
    const row = statements.pluginByIdVersionPublished.get(pluginId, version);
    return row ? { storage_key: row.storage_key, size_bytes: row.size_bytes, sha256: row.sha256, status: row.status } : null;
  }

  function listAudit(limit = 100) {
    return statements.auditRecent.all(Math.max(1, Math.min(Number(limit) || 100, 500))).map((row) => ({
      id: row.id,
      actor: row.actor,
      action: row.action,
      resourceType: row.resource_type,
      resourceId: row.resource_id,
      requestId: row.request_id,
      result: row.result,
      detail: parseJson(row.detail_json, {}),
      createdAt: row.created_at,
    }));
  }

  function saveIdempotency(key, requestHash, status, body) {
    statements.idempotencyInsert.run(key, requestHash, status, JSON.stringify(body), new Date().toISOString());
  }

  function getIdempotency(key) {
    const row = statements.idempotencyGet.get(key);
    return row ? { requestHash: row.request_hash, status: row.response_status, body: parseJson(row.response_json) } : null;
  }

  function close() {
    db.close();
  }

  return {
    dbPath,
    db,
    close,
    transaction,
    audit,
    createRelease,
    getRelease,
    updateAssetUploaded,
    validateRelease,
    publishRelease,
    yankRelease,
    updateManifest,
    latestRelease,
    getPublicAsset,
    getAsset,
    createPluginVersion,
    getPlugin,
    publishPlugin,
    yankPlugin,
    pluginCatalog,
    findPluginArtifact,
    listAudit,
    getIdempotency,
    saveIdempotency,
  };
}

function validationError(message) {
  const error = new Error(message);
  error.statusCode = 422;
  error.code = 'release_validation_failed';
  return error;
}

module.exports = { createStore };
