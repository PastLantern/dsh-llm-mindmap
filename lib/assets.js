import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { find, MindMapError, newId, now } from './changes.js';
import { atomicWrite } from './store.js';

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const fileTypes = {
  pdf: ['pdf', 'application/pdf'],
  png: ['image', 'image/png'],
  jpg: ['image', 'image/jpeg'],
  jpeg: ['image', 'image/jpeg'],
  webp: ['image', 'image/webp'],
  gif: ['image', 'image/gif'],
  md: ['mindmap', 'text/markdown'],
  mm: ['mindmap', 'application/xml'],
  xmind: ['mindmap', 'application/zip'],
};

export function uploadBytes(encoded) {
  if (typeof encoded !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length % 4 !== 0) {
    throw new MindMapError(400, '附件需要有效的 base64 编码');
  }
  if (encoded.length > Math.ceil(MAX_UPLOAD_BYTES / 3) * 4) throw new MindMapError(413, '附件超过 20 MiB');
  return Buffer.from(encoded, 'base64');
}

export async function uploadAsset(store, vaultId, expectedRevision, filename, bytes) {
  z.string().min(1).max(255).parse(filename);
  if (/[\x00-\x1f/\\]/.test(filename) || !bytes.length) throw new MindMapError(400, '文件名或内容无效');
  if (bytes.length > MAX_UPLOAD_BYTES) throw new MindMapError(413, '附件超过 20 MiB');
  const ext = path.extname(filename).slice(1).toLowerCase();
  if (!Object.hasOwn(fileTypes, ext)) throw new MindMapError(415, '不支持此附件类型');
  const [kind, mediaType] = fileTypes[ext];
  if (kind === 'pdf' && !bytes.subarray(0, 1024).includes(Buffer.from('%PDF-'))) throw new MindMapError(400, '文件不是有效的 PDF');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  return store.transact(vaultId, expectedRevision, async doc => {
    const id = newId('asset');
    const asset = {
      id, kind, filename, mediaType, sha256, bytes: bytes.length,
      relativePath: `assets/${id}.${ext}`, createdAt: now(), ...(kind === 'pdf' ? { pdfDocId: id } : {}),
    };
    await atomicWrite(path.join(store.vaultDirectory(doc.vaultId), asset.relativePath), bytes);
    doc.assets.push(asset);
    return asset;
  }, { replay: doc => doc.assets.find(asset => asset.sha256 === sha256 && asset.filename === filename) });
}

export async function readAsset(store, vaultId, assetId) {
  const doc = await store.read(vaultId);
  const asset = find(doc.assets, assetId, '附件');
  return { asset, bytes: await readFile(path.join(store.vaultDirectory(doc.vaultId), asset.relativePath)) };
}

export async function serveAsset({ store, res }, vaultId, filename) {
  const doc = await store.read(vaultId);
  const asset = doc.assets.find(item => path.posix.basename(item.relativePath) === filename || item.id === filename);
  if (!asset) throw new MindMapError(404, '附件不存在');
  const bytes = await readFile(path.join(store.vaultDirectory(vaultId), asset.relativePath));
  res.writeHead(200, {
    'Content-Type': asset.mediaType,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cache-Control': 'private, max-age=86400',
    ...(asset.kind !== 'image' ? { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(asset.filename).replace(/'/g, '%27')}` } : {}),
  });
  res.end(bytes);
}
