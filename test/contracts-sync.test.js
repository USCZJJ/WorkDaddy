'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { ROOT, FILES, targetDir } = require('../tools/sync-contracts-vendor');

test('contracts vendor mirror is byte-identical to scripts/ originals', () => {
  for (const file of FILES) {
    const source = fs.readFileSync(path.join(ROOT, 'scripts', file));
    const mirror = fs.readFileSync(path.join(targetDir(), file));
    assert.ok(
      source.equals(mirror),
      `${file} 与 vendor 镜像不一致，请运行 node tools/sync-contracts-vendor.js 后重新提交`,
    );
  }
});

test('distribution service source must not require client scripts/', () => {
  const srcDir = path.join(ROOT, 'services', 'distribution', 'src');
  assert.ok(fs.existsSync(srcDir), 'services/distribution/src 必须存在');
  for (const file of fs.readdirSync(srcDir).filter((name) => name.endsWith('.js'))) {
    const text = fs.readFileSync(path.join(srcDir, file), 'utf8');
    assert.doesNotMatch(
      text,
      /require\(['"][^'"]*scripts\//,
      `${file} 反向依赖了客户端 scripts/，共享逻辑必须放进 packages/contracts`,
    );
  }
});

test('shared version contract is loadable and compares own 1.0.x versions', () => {
  const version = require(path.join(ROOT, 'packages', 'contracts', 'src', 'version'));
  assert.equal(version.compareVersions('1.0.7', '1.0.6'), 1);
  assert.equal(version.compareVersions('1.0.7', '1.0.7'), 0);
  assert.equal(version.compareVersions('1.0.6', '1.0.7'), -1);
  assert.equal(version.validateOfficialVersion('1.2.23'), '1.2.23');
  assert.throws(() => version.parseVersion('1.2.x'));
});

test('three-block repository layout is present', () => {
  for (const rel of [
    'AGENTS.md',
    'apps/workdaddy',
    'services/distribution',
    'services/distribution/deploy',
    'packages/contracts',
  ]) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `缺少 ${rel}`);
  }
});
