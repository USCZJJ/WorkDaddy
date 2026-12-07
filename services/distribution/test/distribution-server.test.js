'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = fs.promises;
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createDistributionServer } = require('../src/server');

async function call(baseUrl, route, options = {}) {
  const response = await fetch(`${baseUrl}${route}`, options);
  const contentType = response.headers.get('content-type') || '';
  let body = null;
  if (contentType.includes('application/json')) body = await response.json();
  else body = Buffer.from(await response.arrayBuffer());
  return { response, body };
}

function auth(token = 'publish-token') {
  return { Authorization: `Bearer ${token}` };
}

test('第一版只发布项目方 1.0.0，并隔离官方基线版本', async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'workdaddy-distribution-'));
  const app = createDistributionServer({
    dataDir: path.join(root, 'data'),
    assetDir: path.join(root, 'assets'),
    publishToken: 'publish-token',
    adminToken: 'admin-token',
    publicBaseUrl: 'http://distribution.test',
  });
  const address = await app.listen(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  t.after(async () => {
    await app.close();
    await fsp.rm(root, { recursive: true, force: true });
  });

  let result = await call(baseUrl, '/api/v1/admin/releases', {
    method: 'POST',
    headers: { ...auth(), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      product: 'WorkDaddy',
      profile: 'workbuddy-cn',
      version: '1.0.1',
      baseOfficialVersion: '1.2.23',
      channel: 'stable',
      assets: [],
    }),
  });
  assert.equal(result.response.status, 422);
  assert.equal(result.body.error.code, 'first_release_must_be_1_0_0');

  result = await call(baseUrl, '/api/v1/admin/releases', {
    method: 'POST',
    headers: { ...auth(), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      product: 'WorkDaddy',
      profile: 'workbuddy-cn',
      version: '1.0.0',
      baseOfficialVersion: '1.2.23',
      channel: 'stable',
      notes: '首发版本',
      assets: [{
        id: 'win-setup',
        platform: 'win32',
        arch: 'x64',
        type: 'setup',
        fileName: 'WorkDaddy-Setup-1.0.0.exe',
      }],
    }),
  });
  assert.equal(result.response.status, 201);
  const release = result.body.release;
  assert.equal(release.version, '1.0.0');
  assert.equal(release.baseOfficialVersion, '1.2.23');
  assert.equal(release.status, 'draft');
  assert.match(release.assets[0].id, new RegExp(`^${release.id}_`));

  result = await call(baseUrl, `/api/v1/admin/releases/${release.id}/assets/${release.assets[0].id}`, {
    method: 'PUT',
    headers: { ...auth(), 'Content-Type': 'application/octet-stream' },
    body: Buffer.from('release-binary-v1'),
  });
  assert.equal(result.response.status, 200);
  assert.equal(result.body.asset.sha256, crypto.createHash('sha256').update('release-binary-v1').digest('hex'));

  result = await call(baseUrl, `/api/v1/admin/releases/${release.id}/validate`, {
    method: 'POST', headers: auth(),
  });
  assert.equal(result.response.status, 200);
  assert.equal(result.body.release.status, 'validated');

  result = await call(baseUrl, `/api/v1/admin/releases/${release.id}/publish`, {
    method: 'POST', headers: auth(),
  });
  assert.equal(result.response.status, 200);
  assert.equal(result.body.release.status, 'published');

  result = await call(baseUrl, '/api/v1/updates/latest?profile=workbuddy-cn&platform=win32&arch=x64&currentVersion=0.0.0');
  assert.equal(result.response.status, 200);
  assert.equal(result.body.version, undefined);
  assert.equal(result.body.latestVersion, '1.0.0');
  assert.equal(result.body.baseOfficialVersion, '1.2.23');
  assert.equal(result.body.hasUpdate, true);
  assert.equal(result.body.assets[0].fileName, 'WorkDaddy-Setup-1.0.0.exe');

  result = await call(baseUrl, '/api/v1/updates/latest?profile=workbuddy-cn&platform=win32&arch=x64&currentVersion=1.0.0');
  assert.equal(result.response.status, 200);
  assert.equal(result.body.latestVersion, '1.0.0');
  assert.equal(result.body.baseOfficialVersion, '1.2.23');
  assert.equal(result.body.hasUpdate, false);

  const assetId = release.assets[0].id;
  result = await call(baseUrl, `/api/v1/updates/assets/${assetId}`, { method: 'GET' });
  assert.equal(result.response.status, 200);
  assert.equal(result.body.toString(), 'release-binary-v1');
  const etag = result.response.headers.get('etag');
  assert.ok(etag);

  result = await call(baseUrl, `/api/v1/updates/assets/${assetId}`, {
    method: 'GET',
    headers: { Range: 'bytes=0-6' },
  });
  assert.equal(result.response.status, 206);
  assert.equal(result.body.toString(), 'release');
  assert.equal(result.response.headers.get('content-range'), 'bytes 0-6/17');

  result = await call(baseUrl, `/api/v1/updates/assets/${assetId}`, {
    method: 'HEAD',
    headers: { 'If-None-Match': etag },
  });
  assert.equal(result.response.status, 304);

  result = await call(baseUrl, `/api/v1/admin/releases/${release.id}/yank`, {
    method: 'POST', headers: auth(),
  });
  assert.equal(result.response.status, 200);
  result = await call(baseUrl, `/api/v1/updates/assets/${assetId}`);
  assert.equal(result.response.status, 410);
  result = await call(baseUrl, '/api/v1/updates/latest?profile=workbuddy-cn&platform=win32&arch=x64&currentVersion=0.0.0');
  assert.equal(result.body.hasUpdate, false);
  assert.equal(result.body.latestVersion, '0.0.0');

  result = await call(baseUrl, '/api/v1/admin/releases', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ profile: 'workbuddy-ai', version: '1.1.0', baseOfficialVersion: '1.2.23', assets: [] }),
  });
  assert.equal(result.response.status, 401);
});

test('插件包只能由项目方发布，公开目录默认保持停用', async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'workdaddy-plugin-'));
  const app = createDistributionServer({
    dataDir: path.join(root, 'data'),
    assetDir: path.join(root, 'assets'),
    publishToken: 'publish-token',
    adminToken: 'admin-token',
    publicBaseUrl: 'http://distribution.test',
  });
  const address = await app.listen(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  t.after(async () => {
    await app.close();
    await fsp.rm(root, { recursive: true, force: true });
  });

  const packageBytes = await fsp.readFile(path.join(__dirname, '../../../examples/automation-packages/account-summary.workdaddy.json'));
  let result = await call(baseUrl, '/api/v1/admin/plugins/validate', {
    method: 'POST',
    headers: { ...auth(), 'Content-Type': 'application/json' },
    body: packageBytes,
  });
  assert.equal(result.response.status, 200);
  assert.equal(result.body.plugin.id, 'org.example.account-summary');
  assert.equal(result.body.plugin.defaultEnabled, false);

  result = await call(baseUrl, '/api/v1/admin/plugins/org.example.account-summary/versions', {
    method: 'POST',
    headers: { ...auth(), 'Content-Type': 'application/json' },
    body: packageBytes,
  });
  assert.equal(result.response.status, 201);
  assert.equal(result.body.plugin.status, 'validated');

  result = await call(baseUrl, '/api/v1/admin/plugins/org.example.account-summary/1.0.0/publish', {
    method: 'POST', headers: auth(),
  });
  assert.equal(result.response.status, 200);
  assert.equal(result.body.plugin.defaultEnabled, false);

  result = await call(baseUrl, '/api/v1/plugins/catalog?profile=workbuddy-cn&platform=win32&clientVersion=2.0.0');
  assert.equal(result.response.status, 200);
  assert.equal(result.body.plugins.length, 1);
  assert.equal(result.body.plugins[0].compatible, true);
  assert.equal(result.body.plugins[0].defaultEnabled, false);

  result = await call(baseUrl, '/api/v1/plugins/org.example.account-summary/1.0.0/artifact');
  assert.equal(result.response.status, 200);
  assert.equal(result.body.id, 'org.example.account-summary');

  result = await call(baseUrl, '/api/v1/admin/plugins/org.example.account-summary/1.0.0/yank', {
    method: 'POST', headers: auth(),
  });
  assert.equal(result.response.status, 200);
  result = await call(baseUrl, '/api/v1/plugins/org.example.account-summary/1.0.0/artifact');
  assert.equal(result.response.status, 410);

  result = await call(baseUrl, '/api/v1/admin/audit', { headers: auth() });
  assert.equal(result.response.status, 403);
  result = await call(baseUrl, '/api/v1/admin/audit', { headers: auth('admin-token') });
  assert.equal(result.response.status, 200);
  assert.ok(result.body.records.length >= 3);
});
