'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');

async function ensureDirectory(directory) {
  await fsp.mkdir(directory, { recursive: true });
}

function resolveStoragePath(root, storageKey) {
  const base = path.resolve(root);
  const target = path.resolve(base, storageKey);
  if (target !== base && !target.startsWith(`${base}${path.sep}`)) {
    throw new Error('Storage key escapes asset directory');
  }
  return target;
}

function createStorageKey(prefix, id, extension = '.bin') {
  const safeId = String(id).replace(/[^a-zA-Z0-9._-]/g, '_');
  return `${prefix}/${safeId}-${crypto.randomBytes(8).toString('hex')}${extension}`;
}

async function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

async function writeBuffer(root, storageKey, buffer) {
  const target = resolveStoragePath(root, storageKey);
  await ensureDirectory(path.dirname(target));
  const temp = `${target}.upload-${crypto.randomBytes(8).toString('hex')}`;
  try {
    await fsp.writeFile(temp, buffer, { mode: 0o640 });
    const stat = await fsp.stat(temp);
    const sha256 = await sha256File(temp);
    await fsp.rename(temp, target);
    return { sizeBytes: stat.size, sha256, storagePath: target };
  } catch (error) {
    await fsp.rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

async function writeStream(root, storageKey, request, maxBytes) {
  const target = resolveStoragePath(root, storageKey);
  await ensureDirectory(path.dirname(target));
  const temp = `${target}.upload-${crypto.randomBytes(8).toString('hex')}`;
  let sizeBytes = 0;
  const hash = crypto.createHash('sha256');
  const limited = async function* () {
    for await (const chunk of request) {
      sizeBytes += chunk.length;
      if (sizeBytes > maxBytes) {
        const error = new Error(`Upload exceeds ${maxBytes} bytes`);
        error.statusCode = 413;
        error.code = 'payload_too_large';
        throw error;
      }
      hash.update(chunk);
      yield chunk;
    }
  };
  try {
    await pipeline(limited(), fs.createWriteStream(temp, { mode: 0o640 }));
    await fsp.rename(temp, target);
    return { sizeBytes, sha256: hash.digest('hex'), storagePath: target };
  } catch (error) {
    await fsp.rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

module.exports = {
  ensureDirectory,
  resolveStoragePath,
  createStorageKey,
  sha256File,
  writeBuffer,
  writeStream,
};
