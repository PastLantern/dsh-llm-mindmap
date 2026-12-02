import { realpath } from 'node:fs/promises';
import { Service } from '@deepseek-ai/cordis';
import { z } from 'zod';
import { MindMapError, setOverview } from './changes.js';
import { HarnessSessions, READONLY_TOOLS } from './harness-sessions.js';
import { noteSections } from './markdown.js';
import { createWebHandler } from './web-ui.js';
import { Store } from './store.js';
import { registerTools } from './tools.js';
import { attachmentRoutes } from './attachments.js';
import { readSourceSection } from './pdf.js';

const serviceKey = 'llmMindmap';
const options = z.object({
  workspace: z.string().optional(),
  routePath: z.string().regex(/^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/).default('/llm-mindmap'),
  autoSyncMarkdown: z.boolean().default(true),
  maxIndexCharacters: z.number().int().min(128).default(3600),
  maxContextCharacters: z.number().int().min(1000).default(60000),
  taskTimeoutMs: z.number().int().positive().default(180000),
});
const details = z.record(z.string(), z.unknown());
const rpcCommon = z.object({ sessionId: z.string().optional(), vaultId: z.string().optional(), expectedRevision: z.number().int().nonnegative().optional() });
const reviewRequest = rpcCommon.extend({ proposalId: z.string(), decision: z.enum(['accept', 'reject']), edits: details.optional() });
const writeRequest = rpcCommon.extend({ nodeId: z.string(), overview: z.string() });

const codec = (name, schema) => ({
  mode: 'strict', typeSymbol: `dsh-llm-mindmap#${name}`, create: () => schema, jsonSchema: z.toJSONSchema(schema, { unrepresentable: 'any' }),
});

function rpcDescriptor(method, request) {
  return {
    id: `dsh-llm-mindmap/${method}`, service: serviceKey, namespace: serviceKey, method,
    invocation: { kind: 'direct' },
    parameters: [{ name: 'request', source: 'json', wire: 'request', codec: codec(method, request) }],
    result: { mode: 'src-json' },
  };
}

export const remoteContribution = {
  package: 'dsh-llm-mindmap', face: 'host', schemas: [], model: { services: [], events: [], objects: [] },
  invocations: [
    rpcDescriptor('writeOverview', writeRequest),
    rpcDescriptor('review', reviewRequest),
  ],
};

export function requireRpcOwner(invocation) {
  if (invocation?.peer?.principal?.kind !== 'owner') throw new MindMapError(403, '该操作仅限本机 Owner');
}

export class MindMapHost {
  constructor(ctx, config = {}) {
    this.ctx = ctx;
    this.config = options.parse(config);
    this.workspace = this.config.workspace ?? process.cwd();
    this.stores = new Map();
    this.paths = new Map();
    this.sessions = new HarnessSessions(ctx, this.config);
  }

  async storeIn(directory = this.workspace) {
    let canonical = this.paths.get(directory);
    if (!canonical) {
      canonical = await realpath(directory);
      this.paths.set(directory, canonical);
    }
    let store = this.stores.get(canonical);
    if (!store) {
      store = new Store(canonical, { autoSyncMarkdown: this.config.autoSyncMarkdown });
      this.stores.set(canonical, store);
    }
    await store.ready;
    return store;
  }

  storeForAgent(agent) {
    return this.storeIn(agent?.session.header.cwd);
  }

  async storeForSession(sessionId) {
    return sessionId ? this.storeForAgent(await this.sessions.resolve(sessionId)) : this.storeIn();
  }

  isIsolated(agent) {
    if (!agent) return false;
    if (this.sessions.isolatedIds.has(agent.id)) return true;
    const cwd = agent.session?.header.cwd ?? this.workspace;
    const store = this.stores.get(this.paths.get(cwd));
    return store?.hasSession(agent.id) ?? false;
  }

  index({ agent, scope } = {}) {
    agent ??= scope;
    if (this.isIsolated(agent)) return '';
    const cwd = agent?.session?.header.cwd ?? this.workspace;
    const store = this.stores.get(this.paths.get(cwd));
    const meta = store?.registrySnapshot();
    const doc = store?.snapshot();
    if (!doc || !meta) return '';
    const name = meta.vaults.find(vault => vault.id === doc.vaultId).name;
    const normalize = value => String(value).replace(/[\r\n]/g, ' ');
    const lines = [
      '<llm-mindmap-index> 仅作导图索引。',
      `Vault ${doc.vaultId} · ${normalize(name)} · 模板 ${normalize(doc.template.name)}`,
      `待审提案 ${doc.proposals.filter(item => item.status === 'pending').length}`,
      `标签 ${doc.template.noteTags.map(normalize).join('、')}`,
      `维度 ${doc.template.cardDimensions.map(dim => dim.key + ' ' + normalize(dim.title)).join('、')}`,
      ...doc.nodes.map(node => `${node.id} ← ${node.parentId ?? '根'} · ${normalize(node.title)}`),
    ];
    const closer = '\n</llm-mindmap-index>';
    return lines.join('\n').slice(0, this.config.maxIndexCharacters - closer.length) + closer;
  }

  /** 用户在侧栏打开的那篇笔记：只给标题和各节目录，正文让 Agent 按需读取，尽量少改动提示词。 */
  focusText(agent) {
    if (!agent?.id || this.isIsolated(agent)) return '';
    const focus = this.sessions.focus.get(agent.id);
    if (!focus) return '';
    const cwd = agent.session?.header.cwd ?? this.workspace;
    const store = this.stores.get(this.paths.get(cwd));
    const doc = store?.snapshot(focus.vaultId);
    const node = doc?.nodes.find(item => item.id === focus.nodeId);
    if (!node) return '';
    const normalize = value => String(value).replace(/[\r\n]/g, ' ');
    const lines = [
      '<llm-mindmap-focus> 用户正在侧栏看这篇笔记，仅作参考；需要正文时用 llm_mindmap_read（scope=node）读取。',
      `Vault ${doc.vaultId} · 节点 ${node.id} · ${normalize(node.title)}`,
      ...noteSections(doc, node).map(section => `§${section.num} ${section.key} ${normalize(section.title)}`),
    ];
    const closer = '\n</llm-mindmap-focus>';
    return lines.join('\n').slice(0, 1500 - closer.length) + closer;
  }

  async install({ readSource = readSourceSection, extraRoutes = attachmentRoutes() } = {}) {
    const ctx = this.ctx;
    const routePath = this.config.routePath;
    const store = await this.storeIn();
    if (ctx.tools) registerTools(ctx, {
      storeForAgent: agent => this.storeForAgent(agent), readSource,
      authorizeAgent: (agent, name) => {
        if (this.isIsolated(agent) && !READONLY_TOOLS.includes(name)) {
          throw new MindMapError(403, '追问会话只能读导图；要写进导图，请让用户点回答下面的「存到导图」');
        }
      },
    });
    if (ctx.systemPrompt) {
      ctx.effect(() => ctx.systemPrompt.context({
        name: 'llm-mindmap-index', order: 180, interpolate: false, text: context => this.index(context),
      }));
      ctx.effect(() => ctx.systemPrompt.context({
        name: 'llm-mindmap-focus', order: 181, interpolate: false,
        text: ({ agent, scope }) => this.focusText(agent ?? scope),
      }));
      ctx.effect(() => ctx.systemPrompt.context({
        name: 'llm-mindmap-anchor', order: 180, interpolate: false, required: true,
        text: ({ agent, scope }) => {
          agent ??= scope;
          if (!agent?.id) return '';
          const cwd = agent.session?.header.cwd ?? this.workspace;
          const store = this.stores.get(this.paths.get(cwd));
          const entry = store?.sessionAnchor(agent.id);
          return entry ? this.sessions.context(entry.thread, entry.anchor) : '';
        },
      }));
    }
    const handler = createWebHandler({
      store, routePath, getStore: sessionId => this.storeForSession(sessionId),
      sessions: ctx.sessionController ? this.sessions : undefined, extraRoutes,
      ...(ctx.connection ? { requireOwner: req => {
        const admission = ctx.connection.admit(req);
        if (admission.peer?.principal.kind !== 'owner') {
          throw new MindMapError(admission.rejection ?? 403, '该操作需要 Harness Owner 登录');
        }
      } } : {}),
      logError: error => (ctx.logger ?? console).error(error),
    });
    if (ctx.webServer) ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: routePath, handler }));
    if (ctx.sessionController) ctx.on('agent/created', async ({ agent }) => {
      await this.storeForAgent(agent);
      if (this.isIsolated(agent)) this.sessions.restrict(agent);
    });
    return handler;
  }

  async review(request, invocation) {
    requireRpcOwner(invocation);
    const input = reviewRequest.parse(request);
    const store = await this.storeForSession(input.sessionId);
    return store.review(input.vaultId, input.expectedRevision, input.proposalId, input.decision, input.edits);
  }

  async writeOverview(request, invocation) {
    requireRpcOwner(invocation);
    const input = writeRequest.parse(request);
    const store = await this.storeForSession(input.sessionId);
    return store.transact(input.vaultId, input.expectedRevision, doc => setOverview(doc, input.nodeId, input.overview));
  }
}

class MindMapService extends Service {
  constructor(ctx, host) {
    super(ctx, serviceKey);
    this.host = host;
    this.typertRemote = Object.freeze({ service: this, serviceKey, namespace: serviceKey });
  }

  review(request) { return this.host.review(request, this.ctx.invocation); }
  writeOverview(request) { return this.host.writeOverview(request, this.ctx.invocation); }
}

export const inject = ['webServer', 'connection', 'tools', 'systemPrompt', 'sessionController', 'remoteAccess', 'typert', 'llm', 'agents'];

export async function apply(ctx, config = {}) {
  const host = new MindMapHost(ctx, config);
  new MindMapService(ctx, host);
  ctx.effect(() => ctx.typert.register(remoteContribution));
  await host.install();
}
