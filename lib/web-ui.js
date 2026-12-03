import { readFile } from 'node:fs/promises';
import { ZodError, z } from 'zod';
import {
  appendVariant, deleteBlock, deleteNode, deleteProblem, deleteThreadGroup, find, message, MindMapError, moveNode, now, placeBlock, threadGroup,
  promoteBlock, quizFeedback, resolveThreadInput, reviewProblem, sameAnchor, setOverview, stageProposal, upsertBlock, upsertNode, upsertProblem,
} from './changes.js';
import { clonePreset } from './store.js';
import { ThreadMessages } from './thread-messages.js';
import { id } from './schema.js';

const html = new URL('./ui/index.html', import.meta.url);
const ui = new URL('./ui/', import.meta.url);
const allowedUiFile = /^(?:api\.js|app\.(?:js|css)|note\.js|favicon\.svg|assets\/[A-Za-z0-9._-]+\.(?:js|css|woff2|woff|ttf|svg|png)|vendor\/(?:marked\.js|purify\.js|katex\.(?:js|css)|fonts\/KaTeX_[A-Za-z0-9-]+\.woff2))$/;
const uiTypes = {
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  woff2: 'font/woff2',
  woff: 'font/woff',
  ttf: 'font/ttf',
  svg: 'image/svg+xml',
  png: 'image/png',
  html: 'text/html; charset=utf-8',
};
const loopback = /^(?:localhost|127\.\d+\.\d+\.\d+|\[::1\])(?::\d+)?$/i;

export function requireHttpOwner(req) {
  const { host, origin } = req.headers;
  const address = req.socket.remoteAddress?.replace(/^::ffff:/, '');
  const local = address === '::1' || (typeof address === 'string' && /^127\./.test(address));
  const sameOrigin = !origin || origin === `http://${host}` || origin === `https://${host}`;
  if (!local || !loopback.test(host ?? '') || !sameOrigin || req.headers['sec-fetch-site'] === 'cross-site'
    || req.headers.forwarded || req.headers['x-forwarded-for']) {
    throw new MindMapError(403, '该操作仅限本机 Owner');
  }
}

export function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

export async function readBody(req, maxBytes = 2 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    total += chunk.length;
    if (total > maxBytes) {
      req.resume();
      throw new MindMapError(413, '请求内容过大');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readRequest(req) {
  const data = await readBody(req);
  if (!data.length) return {};
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new MindMapError(415, '需要 application/json');
  try {
    return z.record(z.string(), z.unknown()).parse(JSON.parse(data));
  } catch (error) {
    if (error instanceof SyntaxError) throw new MindMapError(400, '无效的 JSON 请求');
    throw error;
  }
}

const routes = [
  ['GET', /^vaults$/, ({ store }) => store.listVaults()],
  ['POST', /^vaults$/, ({ store, body, vaultId, revision }) => store.createVault(body, undefined, { sourceVaultId: vaultId, expectedRevision: revision })],
  ['POST', /^vaults\/example$/, ({ store, body, vaultId, revision }) => store.createExample(body.example, body, { sourceVaultId: vaultId, expectedRevision: revision })],
  ['POST', /^vaults\/([^/]+)\/activate$/, ({ store, revision }, id) => store.activateVault(id, revision)],
  ['DELETE', /^vaults\/([^/]+)$/, ({ store, revision }, id) => store.deleteVault(id, revision)],
  ['GET', /^state$/, ({ store, vaultId }) => store.read(vaultId)],
  ['GET', /^revision$/, ({ store, vaultId }) => store.revisionInfo(vaultId)],
  ['POST', /^undo\/([^/]+)$/, ({ store }, token) => store.undo(token)],
  ['GET', /^templates$/, () => Object.fromEntries(['llm', 'stem', 'algo', 'general'].map(id => [id, clonePreset(id)]))],
  ['POST', /^template\/preset$/, ({ store, vaultId, revision, body }) => store.setTemplate(vaultId, revision, clonePreset(body.templateId ?? body.id))],
  ['PUT', /^template$/, ({ store, vaultId, revision, body }) => store.setTemplate(vaultId, revision, body.template ?? body)],
  ['PATCH', /^settings$/, ({ tx, body }) => tx(doc => { doc.dispatchTarget = body.dispatchTarget; })],
  ['POST', /^nodes$/, ({ tx, body }) => tx(doc => {
    const node = upsertNode(doc, body);
    if (body.afterId) moveNode(doc, node.id, { parentId: node.parentId, afterId: body.afterId });
    return node;
  })],
  ['POST', /^nodes\/([^/]+)\/move$/, ({ undoable, body }, id) => undoable(doc => moveNode(doc, id, body))],
  ['PATCH', /^nodes\/([^/]+)$/, ({ tx, body }, id) => tx(doc => upsertNode(doc, body, id))],
  ['DELETE', /^nodes\/([^/]+)$/, ({ undoable }, id) => undoable(doc => deleteNode(doc, id))],
  ['PUT', /^nodes\/([^/]+)\/overview$/, ({ tx, body }, id) => tx(doc => setOverview(doc, id, body.overview))],
  ['POST', /^nodes\/([^/]+)\/blocks$/, ({ store, vaultId, revision, body }, nodeId) => {
    const blockId = id.optional().parse(body.clientBlockId);
    const existing = doc => blockId && find(doc.nodes, nodeId, '节点').note.blocks.find(block => block.id === blockId);
    return store.transact(vaultId, revision, doc => {
      if (existing(doc)) return upsertBlock(doc, nodeId, body, blockId);
      const block = upsertBlock(doc, nodeId, body);
      if (blockId) block.id = blockId;
      if (body.afterId) placeBlock(doc, nodeId, block.id, { afterId: body.afterId });
      return block;
    }, { replay: doc => {
      const block = existing(doc);
      if (block && block.kind !== 'subnode_ref' && block.title === body.title && block.tag === body.tag && block.content === body.content) return block;
    } });
  }],
  ['POST', /^nodes\/([^/]+)\/blocks\/([^/]+)\/move$/, ({ tx, body }, id, block) => tx(doc => placeBlock(doc, id, block, body))],
  ['PATCH', /^nodes\/([^/]+)\/blocks\/([^/]+)$/, ({ tx, body }, id, block) => tx(doc => upsertBlock(doc, id, body, block))],
  ['DELETE', /^nodes\/([^/]+)\/blocks\/([^/]+)$/, ({ undoable }, id, block) => undoable(doc => deleteBlock(doc, id, block))],
  ['POST', /^nodes\/([^/]+)\/blocks\/([^/]+)\/promote$/, ({ tx, body }, id, block) => tx(doc => promoteBlock(doc, id, block, body))],
  ['POST', /^problems$/, ({ tx, body }) => tx(doc => upsertProblem(doc, body))],
  ['PATCH', /^problems\/([^/]+)$/, ({ tx, body }, id) => tx(doc => upsertProblem(doc, body, id))],
  ['DELETE', /^problems\/([^/]+)$/, ({ tx }, id) => tx(doc => deleteProblem(doc, id))],
  ['POST', /^problems\/([^/]+)\/review$/, ({ tx, body }, id) => tx(doc => reviewProblem(doc, id, body.rating))],
  ['POST', /^problems\/([^/]+)\/variants$/, ({ tx, body }, id) => tx(doc => appendVariant(doc, id, body))],
  ['POST', /^proposals$/, ({ tx, body }) => tx(doc => stageProposal(doc, body.kind, body.payload))],
  ['POST', /^quiz-feedback$/, ({ tx, body }) => tx(doc => quizFeedback(doc, body))],
  ['POST', /^proposals\/([^/]+)\/(accept|reject)$/, ({ store, vaultId, revision, body }, id, decision) => store.review(vaultId, revision, id, decision, body.edits)],
  ['POST', /^threads\/open$/, ({ store, vaultId, revision, body, sessions }) => store.openThread(vaultId, revision, body, sessions && (thread => sessions.create(body.sessionId, thread)) )],
  ['GET', /^threads\/history$/, async ({ store, vaultId, query }) => {
    const doc = await store.read(vaultId);
    const anchor = resolveThreadInput(doc, Object.fromEntries(query));
    return { threads: doc.anchoredThreads.filter(thread => sameAnchor(thread, anchor)), revision: doc.revision };
  }],
  ['POST', /^threads\/([^/]+)\/reset$/, ({ store, vaultId, revision, body, sessions }, id) => store.openThread(vaultId, revision, null, sessions && (thread => sessions.create(body.sessionId, thread)), id)],
  ['POST', /^threads\/([^/]+)\/messages$/, context => context.threadMessages.send(context)],
  ['GET', /^threads\/([^/]+)\/messages\/([^/]+)$/, context => context.threadMessages.status(context)],
  ['GET', /^proposals\/([^/]+)$/, async ({ store, vaultId }, id) => {
    const doc = await store.read(vaultId);
    return { vaultId: doc.vaultId, revision: doc.revision, proposal: find(doc.proposals, id, '提案') };
  }],
  ['GET', /^session\/proposals$/, ({ sessions, sessionId, query, signal }) => {
    if (!sessions) throw new MindMapError(404, 'Harness 会话不可用');
    return sessions.proposalResults(sessionId, Number(query.get('turn')), Number(query.get('throughSeq')), signal);
  }],
  ['POST', /^main\/prompt$/, async ({ sessions, sessionId, body, signal }) => {
    if (!sessions) throw new MindMapError(503, '主会话需要 Harness');
    const text = z.string().trim().min(1).max(20000).parse(body.text);
    await sessions.askMain(sessionId, text, signal);
    return { accepted: true };
  }],
  ['GET', /^markdown$/, ({ store, vaultId }) => store.markdown(vaultId)],

  // ---- 0.3：先写问题再建追问会话，回答在 Harness 对话界面里显示 ----
  ['POST', /^threads\/start$/, async ({ store, vaultId, body, sessions, sessionId, signal }) => {
    if (!sessions) throw new MindMapError(503, '追问需要从 Harness 打开导图');
    if (!sessionId) throw new MindMapError(400, '请从 Harness 会话里打开导图');
    const text = z.string().trim().min(1).max(20000).parse(body.text);
    const resetId = body.resetId === undefined ? undefined : id.parse(body.resetId);
    // 从追问会话里再发起时，「原会话」沿用那条追问记下的主会话；旧版本留下的追问没记，就用页面传来的最近主会话
    const mainHint = typeof body.mainHint === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(body.mainHint) && body.mainHint !== sessionId ? body.mainHint : null;
    const origin = store.hasSession(sessionId) ? (store.sessionAnchor(sessionId)?.thread.originSessionId ?? mainHint) : sessionId;
    const input = {
      scope: body.scope, nodeId: body.nodeId, blockId: body.blockId ?? null, problemId: body.problemId ?? null,
      ...(body.quoteId ? { quoteId: body.quoteId } : {}), ...(body.selection ? { selection: body.selection } : {}),
    };
    const opened = await store.openThread(vaultId, undefined, resetId ? null : input, thread => sessions.create(sessionId, thread), resetId);
    const target = opened.result;
    await sessions.send(target.harnessSessionId, text, signal);
    const done = await store.transact(opened.vaultId, undefined, doc => {
      const thread = find(doc.anchoredThreads, target.id, '讨论');
      if (origin) thread.originSessionId = origin;
      thread.messages.push({ ...message('user', text), harness: true, delivery: 'sent' });
      thread.updatedAt = now();
      return thread;
    });
    return { ...done, sessionId: target.harnessSessionId };
  }],
  ['DELETE', /^threads\/([^/]+)$/, ({ undoable }, threadId) => undoable(doc => deleteThreadGroup(doc, threadId))],
  ['GET', /^threads\/([^/]+)\/preview$/, async ({ store, vaultId, sessions, signal }, threadId) => {
    const doc = await store.read(vaultId);
    const thread = find(doc.anchoredThreads, threadId, '讨论');
    const said = thread.messages.filter(item => !item.isIntro);
    const local = {
      question: [...said].reverse().find(item => item.role === 'user')?.text ?? '',
      answer: [...said].reverse().find(item => item.role === 'assistant')?.text ?? '',
    };
    let live = null;
    if (sessions && thread.harnessSessionId) {
      try { live = await sessions.recent(thread.harnessSessionId, signal); } catch { live = null; }
    }
    return {
      threadId, live: Boolean(live?.answer), question: live?.question || local.question, answer: live?.answer || local.answer,
      rounds: threadGroup(doc, thread).map(item => ({ id: item.id, archived: item.archived, createdAt: item.createdAt, hasSession: Boolean(item.harnessSessionId) })),
    };
  }],
  ['POST', /^sessions\/cleanup$/, async ({ store, vaultId, body, sessions }) => {
    const ids = z.array(id).max(200).parse(body.sessionIds ?? []);
    const free = ids.filter(item => !store.boundSession(item));
    if (!sessions) return { deleted: 0, left: free.length, unsupported: true };
    if (!free.length) return { deleted: 0, left: 0, unsupported: false };
    const result = await sessions.deleteSessions(free);
    const left = free.filter(item => !result.deleted.includes(item));
    await store.retireSessions(vaultId, left);
    return { deleted: result.deleted.length, left: left.length, unsupported: result.unsupported };
  }],
  ['GET', /^session\/thread$/, ({ store, sessionId }) => ({ thread: sessionId ? store.sessionThreadInfo(sessionId) ?? null : null })],
  ['GET', /^session\/turn-text$/, ({ sessions, sessionId, query, signal }) => {
    if (!sessions) throw new MindMapError(404, 'Harness 会话不可用');
    return sessions.turnText(sessionId, Number(query.get('turn')), Number(query.get('throughSeq')), signal);
  }],
  ['POST', /^session\/focus$/, async ({ store, vaultId, body, sessions, sessionId }) => {
    if (!sessions || !sessionId) return { ok: false };
    if (body.nodeId == null) { sessions.focus.delete(sessionId); return { ok: true }; }
    const doc = await store.read(vaultId);
    sessions.focus.set(sessionId, { vaultId: doc.vaultId, nodeId: find(doc.nodes, id.parse(body.nodeId), '节点').id });
    return { ok: true };
  }],
];

export function createWebHandler({ store, getStore = () => store, routePath = '/llm-mindmap', requireOwner = requireHttpOwner, sessions, extraRoutes = [], logError = console.error }) {
  const allRoutes = [...routes, ...extraRoutes];
  const threadMessages = new ThreadMessages();
  return async (req, res) => {
    try {
      requireOwner(req);
      const url = new URL(req.url, 'http://localhost');
      const isPage = [routePath, `${routePath}/`].includes(url.pathname);
      const uiPrefix = `${routePath}/ui/`;
      const resource = url.pathname.startsWith(uiPrefix) ? url.pathname.slice(uiPrefix.length) : '';
      if (req.method === 'GET' && (isPage || allowedUiFile.test(resource))) {
        const source = await readFile(isPage ? html : new URL(resource, ui));
        res.writeHead(200, {
          'Content-Type': uiTypes[isPage ? 'html' : resource.split('.').at(-1)],
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store', 'X-Frame-Options': 'SAMEORIGIN',
          'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; frame-ancestors 'self'",
        });
        res.end(isPage ? source.toString('utf8').replaceAll('__ROUTE_PATH__', routePath) : source);
        return;
      }
      const prefix = `${routePath}/api/`;
      if (!url.pathname.startsWith(prefix)) throw new MindMapError(404, '页面不存在');
      const pathname = url.pathname.slice(prefix.length);
      const route = allRoutes.find(([method, pattern]) => method === req.method && pattern.test(pathname));
      if (!route) throw new MindMapError(404, '接口不存在');
      const body = await (route[3] ?? readRequest)(req);
      const query = url.searchParams;
      const sessionId = body.sessionId ?? query.get('sessionId') ?? undefined;
      const selectedStore = await getStore(sessionId);
      const vaultId = body.vaultId ?? query.get('vaultId') ?? undefined;
      const revision = body.expectedRevision;
      const params = pathname.match(route[1]).slice(1).map(decodeURIComponent);
      const controller = new AbortController();
      res.on('close', () => { if (!res.writableEnded) controller.abort(); });
      const value = await route[2]({
        store: selectedStore, query, vaultId, revision, body, params, req, res, sessions, sessionId, threadMessages,
        signal: controller.signal,
        tx: change => selectedStore.transact(vaultId, revision, change),
        undoable: change => selectedStore.undoable(vaultId, revision, change),
      }, ...params);
      if (!res.headersSent) sendJson(res, 200, value);
    } catch (error) {
      if (res.headersSent) return res.destroy(error);
      if (error instanceof MindMapError) return sendJson(res, error.status, { error: error.message, ...error.details });
      if (error instanceof ZodError) return sendJson(res, 400, { error: '字段校验失败', issues: error.issues });
      if (error instanceof URIError) return sendJson(res, 400, { error: '无效的路径编码' });
      logError(error);
      sendJson(res, 500, { error: '导图操作失败，请查看服务日志' });
    }
  };
}
