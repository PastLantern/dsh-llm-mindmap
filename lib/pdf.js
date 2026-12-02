import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { PNG } from 'pngjs';
import { z } from 'zod';
import { MindMapError } from './changes.js';
import { atomicWrite } from './store.js';
import { id } from './schema.js';

const MAX_PAGES = 400;
const MAX_TEXT_CHARS = 2_000_000;
const MAX_IMAGES = 60;
const TOC_LIMIT = 3000;
const pending = new Map();
const pdfLocation = (store, vaultId, docId) => path.join(store.vaultDirectory(vaultId), 'pdf-cache', id.parse(docId));
const parserUnavailable = () => new MindMapError(503, '本地 PDF 解析器不可用。请安装可选依赖 pdfjs-dist 后重试。');

const sectionSchema = z.object({ id, title: z.string(), level: z.number(), startPage: z.number(), endPage: z.number() });
const tocSchema = z.object({
  docId: id, filename: z.string(), title: z.string(), author: z.string(), abstract: z.string(),
  pages: z.number(), sections: z.array(sectionSchema),
  images: z.array(z.object({ filename: z.string().regex(/^image-\d+-\d+\.png$/), page: z.number() })),
});

async function loadPdfParser() {
  try {
    return await import('pdfjs-dist/legacy/build/pdf.mjs');
  } catch {
    throw parserUnavailable();
  }
}

function pageLines(content) {
  const lines = [];
  let parts = [];
  let previousY;
  for (const item of content.items) {
    if (typeof item.str !== 'string') continue;
    const y = item.transform[5];
    if (parts.length && Math.abs(previousY - y) > 2) {
      lines.push(parts.join(' ').trim());
      parts = [];
    }
    if (item.str) parts.push(item.str);
    previousY = y;
    if (item.hasEOL && parts.length) {
      lines.push(parts.join(' ').trim());
      parts = [];
    }
  }
  if (parts.length) lines.push(parts.join(' ').trim());
  return lines.filter(Boolean);
}

function imageBytes(image, kinds) {
  if (!image || !image.data || image.width * image.height > 4_000_000) return undefined;
  const { width, height, kind, data } = image;
  if (![kinds.GRAYSCALE_1BPP, kinds.RGB_24BPP, kinds.RGBA_32BPP].includes(kind)) return undefined;
  const png = new PNG({ width, height });
  const stride = Math.ceil(width / 8);
  for (let pixel = 0; pixel < width * height; pixel++) {
    const offset = pixel * 4;
    if (kind === kinds.GRAYSCALE_1BPP) {
      const x = pixel % width;
      const shade = data[Math.floor(pixel / width) * stride + (x >> 3)] & (1 << (7 - x % 8)) ? 255 : 0;
      png.data.fill(shade, offset, offset + 3);
      png.data[offset + 3] = 255;
    } else {
      const channels = kind === kinds.RGB_24BPP ? 3 : 4;
      for (let channel = 0; channel < channels; channel++) png.data[offset + channel] = data[pixel * channels + channel];
      if (channels === 3) png.data[offset + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

async function extractImages(page, pageNumber, parser, root, images) {
  const operations = await page.getOperatorList();
  const seen = new Set();
  for (const [index, op] of operations.fnArray.entries()) {
    if (images.length >= MAX_IMAGES) return;
    const [arg] = operations.argsArray[index] ?? [];
    let image;
    if (op === parser.OPS.paintImageXObject && !seen.has(arg)) {
      seen.add(arg);
      const objects = arg.startsWith('g_') ? page.commonObjs : page.objs;
      image = await new Promise(resolve => objects.get(arg, resolve));
    } else if (op === parser.OPS.paintInlineImageXObject) image = arg;
    const bytes = imageBytes(image, parser.ImageKind);
    if (!bytes) continue;
    const filename = `image-${pageNumber}-${index}.png`;
    await atomicWrite(path.join(root, 'images', filename), bytes);
    images.push({ filename, page: pageNumber });
  }
}

async function bookmarks(pdf, outline, level = 1) {
  const results = [];
  for (const entry of outline ?? []) {
    const dest = typeof entry.dest === 'string' ? await pdf.getDestination(entry.dest) : entry.dest;
    if (Array.isArray(dest) && dest[0] != null) {
      const page = (typeof dest[0] === 'number' ? dest[0] : await pdf.getPageIndex(dest[0])) + 1;
      results.push({ title: entry.title, page, level });
    }
    results.push(...await bookmarks(pdf, entry.items, level + 1));
  }
  return results;
}

function findSections(lines, outline) {
  if (outline.length) {
    return outline.map(entry => {
      const start = lines.findIndex(item => item.page === entry.page && item.text.toLowerCase().includes(entry.title.toLowerCase()));
      const fallback = lines.findIndex(item => item.page === entry.page);
      return { title: entry.title, level: entry.level, start: start >= 0 ? start : fallback };
    }).filter(item => item.start >= 0).sort((a, b) => a.start - b.start)
      .filter((item, index, all) => index === 0 || item.start !== all[index - 1].start);
  }
  const heading = /^(?:(\d+(?:\.\d+)*)\.?\s+\p{L}.{0,100}|abstract|introduction|conclusion|references|摘要|引言|结论|参考文献)$/iu;
  return lines.flatMap(({ text }, index) => {
    const match = heading.exec(text);
    return match ? [{ title: text, level: match[1]?.split('.').length ?? 1, start: index }] : [];
  });
}

async function parseFile(parser, asset, file, root) {
  const task = parser.getDocument({
    data: new Uint8Array(await readFile(file)), useSystemFonts: true, disableFontFace: true,
    isOffscreenCanvasSupported: false, isImageDecoderSupported: false, maxImageSize: 4_000_000,
  });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > MAX_PAGES) throw new MindMapError(413, `PDF 超过 ${MAX_PAGES} 页`);
    const lines = [];
    const images = [];
    let textSize = 0;
    for (let index = 1; index <= pdf.numPages; index++) {
      const page = await pdf.getPage(index);
      const current = pageLines(await page.getTextContent());
      textSize += current.reduce((size, line) => size + line.length + 1, 0);
      if (textSize > MAX_TEXT_CHARS) throw new MindMapError(413, 'PDF 文本超出本地解析上限');
      lines.push(...(current.length ? current : ['']).map(text => ({ text, page: index })));
      if (images.length < MAX_IMAGES) await extractImages(page, index, parser, root, images);
      page.cleanup();
    }
    const { info, metadata } = await pdf.getMetadata();
    const outline = await bookmarks(pdf, await pdf.getOutline());
    const headings = findSections(lines, outline);
    if (!headings.length || headings[0].start > 0) {
      headings.unshift({ title: headings.length ? '前置材料' : '正文', level: 1, start: 0 });
    }
    const sections = [];
    let abstract = metadata?.get('dc:description') ?? '';
    for (const [index, heading] of headings.entries()) {
      const part = lines.slice(heading.start, headings[index + 1]?.start);
      const section = {
        id: `section-${index + 1}`, title: heading.title, level: heading.level,
        startPage: part[0].page, endPage: part.at(-1).page,
      };
      const text = part.map(item => item.text).join('\n');
      if (/^(abstract|摘要)$/i.test(heading.title)) abstract = part.slice(1).map(item => item.text).join(' ');
      await atomicWrite(path.join(root, 'sections', section.id + '.txt'), text);
      sections.push(section);
    }
    const toc = tocSchema.parse({
      docId: asset.pdfDocId, filename: asset.filename, title: info.Title || asset.filename,
      author: info.Author || '', abstract: String(abstract).slice(0, 700), pages: pdf.numPages, sections, images,
    });
    await atomicWrite(path.join(root, 'toc.json'), JSON.stringify(toc, null, 2));
    return toc;
  } catch (error) {
    if (error instanceof MindMapError) throw error;
    throw new MindMapError(422, '本地 PDF 解析失败，请检查文件是否有效或已加密');
  } finally {
    await task.destroy();
  }
}

export async function ensurePdf(store, vaultId, docId, loadParser = loadPdfParser) {
  const doc = await store.read(vaultId);
  const asset = doc.assets.find(item => item.pdfDocId === docId);
  if (!asset) throw new MindMapError(404, '该 Vault 内没有此 PDF');
  const root = pdfLocation(store, doc.vaultId, docId);
  try {
    const toc = tocSchema.parse(JSON.parse(await readFile(path.join(root, 'toc.json'), 'utf8')));
    return { root, toc, cached: true };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (pending.has(root)) return { root, toc: await pending.get(root), cached: true };
  const work = (async () => {
    const parser = await loadParser();
    if (!parser) throw parserUnavailable();
    return parseFile(parser, asset, path.join(store.vaultDirectory(doc.vaultId), asset.relativePath), root);
  })();
  pending.set(root, work);
  try {
    return { root, toc: await work, cached: false };
  } finally {
    pending.delete(root);
  }
}

export async function readSourceSection(store, input, loadParser = loadPdfParser) {
  const fields = z.object({
    vaultId: id.optional(), docId: id, mode: z.enum(['toc', 'section']), sectionId: id.optional(),
    maxChars: z.number().int().min(1).max(16000).optional(),
  }).parse(input);
  const { root, toc, cached } = await ensurePdf(store, fields.vaultId, fields.docId, loadParser);
  if (fields.mode === 'toc') {
    const { sections, images, ...identity } = toc;
    const visible = [];
    let available = (fields.maxChars ?? TOC_LIMIT) - JSON.stringify(identity).length;
    for (const section of sections) {
      available -= JSON.stringify(section).length;
      if (available < 0) break;
      visible.push(section);
    }
    return { ...identity, cached, sections: visible, sectionCount: sections.length, imageCount: images.length };
  }
  const section = toc.sections.find(item => item.id === fields.sectionId);
  if (!section) throw new MindMapError(404, '请选择 PDF 中存在的章节');
  const original = await readFile(path.join(root, 'sections', section.id + '.txt'), 'utf8');
  const text = original.slice(0, fields.maxChars ?? 8000);
  const pages = section.startPage === section.endPage ? section.startPage : `${section.startPage}–${section.endPage}`;
  return { ...section, cached, text, truncated: text.length < original.length, sourceRef: `${toc.filename} · §${section.title} p.${pages}` };
}
