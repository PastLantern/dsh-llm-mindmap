import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInitialMindMapData, EXAMPLE_NAMES, TEMPLATE_PRESETS } from './seed.js';
import { createVaultSchema, documentSchema, id, registrySchema, revisionSchema } from './schema.js';
import { decideProposal, find, MindMapError, newId, newThread, now, resolveAnchor, resolveThreadInput, sameAnchor, upsertNode } from './changes.js';
import { markdownFiles, noteSections } from './markdown.js';

const DEFAULT_VAULT = 'default-llm';

async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  }
}

export async function atomicWrite(file, content) {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomUUID()}.tmp`;
  await writeFile(tmp, content, { flag: 'wx' });
  try {
    await rename(tmp, file);
  } finally {
    await unlink(tmp).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

const writeJson = (file, value) => atomicWrite(file, JSON.stringify(value, null, 2) + '\n');

export function clonePreset(templateId) {
  if (!Object.hasOwn(TEMPLATE_PRESETS, templateId)) throw new MindMapError(400, '未知模板预设');
  return structuredClone(TEMPLATE_PRESETS[templateId]);
}

function migrate(legacy) {
  if (legacy.version !== 1) throw new MindMapError(400, '无法识别旧版导图格式');
  return {
    ...legacy, version: 2, vaultId: DEFAULT_VAULT, revision: legacy.revision ?? 1,
    template: legacy.template ?? clonePreset('llm'), dispatchTarget: legacy.dispatchTarget ?? 'isolated',
    nodes: legacy.nodes.map(node => ({
      ...node, nodeKind: node.nodeKind ?? 'concept',
      note: { overview: '', blocks: [], ...node.note },
    })),
    problems: legacy.problems.map(problem => ({ ...problem, customFields: problem.customFields ?? {} })),
    proposals: legacy.proposals ?? [], anchoredThreads: legacy.anchoredThreads ?? [], assets: legacy.assets ?? [],
  };
}

function validateDocument(value, vaultId) {
  const doc = documentSchema.parse(value);
  if (doc.vaultId !== vaultId) throw new MindMapError(400, 'Vault ID 与状态不符');
  const nodes = new Map(doc.nodes.map(node => [node.id, node]));
  const visited = new Set();
  for (const node of doc.nodes) {
    const ancestors = new Set();
    let current = node;
    while (current && !visited.has(current.id)) {
      if (ancestors.has(current.id)) throw new MindMapError(400, '父节点关系存在环');
      ancestors.add(current.id);
      if (current.parentId === null) break;
      current = nodes.get(current.parentId);
      if (!current) throw new MindMapError(400, '父节点不存在');
    }
    for (const ancestor of ancestors) visited.add(ancestor);
    for (const block of node.note.blocks) {
      if (block.kind === 'subnode_ref' && nodes.get(block.linkedNodeId)?.parentId !== node.id) {
        throw new MindMapError(400, '引用必须指向直接子节点');
      }
    }
  }
  for (const problem of doc.problems) {
    if (!nodes.has(problem.nodeId)) throw new MindMapError(400, '母题卡的节点不存在');
  }
  const activeAnchors = new Set();
  for (const thread of doc.anchoredThreads) {
    resolveAnchor(doc, thread);
    const key = JSON.stringify([thread.scope, thread.nodeId, thread.blockId, thread.problemId, thread.quote?.id ?? null]);
    if (!thread.archived && activeAnchors.has(key)) throw new MindMapError(409, '该锚点已有未归档线程');
    if (!thread.archived) activeAnchors.add(key);
  }
  return doc;
}

const UNDO_LIMIT = 30;
const UNDO_TTL = 30 * 60 * 1000;

export class Store {
  #queues = new Map();
  #states = new Map();
  #undo = new Map();
  #registry;

  constructor(workspace, { autoSyncMarkdown = true, onExportError = console.error } = {}) {
    this.directory = path.resolve(workspace, '.llm-mindmap');
    this.autoSyncMarkdown = autoSyncMarkdown;
    this.onExportError = onExportError;
    this.ready = this.#load();
  }

  vaultDirectory(vaultId) {
    return path.join(this.directory, 'vaults', id.parse(vaultId));
  }

  #stateFile(vaultId) {
    return path.join(this.vaultDirectory(vaultId), 'mindmap.v2.json');
  }

  async #load() {
    const registryFile = path.join(this.directory, 'vaults.json');
    let registry = await readJson(registryFile);
    if (!registry) {
      const legacy = await readJson(path.join(this.directory, 'mindmap.v1.json'));
      const existing = await readJson(this.#stateFile(DEFAULT_VAULT));
      const data = existing ?? (legacy ? migrate(legacy) : createInitialMindMapData());
      const doc = validateDocument(data, DEFAULT_VAULT);
      if (!existing) await writeJson(this.#stateFile(DEFAULT_VAULT), doc);
      const time = now();
      registry = {
        version: 2, activeVaultId: DEFAULT_VAULT, vaults: [{
          id: DEFAULT_VAULT, name: '大模型知识库', templateId: doc.template.id, createdAt: time, updatedAt: time,
        }],
      };
      if (!legacy && !existing) {
        const algo = createInitialMindMapData('demo-algo', 'algo');
        await writeJson(this.#stateFile(algo.vaultId), validateDocument(algo, algo.vaultId));
        registry.vaults.push({ id: algo.vaultId, name: EXAMPLE_NAMES.algo, templateId: 'algo', createdAt: time, updatedAt: time });
      }
      await writeJson(registryFile, registry);
    }
    const validated = registrySchema.parse(registry);
    for (const meta of validated.vaults) {
      const doc = validateDocument(await readJson(this.#stateFile(meta.id)), meta.id);
      // 旧版本点了追问就会建讨论；一句都没问过的空讨论在这里清掉，对应的会话记为退役
      const talked = doc.anchoredThreads.filter(thread => thread.messages.some(item => item.role === 'user'));
      if (talked.length !== doc.anchoredThreads.length) {
        const retired = doc.anchoredThreads.filter(thread => !talked.includes(thread) && thread.harnessSessionId).map(thread => thread.harnessSessionId);
        doc.anchoredThreads = talked;
        if (retired.length) doc.retiredSessionIds = [...new Set([...(doc.retiredSessionIds ?? []), ...retired])];
        await writeJson(this.#stateFile(meta.id), doc);
      }
      this.#states.set(meta.id, doc);
      await this.#sync(doc, meta.name);
    }
    this.#registry = validated;
  }

  #queue(key, work) {
    const result = (this.#queues.get(key) ?? Promise.resolve()).then(work);
    const tail = result.catch(() => {});
    this.#queues.set(key, tail);
    void tail.then(() => { if (this.#queues.get(key) === tail) this.#queues.delete(key); });
    return result;
  }

  snapshot(vaultId = this.#registry?.activeVaultId) {
    return structuredClone(this.#states.get(vaultId));
  }

  /** 是否是追问会话（包括已删除讨论但会话还留在 Harness 里的），这类会话只能用只读工具。 */
  hasSession(sessionId) {
    for (const doc of this.#states.values()) {
      if (doc.anchoredThreads.some(thread => thread.harnessSessionId === sessionId)) return true;
      if (doc.retiredSessionIds?.includes(sessionId)) return true;
    }
    return false;
  }

  boundSession(sessionId) {
    for (const doc of this.#states.values()) {
      if (doc.anchoredThreads.some(thread => thread.harnessSessionId === sessionId)) return true;
    }
    return false;
  }

  async retireSessions(vaultId, sessionIds) {
    if (!sessionIds.length) return undefined;
    return this.transact(vaultId, undefined, doc => {
      doc.retiredSessionIds = [...new Set([...(doc.retiredSessionIds ?? []), ...sessionIds])].slice(-500);
    });
  }

  /** 追问会话顶栏用：这个会话对应哪篇笔记、哪一节、哪句话，从哪个会话发起。 */
  sessionThreadInfo(sessionId) {
    for (const doc of this.#states.values()) {
      const thread = doc.anchoredThreads.find(item => item.harnessSessionId === sessionId);
      if (!thread) continue;
      const node = doc.nodes.find(item => item.id === thread.nodeId);
      const section = node && thread.blockId ? noteSections(doc, node).find(item => item.key === thread.blockId) : null;
      const problem = thread.problemId ? doc.problems.find(item => item.id === thread.problemId) : null;
      return structuredClone({
        vaultId: doc.vaultId, threadId: thread.id, scope: thread.scope, nodeId: thread.nodeId, nodeTitle: node?.title ?? '',
        section: section ? { num: section.num, title: section.title } : null, quote: thread.quote?.text ?? null,
        problemTitle: problem?.title ?? null, originSessionId: thread.originSessionId ?? null, archived: thread.archived,
      });
    }
    return undefined;
  }

  sessionAnchor(sessionId) {
    for (const doc of this.#states.values()) {
      const thread = doc.anchoredThreads.find(item => item.harnessSessionId === sessionId);
      if (thread) return structuredClone({ vaultId: doc.vaultId, thread, anchor: resolveAnchor(doc, thread) });
    }
    return undefined;
  }

  registrySnapshot() {
    if (!this.#registry) return undefined;
    const registry = structuredClone(this.#registry);
    for (const meta of registry.vaults) {
      const doc = this.#states.get(meta.id);
      meta.templateId = doc.template.id;
      meta.updatedAt = doc.updatedAt ?? meta.updatedAt;
    }
    return registry;
  }

  async listVaults() {
    await this.ready;
    return this.registrySnapshot();
  }

  async read(vaultId) {
    await this.ready;
    const doc = this.snapshot(vaultId);
    if (!doc) throw new MindMapError(404, 'Vault 不存在');
    return doc;
  }

  #checkRevision(doc, expectedRevision) {
    revisionSchema.parse(expectedRevision);
    if (expectedRevision !== undefined && expectedRevision !== doc.revision) {
      throw new MindMapError(409, '版本已变更，请刷新后重试', { revision: doc.revision });
    }
  }

  async transact(vaultId, expectedRevision, change, { replay } = {}) {
    await this.ready;
    const key = vaultId ?? this.#registry.activeVaultId;
    return this.#queue(key, async () => {
      const doc = this.#states.get(key);
      if (!doc) throw new MindMapError(404, 'Vault 不存在');
      const prior = replay?.(structuredClone(doc));
      if (prior !== undefined) return { ...structuredClone(doc), result: prior };
      this.#checkRevision(doc, expectedRevision);
      const draft = structuredClone(doc);
      const result = await change(draft);
      draft.revision = doc.revision + 1;
      draft.updatedAt = now();
      const checked = validateDocument(draft, key);
      await writeJson(this.#stateFile(key), checked);
      this.#states.set(key, checked);
      await this.#sync(checked, this.#registry.vaults.find(meta => meta.id === key).name);
      return { ...structuredClone(checked), ...(result === undefined ? {} : { result: structuredClone(result) }) };
    });
  }

  /** 轻量版本号，侧栏用它判断 Agent 或其他窗口是否改过导图。 */
  async revisionInfo(vaultId) {
    await this.ready;
    const doc = this.#states.get(vaultId ?? this.#registry.activeVaultId);
    if (!doc) throw new MindMapError(404, 'Vault 不存在');
    return { vaultId: doc.vaultId, revision: doc.revision, activeVaultId: this.#registry.activeVaultId, pending: doc.proposals.filter(item => item.status === 'pending').length };
  }

  /** 删除、移动这类改动可以撤销：记下改动前的整份文档，撤销时只要中间没有别的改动就整份还原。 */
  async undoable(vaultId, expectedRevision, change) {
    let before;
    const result = await this.transact(vaultId, expectedRevision, draft => {
      before = structuredClone(draft);
      return change(draft);
    });
    const token = randomUUID();
    const time = Date.now();
    for (const [key, entry] of this.#undo) if (time - entry.time > UNDO_TTL) this.#undo.delete(key);
    while (this.#undo.size >= UNDO_LIMIT) this.#undo.delete(this.#undo.keys().next().value);
    this.#undo.set(token, { vaultId: result.vaultId, revision: result.revision, before, time });
    return { ...result, undoToken: token };
  }

  async undo(token) {
    const entry = this.#undo.get(token);
    if (!entry) throw new MindMapError(404, '这一步已经不能撤销了');
    try {
      return await this.transact(entry.vaultId, entry.revision, draft => {
        for (const key of Object.keys(draft)) if (!['vaultId', 'revision', 'version'].includes(key)) delete draft[key];
        for (const [key, value] of Object.entries(entry.before)) if (!['vaultId', 'revision', 'version'].includes(key)) draft[key] = value;
      });
    } catch (error) {
      if (error instanceof MindMapError && error.status === 409) throw new MindMapError(409, '之后又有新的改动，这一步不能撤销了');
      throw error;
    } finally {
      this.#undo.delete(token);
    }
  }

  async #changeRegistry(change) {
    await this.ready;
    return this.#queue(null, () => change(this.registrySnapshot()));
  }

  async #saveRegistry(registry) {
    const checked = registrySchema.parse(registry);
    await writeJson(path.join(this.directory, 'vaults.json'), checked);
    this.#registry = checked;
  }

  async createVault(input, populate, { sourceVaultId, expectedRevision } = {}) {
    const { name, description, templateId = 'llm' } = createVaultSchema.parse(input);
    const template = clonePreset(templateId);
    return this.#changeRegistry(registry => this.#queue(sourceVaultId ?? registry.activeVaultId, async () => {
      const source = this.#states.get(sourceVaultId ?? registry.activeVaultId);
      if (!source) throw new MindMapError(404, 'Vault 不存在');
      this.#checkRevision(source, expectedRevision);
      const vaultId = newId('vault');
      const time = now();
      const meta = { id: vaultId, name, description, templateId, createdAt: time, updatedAt: time };
      const doc = { version: 2, vaultId, revision: 1, template, dispatchTarget: 'isolated', nodes: [], problems: [], proposals: [], anchoredThreads: [], assets: [] };
      if (populate) await populate(doc);
      else upsertNode(doc, { parentId: null, title: name });
      const checked = validateDocument(doc, vaultId);
      meta.templateId = checked.template.id;
      await writeJson(this.#stateFile(vaultId), checked);
      registry.vaults.push(meta);
      registry.activeVaultId = vaultId;
      await this.#saveRegistry(registry);
      this.#states.set(vaultId, checked);
      await this.#sync(checked, name);
      return { ...this.registrySnapshot(), vault: meta, revision: checked.revision, state: structuredClone(checked) };
    }));
  }

  createExample(example, input, controls) {
    if (!Object.hasOwn(EXAMPLE_NAMES, example)) throw new MindMapError(400, '请选择示例库');
    return this.createVault({ name: input.name || EXAMPLE_NAMES[example], templateId: example }, doc => {
      Object.assign(doc, createInitialMindMapData(doc.vaultId, example));
    }, controls);
  }

  async activateVault(vaultId, expectedRevision) {
    return this.#changeRegistry(registry => this.#queue(vaultId, async () => {
      find(registry.vaults, vaultId, 'Vault');
      const doc = this.#states.get(vaultId);
      this.#checkRevision(doc, expectedRevision);
      registry.activeVaultId = vaultId;
      await this.#saveRegistry(registry);
      return { ...this.registrySnapshot(), revision: doc.revision };
    }));
  }

  async deleteVault(vaultId, expectedRevision) {
    return this.#changeRegistry(registry => this.#queue(vaultId, async () => {
      find(registry.vaults, vaultId, 'Vault');
      this.#checkRevision(this.#states.get(vaultId), expectedRevision);
      if (registry.vaults.length === 1) throw new MindMapError(400, '必须保留至少一个 Vault');
      registry.vaults = registry.vaults.filter(meta => meta.id !== vaultId);
      if (registry.activeVaultId === vaultId) registry.activeVaultId = registry.vaults[0].id;
      await this.#saveRegistry(registry);
      this.#states.delete(vaultId);
      return { ...this.registrySnapshot(), revision: this.#states.get(registry.activeVaultId).revision };
    }));
  }

  async setTemplate(vaultId, expectedRevision, template) {
    return this.#changeRegistry(async registry => {
      const result = await this.transact(vaultId, expectedRevision, doc => { doc.template = template; });
      const meta = find(registry.vaults, result.vaultId, 'Vault');
      meta.templateId = result.template.id;
      meta.updatedAt = result.updatedAt;
      await this.#saveRegistry(registry);
      return result;
    });
  }

  async review(vaultId, expectedRevision, proposalId, decision, edits) {
    return this.transact(vaultId, expectedRevision, doc => {
      return decideProposal(doc, find(doc.proposals, proposalId, '提案'), decision, edits);
    }, { replay: doc => {
      const proposal = find(doc.proposals, proposalId, '提案');
      if (proposal.status === 'pending') return undefined;
      if (proposal.status !== (decision === 'accept' ? 'accepted' : 'rejected')) throw new MindMapError(409, '该提案已审核');
      return proposal;
    } });
  }

  async openThread(vaultId, expectedRevision, input, createSession, resetId) {
    return this.transact(vaultId, expectedRevision, async doc => {
      const anchor = resetId ? resolveAnchor(doc, find(doc.anchoredThreads, resetId, '线程')) : resolveThreadInput(doc, input);
      if (resetId) Object.assign(find(doc.anchoredThreads, resetId, '线程'), { archived: true, updatedAt: now() });
      const existing = !resetId && doc.anchoredThreads.find(thread => !thread.archived && sameAnchor(thread, anchor));
      const thread = existing || newThread(anchor);
      if (createSession) thread.harnessSessionId = await createSession(thread);
      if (!existing) doc.anchoredThreads.push(thread);
      return thread;
    }, { replay: doc => {
      if (resetId) {
        const old = find(doc.anchoredThreads, resetId, '线程');
        if (old.archived) throw new MindMapError(409, '该线程已归档');
        return undefined;
      }
      const anchor = resolveThreadInput(doc, input);
      const existing = doc.anchoredThreads.find(thread => !thread.archived && sameAnchor(thread, anchor));
      if (existing && (!createSession || existing.harnessSessionId)) return existing;
      return undefined;
    } });
  }

  async markdown(vaultId) {
    const doc = await this.read(vaultId);
    const meta = find(this.#registry.vaults, doc.vaultId, 'Vault');
    const markdownDir = path.join(this.vaultDirectory(doc.vaultId), 'markdown');
    return {
      vaultId: doc.vaultId,
      vaultName: meta.name,
      markdownDir,
      files: markdownFiles(doc, meta.name),
    };
  }

  async #sync(doc, title) {
    if (!this.autoSyncMarkdown) return;
    try {
      const root = path.join(this.vaultDirectory(doc.vaultId), 'markdown');
      const files = markdownFiles(doc, title);
      const exports = await Promise.allSettled(Object.entries(files).map(([file, content]) => atomicWrite(path.join(root, file), content)));
      const failure = exports.find(result => result.status === 'rejected');
      if (failure) throw failure.reason;
      for (const folder of ['nodes', 'problems']) {
        const dir = path.join(root, folder);
        await mkdir(dir, { recursive: true });
        for (const file of await readdir(dir)) {
          if (file.endsWith('.md') && !Object.hasOwn(files, `${folder}/${file}`)) await unlink(path.join(dir, file));
        }
      }
    } catch (error) {
      this.onExportError(error);
    }
  }
}
