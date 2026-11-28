'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createDistributionServer } = require('../src/server');

function auth() {
  return { Authorization: 'Bearer publish-token' };
}

async function publishRelease(baseUrl, version, assets) {
  const created = await fetch(`${baseUrl}/api/v1/admin/releases`, {
    method: 'POST',
    headers: { ...auth(), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      product: 'WorkDaddy',
      profile: 'workbuddy-cn',
      version,
      baseOfficialVersion: '1.2.23',
      channel: 'stable',
      notes: `版本 ${version}`,
      assets,
    }),
  });
  assert.equal(created.status, 201, `创建 ${version} 失败`);
  const release = (await created.json()).release;

  for (const asset of release.assets) {
    const bytes = Buffer.from(`binary-${version}-${asset.type}`);
    const uploaded = await fetch(`${baseUrl}/api/v1/admin/releases/${release.id}/assets/${asset.id}`, {
      method: 'PUT',
      headers: { ...auth(), 'Content-Type': 'application/octet-stream' },
      body: bytes,
    });
    assert.equal(uploaded.status, 200, `上传 ${version}/${asset.type} 失败`);
  }
  for (const step of ['validate', 'publish']) {
    const result = await fetch(`${baseUrl}/api/v1/admin/releases/${release.id}/${step}`, {
      method: 'POST',
      headers: auth(),
    });
    assert.equal(result.status, 200, `${step} ${version} 失败`);
  }
  return release;
}

test('固定下载链接始终指向最新版本，且不依赖版本号参数', async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'workdaddy-latest-download-'));
  const app = createDistributionServer({
    dataDir: path.join(root, 'data'),
    assetDir: path.join(root, 'assets'),
    publishToken: 'publish-token',
    adminToken: 'admin-token',
    publicBaseUrl: 'http://distribution.test',
  });
  const address = await app.listen(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const downloadUrl = `${baseUrl}/api/v1/updates/latest/download?profile=workbuddy-cn&platform=win32&arch=x64`;
  t.after(async () => {
    await app.close();
    await fsp.rm(root, { recursive: true, force: true });
  });

  const assetDescriptors = (version) => [
    { id: 'win-setup', platform: 'win32', arch: 'x64', type: 'setup', fileName: `WorkDaddy-Setup-${version}.exe` },
    { id: 'win-portable', platform: 'win32', arch: 'x64', type: 'portable', fileName: `WorkDaddy-Portable-${version}.zip` },
  ];

  await publishRelease(baseUrl, '1.0.0', assetDescriptors('1.0.0'));

  let response = await fetch(downloadUrl);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-disposition').includes('WorkDaddy-Setup-1.0.0.exe'), true);
  assert.equal(response.headers.get('cache-control'), 'no-cache');
  assert.equal(await response.text(), 'binary-1.0.0-setup');

  response = await fetch(`${downloadUrl}&type=portable`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-disposition').includes('WorkDaddy-Portable-1.0.0.zip'), true);
  assert.equal(await response.text(), 'binary-1.0.0-portable');

  response = await fetch(downloadUrl, { headers: { Range: 'bytes=0-5' } });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-range'), 'bytes 0-5/18');
  assert.equal(await response.text(), 'binary');

  await publishRelease(baseUrl, '1.0.1', assetDescriptors('1.0.1'));

  response = await fetch(downloadUrl);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-disposition').includes('WorkDaddy-Setup-1.0.1.exe'), true);
  assert.equal(await response.text(), 'binary-1.0.1-setup');

  response = await fetch(`${downloadUrl}&type=portable`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-disposition').includes('WorkDaddy-Portable-1.0.1.zip'), true);

  response = await fetch(downloadUrl, { method: 'HEAD' });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-disposition').includes('WorkDaddy-Setup-1.0.1.exe'), true);
});

test('固定下载链接对无效参数和未发布目标返回错误', async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'workdaddy-latest-download-errors-'));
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

  let response = await fetch(`${baseUrl}/api/v1/updates/latest/download?profile=workbuddy-cn&platform=win32&arch=x64`);
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error.code, 'no_published_release');

  await publishRelease(baseUrl, '1.0.0', [
    { id: 'win-setup', platform: 'win32', arch: 'x64', type: 'setup', fileName: 'WorkDaddy-Setup-1.0.0.exe' },
  ]);

  response = await fetch(`${baseUrl}/api/v1/updates/latest/download?profile=workbuddy-cn&platform=win32&arch=x64&type=dmg`);
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error.code, 'asset_not_found');

  response = await fetch(`${baseUrl}/api/v1/updates/latest/download?profile=workbuddy-cn&platform=win32&arch=x64&type=invalid`);
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error.code, 'invalid_asset_type');

  response = await fetch(`${baseUrl}/api/v1/updates/latest/download?profile=not-a-profile&platform=win32&arch=x64`);
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error.code, 'invalid_profile');
});
