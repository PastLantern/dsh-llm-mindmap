import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Store } from '../lib/store.js';
import { createWebHandler } from '../lib/web-ui.js';
import { attachmentRoutes } from '../lib/attachments.js';
import { nodeMastery } from '../lib/changes.js';

async function setup() {
  const dir = await mkdtemp(path.join(tmpdir(), 'llm-mindmap-'));
  const store = new Store(dir, { onExportError: error => { throw error; } });
  await store.ready;
  const handler = createWebHandler({ store, extraRoutes: attachmentRoutes(), logError: () => {} });
  const state = await store.read();
  const ctx = { dir, store, vaultId: state.vaultId, revision: state.revision };
  ctx.call = async (method, route, body) => {
    const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
    const req = {
      method, url: `/llm-mindmap/api/${route}${route.includes('?') ? '&' : '?'}vaultId=${ctx.vaultId}`,
      headers: { host: '127.0.0.1:3090', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      socket: { remoteAddress: '127.0.0.1' },
      async *iterator() { yield* chunks; }, resume() {},
    };
    let status = 0;
    let text = '';
    const res = { headersSent: false, writableEnded: false, writeHead(code) { status = code; this.headersSent = true; }, end(data) { text = String(data ?? ''); this.writableEnded = true; }, on() {}, destroy(error) { throw error; } };
    await handler(req, res);
    const json = JSON.parse(text);
    if (json.nodes) ctx.revision = json.revision;
    return { status, json };
  };
  ctx.write = (method, route, body = {}) => ctx.call(method, route, { ...body, vaultId: ctx.vaultId, expectedRevision: ctx.revision });
  ctx.close = () => rm(dir, { recursive: true, force: true });
  return ctx;
}
const children = (doc, id) => doc.nodes.filter(node => node.parentId === id).map(node => node.id);

test('示例库可以加载，RSI 笔记和复习卡都在', async () => {
  const ctx = await setup();
  try {
    const doc = await ctx.store.read();
    assert.equal(doc.nodes.length, 15);
    assert.ok(doc.problems.some(problem => problem.id === 'prob-rsi-guard'));
    assert.equal(doc.template.cardName, '复习卡');
    assert.equal(nodeMastery(doc, doc.nodes.find(node => node.id === 'node-rsi-notes')), 'weak');
  } finally { await ctx.close(); }
});

test('节点可以插到兄弟节点后面、移动、撤销，不能移进自己的子节点', async () => {
  const ctx = await setup();
  try {
    let r = await ctx.write('POST', 'nodes', { parentId: 'cat-arch', title: '新节点', summary: '', afterId: 'node-gqa' });
    const id = r.json.result.id;
    assert.equal(children(r.json, 'cat-arch')[1], id);
    r = await ctx.write('POST', `nodes/${id}/move`, { parentId: 'cat-post', beforeId: 'node-sft' });
    assert.equal(children(r.json, 'cat-post')[0], id);
    r = await ctx.call('POST', `undo/${r.json.undoToken}`, {});
    assert.ok(children(r.json, 'cat-arch').includes(id));
    r = await ctx.write('POST', 'nodes/cat-agent/move', { parentId: 'node-rsi' });
    assert.equal(r.status, 400);
  } finally { await ctx.close(); }
});

test('删除节点后可以撤销；中间有新改动就不能撤销', async () => {
  const ctx = await setup();
  try {
    let r = await ctx.write('DELETE', 'nodes/node-harness');
    const token = r.json.undoToken;
    r = await ctx.write('PATCH', 'nodes/node-gqa', { title: 'GQA' });
    r = await ctx.call('POST', `undo/${token}`, {});
    assert.equal(r.status, 409);
  } finally { await ctx.close(); }
});

test('新的一节可以插在指定位置，也可以调整顺序', async () => {
  const ctx = await setup();
  try {
    let r = await ctx.write('POST', 'nodes/node-rsi-notes/blocks', { title: '插入', tag: '工程实践', content: 'x', afterId: 'overview' });
    const id = r.json.result.id;
    let blocks = r.json.nodes.find(node => node.id === 'node-rsi-notes').note.blocks;
    assert.equal(blocks[0].id, id);
    r = await ctx.write('POST', `nodes/node-rsi-notes/blocks/${id}/move`, { toIndex: 2 });
    blocks = r.json.nodes.find(node => node.id === 'node-rsi-notes').note.blocks;
    assert.equal(blocks[2].id, id);
  } finally { await ctx.close(); }
});

test('复习打分会更新掌握度和下次复习日期', async () => {
  const ctx = await setup();
  try {
    const r = await ctx.write('POST', 'problems/prob-rsi-guard/review', { rating: 'hard' });
    const card = r.json.problems.find(problem => problem.id === 'prob-rsi-guard');
    assert.equal(card.mastery, 'assisted');
    assert.match(card.due, /^\d{4}-\d{2}-\d{2}$/);
  } finally { await ctx.close(); }
});

test('新小节的响应丢失后重试只插入一次', async () => {
  const ctx = await setup();
  try {
    const route = 'nodes/node-rsi-notes/blocks';
    const body = { clientBlockId: 'nb-test-retry', title: '重试', tag: '工程实践', content: '原稿', afterId: 'overview', expectedRevision: ctx.revision };
    const first = await ctx.call('POST', route, body);
    const replay = await ctx.call('POST', route, body);
    assert.equal(first.status, 200);
    assert.equal(replay.status, 200);
    assert.equal(replay.json.revision, first.json.revision);
    const revised = await ctx.write('POST', route, { ...body, content: '改稿' });
    assert.equal(revised.status, 200);
    const blocks = revised.json.nodes.find(n => n.id === 'node-rsi-notes').note.blocks;
    assert.deepEqual(blocks.filter(b => b.id === body.clientBlockId).map(b => b.content), ['改稿']);
  } finally { await ctx.close(); }
});

test('升格一节后，指向它的引用改为指向新的子节点', async () => {
  const ctx = await setup();
  try {
    const r = await ctx.write('POST', 'nodes/node-rsi-notes/blocks/nb-rsi-loop/promote', { targetTitle: '主循环' });
    const child = r.json.result.id;
    const guard = r.json.nodes.find(node => node.id === 'node-rsi-notes').note.blocks.find(block => block.id === 'nb-rsi-guard');
    assert.ok(guard.content.includes(`[[${child}#overview>主循环]]`));
  } finally { await ctx.close(); }
});

test('双链 Markdown 按小节编号，引用转成标题链接', async () => {
  const ctx = await setup();
  try {
    const r = await ctx.call('GET', 'markdown');
    const page = r.json.files['nodes/node-rsi-notes.md'];
    assert.ok(page.includes('## 1 核心框架'));
    assert.ok(!page.includes('[[#'));
    assert.ok(page.includes('[[nodes/node-rsi-notes#五条护栏|§'));
  } finally { await ctx.close(); }
});

test('同步和重启都保留手写文件、改过的导出和旧版 Vault 的编辑', async () => {
  const ctx = await setup();
  try {
    const dir = ctx.store.vaultDirectory(ctx.vaultId);
    const file = name => path.join(dir, 'markdown', name);
    const custom = 'nodes/自己的笔记.md';
    const edited = 'nodes/node-gqa.md';
    const card = 'problems/prob-gqa-code.md';
    for (const name of [custom, edited, card, 'INDEX.md']) await writeFile(file(name), 'Obsidian 草稿');
    await unlink(path.join(dir, 'markdown-export.json')); // Simulate upgrading a pre-manifest vault.
    const upgraded = new Store(ctx.dir, { onExportError: e => { throw e; } });
    await upgraded.ready;
    await upgraded.transact(ctx.vaultId, undefined, doc => {
      doc.nodes.find(node => node.id === 'node-gqa').title = '导图里的 GQA';
      doc.nodes.find(node => node.id === 'node-rope').title = '导图里的 RoPE';
      doc.problems = doc.problems.filter(p => p.id !== 'prob-gqa-code');
    });
    await new Store(ctx.dir).ready;
    for (const name of [custom, edited, card, 'INDEX.md']) assert.equal(await readFile(file(name), 'utf8'), 'Obsidian 草稿');
    assert.match(await readFile(file('nodes/node-rope.md'), 'utf8'), /导图里的 RoPE/);
  } finally { await ctx.close(); }
});

test('删除节点只清理未被外部修改的导出，撤销后正常同步', async () => {
  const ctx = await setup();
  try {
    const dir = path.join(ctx.store.vaultDirectory(ctx.vaultId), 'markdown');
    const node = path.join(dir, 'nodes/node-harness.md');
    const card = path.join(dir, 'problems/prob-harness-cache.md');
    await writeFile(card, '保留我的题解');
    const removed = await ctx.write('DELETE', 'nodes/node-harness');
    assert.equal(removed.status, 200);
    await assert.rejects(readFile(node), { code: 'ENOENT' });
    assert.equal(await readFile(card, 'utf8'), '保留我的题解');
    const undone = await ctx.call('POST', 'undo/' + removed.json.undoToken, {});
    assert.equal(undone.status, 200);
    assert.match(await readFile(node, 'utf8'), /Harness/);
    assert.equal(await readFile(card, 'utf8'), '保留我的题解');
  } finally { await ctx.close(); }
});

test('同步在替换文件时中断，重启会恢复暂存的外部编辑', async () => {
  const ctx = await setup();
  try {
    const dir = ctx.store.vaultDirectory(ctx.vaultId);
    const target = path.join(dir, 'markdown/nodes/node-gqa.md');
    const pending = path.join(dir, 'markdown-pending/nodes/node-gqa.md');
    await mkdir(path.dirname(pending), { recursive: true });
    await writeFile(target, '正在保存的外部编辑');
    await rename(target, pending);
    await new Store(ctx.dir).ready;
    assert.equal(await readFile(target, 'utf8'), '正在保存的外部编辑');
    await assert.rejects(readFile(pending), { code: 'ENOENT' });
  } finally { await ctx.close(); }
});

test('Agent 提议插在指定一节后面，收录时可以先改', async () => {
  const ctx = await setup();
  try {
    let r = await ctx.write('POST', 'proposals', { kind: 'append_note_block', payload: { nodeId: 'node-rsi-notes', blockTitle: '提议', tag: '工程实践', content: 'y', afterBlockId: 'overview', rationale: '测试' } });
    r = await ctx.write('POST', `proposals/${r.json.result.id}/accept`, { edits: { blockTitle: '改过的' } });
    assert.equal(r.json.nodes.find(node => node.id === 'node-rsi-notes').note.blocks[0].title, '改过的');
  } finally { await ctx.close(); }
});

test('删除讨论会删掉同一句话的全部轮次，可以撤销', async () => {
  const ctx = await setup();
  try {
    const doc = await ctx.store.read();
    const quoted = doc.anchoredThreads.find(thread => thread.quote);
    let r = await ctx.write('DELETE', `threads/${quoted.id}`);
    assert.ok(!r.json.anchoredThreads.some(thread => thread.quote?.id === quoted.quote.id));
    r = await ctx.call('POST', `undo/${r.json.undoToken}`, {});
    assert.ok(r.json.anchoredThreads.some(thread => thread.id === quoted.id));
  } finally { await ctx.close(); }
});

test('父笔记在 Markdown 里列出下级笔记', async () => {
  const ctx = await setup();
  try {
    const r = await ctx.call('GET', 'markdown');
    assert.ok(r.json.files['nodes/cat-arch.md'].includes('## 下级笔记'));
  } finally { await ctx.close(); }
});

test('提案采纳后记录精确落点 appliedTarget', async () => {
  const ctx = await setup();
  try {
    let r = await ctx.write('POST', 'proposals', {
      kind: 'upsert_node',
      payload: { parentId: 'cat-arch', title: 'FlashAttention', summary: 'IO 感知分块', rationale: '测试落点' },
    });
    r = await ctx.write('POST', `proposals/${r.json.result.id}/accept`, {});
    const targetNodeId = r.json.result.appliedTarget?.nodeId;
    assert.equal(r.json.result.appliedTarget?.kind, 'node');
    assert.equal(r.json.result.appliedTarget?.isNew, true);
    assert.ok(r.json.nodes.some(node => node.id === targetNodeId));

    r = await ctx.write('POST', 'proposals', {
      kind: 'append_note_block',
      payload: { nodeId: targetNodeId, blockTitle: 'Tiling 原理', tag: '核心原理', content: 'SRAM 分块', rationale: '测试小节落点' },
    });
    r = await ctx.write('POST', `proposals/${r.json.result.id}/accept`, {});
    assert.equal(r.json.result.appliedTarget?.kind, 'block');
    assert.equal(r.json.result.appliedTarget?.nodeId, targetNodeId);
    assert.ok(r.json.nodes.find(node => node.id === targetNodeId).note.blocks.some(b => b.id === r.json.result.appliedTarget?.blockId));
  } finally { await ctx.close(); }
});
