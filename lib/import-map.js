import JSZip from 'jszip';
import { Readable } from 'node:stream';
import { DOMParser } from '@xmldom/xmldom';
import { z } from 'zod';
import { find, MindMapError, newId, setOverview, upsertNode } from './changes.js';
import { id } from './schema.js';

const MAX_NODES = 1200;
const MAX_DEPTH = 40;
const MAX_CONTENT_BYTES = 4 * 1024 * 1024;
const PREVIEW_TTL = 15 * 60 * 1000;
const newTopic = title => ({ title: title.trim(), overview: '', children: [] });
const nameKey = value => value.normalize('NFKC').toLowerCase().trim();

function markdown(text, fallback) {
  const root = newTopic(fallback);
  const headings = [{ level: 0, topic: root }];
  const bullets = [];
  let focus = root;
  let fence = '';
  const append = line => { focus.overview += line + '\n'; };
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length && line.trim() === marker) fence = '';
      append(line);
      continue;
    }
    if (fence) { append(line); continue; }
    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      while (headings.at(-1).level >= level) headings.pop();
      focus = newTopic(heading[2]);
      headings.at(-1).topic.children.push(focus);
      headings.push({ level, topic: focus });
      bullets.length = 0;
      continue;
    }
    const bullet = /^([ \t]*)(?:[-*+]|\d+\.)\s+(.+)$/.exec(line);
    if (bullet) {
      const indent = bullet[1].replaceAll('\t', '    ').length;
      while (bullets.length && bullets.at(-1).indent >= indent) bullets.pop();
      focus = newTopic(bullet[2]);
      (bullets.at(-1)?.topic ?? headings.at(-1).topic).children.push(focus);
      bullets.push({ indent, topic: focus });
      continue;
    }
    append(line);
  }
  if (!root.overview.trim() && root.children.length) return root.children;
  return [root];
}

function xml(text) {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new MindMapError(400, '导图 XML 不支持外部实体声明');
  let invalid = false;
  const dom = new DOMParser({ errorHandler: {
    warning: () => { invalid = true; }, error: () => { invalid = true; }, fatalError: () => { invalid = true; },
  } }).parseFromString(text, 'text/xml');
  if (invalid || !dom.documentElement) throw new MindMapError(400, '导图 XML 格式错误');
  return dom.documentElement;
}

function children(element, name) {
  return Array.from(element.childNodes).filter(child => child.nodeType === 1 && child.localName === name);
}

function xmlTopic(element, format, depth = 0) {
  if (depth >= MAX_DEPTH) throw new MindMapError(413, '导图层级过深');
  if (format === 'mm') {
    const title = element.getAttribute('TEXT') || children(element, 'richcontent').find(item => item.getAttribute('TYPE') === 'NODE')?.textContent || '';
    const node = newTopic(title);
    node.overview = children(element, 'richcontent').filter(item => item.getAttribute('TYPE') === 'NOTE').map(item => item.textContent.trim()).join('\n');
    node.children = children(element, 'node').map(item => xmlTopic(item, format, depth + 1));
    return node;
  }
  const node = newTopic(children(element, 'title')[0]?.textContent ?? '');
  const notes = children(element, 'notes')[0];
  node.overview = notes ? (children(notes, 'plain')[0]?.textContent ?? notes.textContent) : '';
  const groups = children(element, 'children').flatMap(element => children(element, 'topics'));
  node.children = groups.flatMap(group => children(group, 'topic')).map(item => xmlTopic(item, format, depth + 1));
  return node;
}

async function zipText(entry) {
  const stream = Readable.wrap(entry.nodeStream());
  let count = 0;
  const pieces = [];
  for await (const chunk of stream) {
    count += chunk.length;
    if (count > MAX_CONTENT_BYTES) throw new MindMapError(413, 'XMind 主题内容超过大小上限');
    pieces.push(chunk);
  }
  return Buffer.concat(pieces).toString('utf8');
}

function jsonTopic(raw, depth = 0) {
  if (depth >= MAX_DEPTH) throw new MindMapError(413, '导图层级过深');
  const item = z.object({
    title: z.string(),
    notes: z.object({ plain: z.object({ content: z.string() }).optional() }).optional(),
    children: z.object({ attached: z.array(z.unknown()).optional(), detached: z.array(z.unknown()).optional() }).optional(),
  }).parse(raw);
  return {
    title: item.title,
    overview: item.notes?.plain?.content ?? '',
    children: [...item.children?.attached ?? [], ...item.children?.detached ?? []].map(child => jsonTopic(child, depth + 1)),
  };
}

async function xmind(bytes) {
  try {
    const zip = await JSZip.loadAsync(bytes);
    const json = zip.file('content.json');
    if (json) {
      const workbook = JSON.parse(await zipText(json));
      const sheets = Array.isArray(workbook) ? workbook : workbook.sheets;
      if (!Array.isArray(sheets)) throw new MindMapError(400, 'XMind 格式无效');
      return sheets.map(sheet => jsonTopic(sheet.rootTopic));
    }
    const file = zip.file('content.xml');
    if (file) return children(xml(await zipText(file)), 'sheet')
      .flatMap(sheet => children(sheet, 'topic')).map(item => xmlTopic(item, 'xmind'));
    throw new MindMapError(400, 'XMind 文件缺少 content.json 或 content.xml');
  } catch (error) {
    if (error instanceof MindMapError) throw error;
    throw new MindMapError(400, '无法读取 XMind 文件');
  }
}

async function parseTree(filename, bytes) {
  const match = /^(.+)\.(md|xmind|mm)$/i.exec(filename);
  if (!match) throw new MindMapError(415, '请选择 .md、.xmind 或 .mm 文件');
  if (bytes.length > MAX_CONTENT_BYTES) throw new MindMapError(413, '导图文件超过 4 MiB');
  const [, name, format] = match;
  const text = bytes.toString('utf8');
  if (!bytes.length || (format.toLowerCase() !== 'xmind' && !text.trim())) throw new MindMapError(400, '导图文件为空');
  let tree;
  switch (format.toLowerCase()) {
    case 'md': tree = markdown(text, name); break;
    case 'xmind': tree = await xmind(bytes); break;
    case 'mm': {
      const map = xml(text);
      if (map.localName !== 'map') throw new MindMapError(400, 'FreeMind 文件缺少 map');
      tree = children(map, 'node').map(item => xmlTopic(item, 'mm'));
      break;
    }
  }
  let count = 0;
  function validate(items, depth) {
    for (const item of items) {
      if (++count > MAX_NODES || depth > MAX_DEPTH) throw new MindMapError(413, '导图节点过多或层级过深');
      item.title = item.title.trim();
      item.overview = item.overview.trim();
      if (!item.title || item.title.length > 240 || item.overview.length > 60000) {
        throw new MindMapError(400, '导图节点标题或内容超出范围');
      }
      validate(item.children, depth + 1);
    }
  }
  validate(tree, 1);
  if (!count) throw new MindMapError(400, '导图没有可导入的节点');
  return { name, tree, nodeCount: count };
}

function insertTree(doc, tree, parentId, strategy) {
  for (const topic of tree) {
    const siblings = doc.nodes.filter(node => node.parentId === parentId);
    let name = topic.title;
    const matching = siblings.find(node => nameKey(node.title) === nameKey(name));
    let node = strategy === 'merge' ? matching : undefined;
    if (node) {
      const original = node.note.overview;
      if (topic.overview && original !== topic.overview && !original.split('\n\n').includes(topic.overview)) {
        setOverview(doc, node.id, [original, topic.overview].filter(Boolean).join('\n\n'));
      }
    } else {
      if (matching) {
        const titles = new Set(siblings.map(item => nameKey(item.title)));
        let copy = 2;
        while (titles.has(nameKey(`${name} (${copy})`))) copy++;
        name = `${name} (${copy})`;
      }
      node = upsertNode(doc, { parentId, title: name, summary: Array.from(topic.overview.split('\n')[0]).slice(0, 40).join('') });
      setOverview(doc, node.id, topic.overview);
    }
    insertTree(doc, topic.children, node.id, strategy);
  }
}

export class MapImporter {
  #previews = new Map();

  async preview(store, vaultId, filename, bytes) {
    const doc = await store.read(vaultId);
    const value = await parseTree(filename, bytes);
    for (const [key, preview] of this.#previews) if (preview.expires < Date.now()) this.#previews.delete(key);
    if (this.#previews.size >= 24) this.#previews.delete(this.#previews.keys().next().value);
    const previewId = newId('import');
    this.#previews.set(previewId, {
      ...value, directory: store.directory, vaultId: doc.vaultId, expires: Date.now() + PREVIEW_TTL, inUse: false,
    });
    return { previewId, vaultId: doc.vaultId, revision: doc.revision, ...value };
  }

  async commit(store, vaultId, expectedRevision, input) {
    const fields = z.object({
      previewId: id, mode: z.enum(['new_vault', 'subtree']), parentNodeId: id.optional(),
      strategy: z.enum(['merge', 'copy']).default('merge'), name: z.string().trim().min(1).optional(), templateId: id.optional(),
    }).parse(input);
    const source = await store.read(vaultId);
    const preview = this.#previews.get(fields.previewId);
    if (!preview || preview.expires < Date.now() || preview.directory !== store.directory || preview.vaultId !== source.vaultId) {
      throw new MindMapError(404, '导入预览已失效，请重新预览');
    }
    if (preview.inUse) throw new MindMapError(409, '导入正在进行');
    preview.inUse = true;
    try {
      const result = fields.mode === 'new_vault'
        ? await store.createVault({ name: fields.name ?? preview.name, templateId: fields.templateId }, doc => {
          if (!fields.templateId) doc.template = structuredClone(source.template);
          const root = upsertNode(doc, { parentId: null, title: fields.name ?? preview.name, nodeKind: 'hub' });
          insertTree(doc, preview.tree, root.id, fields.strategy);
        }, { sourceVaultId: source.vaultId, expectedRevision })
        : await store.transact(source.vaultId, expectedRevision, doc => {
          find(doc.nodes, fields.parentNodeId, '挂载节点');
          insertTree(doc, preview.tree, fields.parentNodeId, fields.strategy);
        });
      this.#previews.delete(fields.previewId);
      return result;
    } finally {
      preview.inUse = false;
    }
  }
}
