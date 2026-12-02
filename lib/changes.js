import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  anchorSchema, id, mastery, nodeSchema, noteBlock, problemSchema, proposalKind, quoteSelection, variantSchema,
} from './schema.js';

export class MindMapError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export function find(items, entityId, label) {
  const item = items.find(value => value.id === entityId);
  if (!item) throw new MindMapError(404, `${label}不存在：${entityId}`);
  return item;
}

export const now = () => new Date().toISOString();
export const newId = prefix => `${prefix}-${randomUUID()}`;
const nodeInput = nodeSchema.pick({
  parentId: true, category: true, nodeKind: true, title: true, summary: true, keyFormula: true, mastery: true,
}).strip().partial();
const noteInput = noteBlock.pick({ tag: true, title: true, content: true, assetRefs: true }).strip().partial();
const problemInput = problemSchema.omit({ id: true, updatedAt: true }).strip().partial();
const variantInput = variantSchema.omit({ id: true }).strip().partial();

function addReference(parent, node, tag = '通用知识') {
  if (parent.note.blocks.some(block => block.kind === 'subnode_ref' && block.linkedNodeId === node.id)) return;
  const addedAt = now().slice(0, 7);
  parent.note.blocks.push({ id: newId('nb'), kind: 'subnode_ref', linkedNodeId: node.id, tag, addedAt });
  parent.updatedAt = now();
}

export function upsertNode(doc, input, nodeId, insertParentRef = false) {
  const fields = nodeInput.parse(input);
  const existing = nodeId ? find(doc.nodes, nodeId, '节点') : null;
  const parentId = fields.parentId !== undefined ? fields.parentId : existing ? existing.parentId : doc.nodes[0]?.id ?? null;
  const parent = parentId === null ? null : find(doc.nodes, parentId, '父节点');
  if (existing && ((existing.parentId === null) !== (parentId === null))) {
    throw new MindMapError(400, '根节点与子节点之间不能互相转换');
  }
  const node = existing ?? {
    id: newId('node'), category: parent?.category ?? 'root', nodeKind: 'concept',
    summary: '', mastery: 'untested', note: { overview: '', blocks: [] },
  };
  if (existing?.parentId && existing.parentId !== parentId) {
    const previous = find(doc.nodes, existing.parentId, '父节点');
    previous.note.blocks = previous.note.blocks.filter(block => block.linkedNodeId !== existing.id);
    previous.updatedAt = now();
  }
  Object.assign(node, fields, { parentId, updatedAt: now() });
  if (!existing) doc.nodes.push(node);
  if (insertParentRef && parent) addReference(parent, node, doc.template.noteTags[0]);
  return node;
}

export function deleteNode(doc, nodeId) {
  const node = find(doc.nodes, nodeId, '节点');
  if (node.parentId === null) throw new MindMapError(400, '不能删除根节点');
  const removed = new Set([nodeId]);
  for (const current of removed) {
    for (const child of doc.nodes) if (child.parentId === current) removed.add(child.id);
  }
  doc.nodes = doc.nodes.filter(item => !removed.has(item.id));
  for (const item of doc.nodes) {
    item.note.blocks = item.note.blocks.filter(block => block.kind !== 'subnode_ref' || !removed.has(block.linkedNodeId));
  }
  doc.problems = doc.problems.filter(problem => !removed.has(problem.nodeId));
  doc.anchoredThreads = doc.anchoredThreads.filter(thread => !removed.has(thread.nodeId));
}

export function setOverview(doc, nodeId, overview) {
  const node = find(doc.nodes, nodeId, '节点');
  node.note.overview = z.string().parse(overview);
  node.updatedAt = now();
  return node;
}

export function upsertBlock(doc, nodeId, input, blockId) {
  const node = find(doc.nodes, nodeId, '节点');
  const fields = noteInput.parse(input);
  const block = blockId ? find(node.note.blocks, blockId, '笔记块') : {
    id: newId('nb'), addedAt: now().slice(0, 7), tag: doc.template.noteTags[0] ?? '', content: '',
  };
  if (block.kind === 'subnode_ref') throw new MindMapError(400, '请在目标子节点修改内容');
  Object.assign(block, fields);
  if (!blockId) node.note.blocks.push(block);
  if (fields.title !== undefined) {
    for (const thread of doc.anchoredThreads.filter(item => sameSection(item, { scope: 'block', nodeId, blockId: block.id }))) {
      if (!thread.quote) thread.anchorTitle = fields.title;
      thread.updatedAt = now();
    }
  }
  node.updatedAt = now();
  return block;
}

export function deleteBlock(doc, nodeId, blockId) {
  const node = find(doc.nodes, nodeId, '节点');
  find(node.note.blocks, blockId, '笔记块');
  node.note.blocks = node.note.blocks.filter(block => block.id !== blockId);
  doc.anchoredThreads = doc.anchoredThreads.filter(thread => !sameSection(thread, { scope: 'block', nodeId, blockId }));
  node.updatedAt = now();
}

export function promoteBlock(doc, nodeId, blockId, overrides = {}) {
  const parent = find(doc.nodes, nodeId, '节点');
  const block = find(parent.note.blocks, blockId, '笔记块');
  if (block.kind === 'subnode_ref') throw new MindMapError(409, '该笔记块已经升格');
  const title = overrides.targetTitle ?? block.title;
  const summary = overrides.targetSummary ?? Array.from(block.content.split(/\r?\n/)[0]).slice(0, 40).join('');
  const child = upsertNode(doc, { parentId: nodeId, title, summary, nodeKind: overrides.nodeKind ?? 'concept' });
  child.note.overview = block.content.replace(/\[\[#/g, `[[${nodeId}#`);
  if (block.assetRefs) child.note.assetRefs = block.assetRefs;
  parent.note.blocks[parent.note.blocks.indexOf(block)] = {
    id: block.id, kind: 'subnode_ref', linkedNodeId: child.id, tag: block.tag, addedAt: block.addedAt,
  };
  parent.updatedAt = now();
  for (const thread of doc.anchoredThreads.filter(item => sameSection(item, { scope: 'block', nodeId, blockId }))) {
    Object.assign(thread, { nodeId: child.id, blockId: 'overview', updatedAt: now() });
    if (!thread.quote) thread.anchorTitle = title;
  }
  rewriteRefs(doc, ref => ref.nodeId === nodeId && ref.blockId === blockId
    ? `${child.id}#overview${ref.heading ? '>' + ref.heading : ''}` : null);
  return child;
}

export function upsertProblem(doc, input, problemId) {
  const fields = problemInput.parse(input);
  const problem = problemId ? find(doc.problems, problemId, '母题卡') : {
    id: newId('problem'), problemType: 'general', mastery: 'untested', triggerCues: [], solutionSteps: [],
    canonicalQuestion: '', canonicalAnswer: '', variants: [], customFields: {},
  };
  if (problemId && fields.nodeId && fields.nodeId !== problem.nodeId) {
    for (const thread of doc.anchoredThreads.filter(item => item.problemId === problemId)) thread.nodeId = fields.nodeId;
  }
  Object.assign(problem, fields, { updatedAt: now() });
  if (!problemId) doc.problems.push(problem);
  if (fields.title !== undefined) {
    for (const thread of doc.anchoredThreads.filter(item => item.problemId === problem.id)) {
      thread.anchorTitle = fields.title;
      thread.updatedAt = now();
    }
  }
  return problem;
}

export function deleteProblem(doc, problemId) {
  find(doc.problems, problemId, '母题卡');
  doc.problems = doc.problems.filter(problem => problem.id !== problemId);
  doc.anchoredThreads = doc.anchoredThreads.filter(thread => thread.problemId !== problemId);
}

export function appendVariant(doc, problemId, input) {
  const problem = find(doc.problems, problemId, '母题卡');
  const variant = { id: newId('variant'), ...variantInput.parse(input) };
  problem.variants.push(variant);
  problem.updatedAt = now();
  return variant;
}

const requiredText = z.string().trim().min(1);
const proposalPayloads = {
  upsert_node: nodeInput.extend({
    parentId: id.nullable(), nodeId: id.optional(), title: requiredText, summary: z.string(), insertParentRef: z.boolean().optional(),
  }),
  append_note_block: noteInput.extend({ nodeId: id, blockTitle: requiredText, tag: requiredText, content: requiredText, afterBlockId: id.optional() }),
  promote_block: z.object({
    nodeId: id, blockId: id, targetTitle: requiredText.optional(), targetSummary: z.string().optional(),
    nodeKind: nodeSchema.shape.nodeKind.optional(),
  }),
  attach_problem: problemInput.extend({
    nodeId: id, problemType: problemSchema.shape.problemType, title: requiredText,
    triggerCues: problemSchema.shape.triggerCues, solutionSteps: problemSchema.shape.solutionSteps,
    canonicalQuestion: z.string(), canonicalAnswer: z.string(),
  }),
  append_variant: variantInput.extend({
    problemId: id, variantTitle: requiredText, prompt: z.string(), keyDiff: z.string(), answerNotes: z.string(),
  }),
};

export function stageProposal(doc, kind, input) {
  proposalKind.parse(kind);
  const { rationale, sourceExcerpt } = z.object({ rationale: requiredText, sourceExcerpt: z.string().optional() }).parse(input);
  const payload = proposalPayloads[kind].parse(input);
  const proposal = { id: newId('prop'), kind, status: 'pending', rationale, ...(sourceExcerpt === undefined ? {} : { sourceExcerpt }), payload, createdAt: now() };
  doc.proposals.push(proposal);
  return proposal;
}

const proposalChanges = {
  upsert_node: (doc, p) => upsertNode(doc, p, p.nodeId, p.insertParentRef),
  append_note_block: (doc, p) => {
    const block = upsertBlock(doc, p.nodeId, { ...p, title: p.blockTitle });
    if (p.afterBlockId) placeBlock(doc, p.nodeId, block.id, { afterId: p.afterBlockId });
    return block;
  },
  promote_block: (doc, p) => promoteBlock(doc, p.nodeId, p.blockId, p),
  attach_problem: upsertProblem,
  append_variant: (doc, p) => appendVariant(doc, p.problemId, { ...p, title: p.variantTitle }),
};

export function decideProposal(doc, proposal, decision, edits = {}) {
  if (decision === 'accept') {
    const payload = proposalPayloads[proposal.kind].parse({ ...proposal.payload, ...edits });
    const created = proposalChanges[proposal.kind](doc, payload);
    proposal.payload = payload;
    if (proposal.kind === 'upsert_node') {
      proposal.appliedTarget = { kind: 'node', nodeId: created.id, isNew: !payload.nodeId };
    } else if (proposal.kind === 'append_note_block') {
      proposal.appliedTarget = { kind: 'block', nodeId: payload.nodeId, blockId: created.id };
    } else if (proposal.kind === 'promote_block') {
      proposal.appliedTarget = { kind: 'node', nodeId: created.id, parentNodeId: payload.nodeId, isNew: true };
    } else if (proposal.kind === 'attach_problem') {
      proposal.appliedTarget = { kind: 'problem', nodeId: created.nodeId, problemId: created.id };
    } else if (proposal.kind === 'append_variant') {
      const problem = find(doc.problems, payload.problemId, '母题卡');
      proposal.appliedTarget = {
        kind: 'problem',
        nodeId: problem.nodeId,
        problemId: problem.id,
        variantId: created.id,
      };
    }
  }
  proposal.status = decision === 'accept' ? 'accepted' : 'rejected';
  proposal.decidedAt = now();
  return proposal;
}

export function quizFeedback(doc, input) {
  const fields = z.object({ problemId: id.optional(), nodeId: id.optional(), mastery, newVariant: z.record(z.string(), z.unknown()).optional() }).parse(input);
  if (!fields.problemId && !fields.nodeId) throw new MindMapError(400, '请选择母题卡或节点');
  if (fields.problemId) upsertProblem(doc, { mastery: fields.mastery }, fields.problemId);
  if (fields.nodeId) upsertNode(doc, { mastery: fields.mastery }, fields.nodeId);
  if (fields.newVariant) return stageProposal(doc, 'append_variant', {
    ...fields.newVariant, problemId: fields.problemId, rationale: fields.newVariant.rationale ?? '测验反馈',
  });
  return null;
}

export function sameAnchor(thread, anchor) {
  return sameSection(thread, anchor) && (thread.quote?.id ?? null) === (anchor.quote?.id ?? null);
}

function sameSection(thread, anchor) {
  return thread.scope === anchor.scope && thread.nodeId === anchor.nodeId
    && thread.blockId === (anchor.blockId ?? null) && thread.problemId === (anchor.problemId ?? null);
}

export function resolveAnchor(doc, input) {
  const { scope, nodeId, blockId = null, problemId = null, quote } = anchorSchema.parse(input);
  const node = find(doc.nodes, nodeId, '节点');
  if ((scope === 'block') !== (blockId !== null) || (scope === 'problem') !== (problemId !== null)) {
    throw new MindMapError(400, '线程锚点与范围不匹配');
  }
  const block = scope === 'block' && blockId !== 'overview' ? find(node.note.blocks, blockId, '笔记块') : null;
  if (block?.kind === 'subnode_ref') throw new MindMapError(400, '请在目标子节点开启讨论');
  if (quote && scope !== 'block') throw new MindMapError(400, '划词只适用于笔记');
  const problem = scope === 'problem' ? find(doc.problems, problemId, '母题卡') : null;
  if (problem && problem.nodeId !== nodeId) throw new MindMapError(400, '母题卡不属于该节点');
  const anchorTitle = quote ? '划词 · ' + quote.text.slice(0, 80)
    : problem?.title ?? block?.title ?? (scope === 'block' ? `${node.title} / 核心框架` : node.title);
  return { scope, nodeId, blockId, problemId, node, block, problem, anchorTitle, ...(quote ? { quote } : {}) };
}

export function resolveThreadInput(doc, input) {
  const { quoteId, selection } = z.object({ quoteId: id.optional(), selection: quoteSelection.optional() }).parse(input);
  const { scope, nodeId, blockId, problemId } = input;
  const target = { scope, nodeId, blockId, problemId };
  const anchor = resolveAnchor(doc, target);
  if (!selection && !quoteId) return anchor;
  if (anchor.scope !== 'block') throw new MindMapError(400, '划词只适用于笔记');
  const references = doc.anchoredThreads.filter(thread => thread.quote && sameSection(thread, anchor));
  if (quoteId) {
    const match = references.find(thread => thread.quote.id === quoteId);
    if (!match) throw new MindMapError(404, '引文不存在');
    return resolveAnchor(doc, { ...target, quote: match.quote });
  }
  const prior = references.find(({ quote }) => quote.text === selection.text && quote.start === selection.start
    && quote.before === selection.before && quote.after === selection.after);
  return resolveAnchor(doc, { ...target, quote: prior?.quote ?? { ...selection, id: newId('ref') } });
}

export function newThread(anchor) {
  const { scope, nodeId, blockId, problemId, anchorTitle, quote } = anchor;
  return {
    id: newId('thread'), scope, nodeId, blockId, problemId, anchorTitle,
    title: quote ? anchorTitle : `批注 · ${anchorTitle}`, archived: false, createdAt: now(), updatedAt: now(), messages: [],
    ...(quote ? { quote } : {}),
  };
}

export const message = (role, text) => ({ id: newId('msg'), role, text, createdAt: now() });


// ---- 0.2：节点移动、小节排序、复习排期、掌握度汇总、小节引用 ----

const MASTERY_RANK = { weak: 0, assisted: 1, mastered: 2 };

/** 有复习卡的节点，掌握度由卡片汇总：取已测卡片里最弱的一档；还有未测的卡时最高算“熟悉”。 */
export function nodeMastery(doc, node) {
  const cards = doc.problems.filter(problem => problem.nodeId === node.id);
  if (!cards.length) return node.mastery;
  const tested = cards.filter(card => card.mastery !== 'untested');
  if (!tested.length) return 'untested';
  let result = tested.reduce((low, card) => (MASTERY_RANK[card.mastery] < MASTERY_RANK[low] ? card.mastery : low), 'mastered');
  if (result === 'mastered' && tested.length < cards.length) result = 'assisted';
  return result;
}

function isDescendant(doc, nodeId, ancestorId) {
  const byId = new Map(doc.nodes.map(node => [node.id, node]));
  const seen = new Set();
  for (let current = byId.get(nodeId); current && current.parentId !== null && !seen.has(current.id); current = byId.get(current.parentId)) {
    seen.add(current.id);
    if (current.parentId === ancestorId) return true;
  }
  return false;
}

const moveInput = z.object({ parentId: id, beforeId: id.optional(), afterId: id.optional() });

/** 移到 parentId 下面；给了 beforeId / afterId 就排在那个兄弟节点前后，否则排在最后。 */
export function moveNode(doc, nodeId, input) {
  const { parentId, beforeId, afterId } = moveInput.parse(input);
  const node = find(doc.nodes, nodeId, '节点');
  if (node.parentId === null) throw new MindMapError(400, '根节点不能移动');
  const parent = find(doc.nodes, parentId, '父节点');
  if (parent.id === node.id || isDescendant(doc, parent.id, node.id)) {
    throw new MindMapError(400, '不能把节点移到它自己或它的子节点下面');
  }
  const anchorId = beforeId ?? afterId;
  const anchor = anchorId ? find(doc.nodes, anchorId, '相邻节点') : null;
  if (anchor && (anchor.parentId !== parent.id || anchor.id === node.id)) throw new MindMapError(400, '相邻节点必须和目标在同一层');
  let removedRef = false;
  if (node.parentId !== parent.id) {
    const previous = find(doc.nodes, node.parentId, '父节点');
    const count = previous.note.blocks.length;
    previous.note.blocks = previous.note.blocks.filter(block => !(block.kind === 'subnode_ref' && block.linkedNodeId === node.id));
    removedRef = previous.note.blocks.length !== count;
    previous.updatedAt = now();
  }
  doc.nodes.splice(doc.nodes.indexOf(node), 1);
  let index;
  if (anchor) index = doc.nodes.indexOf(anchor) + (beforeId ? 0 : 1);
  else {
    const last = doc.nodes.filter(item => item.parentId === parent.id).at(-1);
    index = doc.nodes.indexOf(last ?? parent) + 1;
  }
  doc.nodes.splice(index, 0, node);
  node.parentId = parent.id;
  node.updatedAt = now();
  return { nodeId: node.id, parentId: parent.id, removedRef };
}

const placeInput = z.object({ afterId: id.optional(), toIndex: z.number().int().nonnegative().optional() });

/** 调整笔记里一节的位置：afterId 为 'overview' 表示紧跟核心框架（第 2 节）。 */
export function placeBlock(doc, nodeId, blockId, input) {
  const { afterId, toIndex } = placeInput.parse(input);
  const node = find(doc.nodes, nodeId, '节点');
  const block = find(node.note.blocks, blockId, '笔记块');
  const blocks = node.note.blocks;
  blocks.splice(blocks.indexOf(block), 1);
  let index = blocks.length;
  if (toIndex !== undefined) index = Math.min(toIndex, blocks.length);
  else if (afterId === 'overview') index = 0;
  else if (afterId) {
    const at = blocks.findIndex(item => item.id === afterId);
    if (at < 0) throw new MindMapError(404, `笔记块不存在：${afterId}`);
    index = at + 1;
  }
  blocks.splice(index, 0, block);
  node.updatedAt = now();
  return block;
}

const pad = value => String(value).padStart(2, '0');
export const localDate = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const RATINGS = { again: ['weak', 1], hard: ['assisted', 3], good: ['mastered', 7] };

/** 复习打分：没想起来明天再来，想起一部分 3 天后，完全想起 7 天后。 */
export function reviewProblem(doc, problemId, rating, today = new Date()) {
  const [mastery, days] = RATINGS[z.enum(['again', 'hard', 'good']).parse(rating)];
  const problem = find(doc.problems, problemId, '复习卡');
  Object.assign(problem, {
    mastery, due: localDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() + days)),
    reviewedAt: now(), updatedAt: now(),
  });
  return problem;
}

/** 小节引用写作 [[节点ID#笔记块ID>小标题]]，节点 ID 省略表示同一篇笔记；只存小节本身，编号显示时再换算。 */
export const REF_PATTERN = /\[\[([^\]\n]+)\]\]/g;

export function parseRef(spec, contextId) {
  const hash = spec.indexOf('#');
  if (hash < 0) return { nodeId: spec.trim(), blockId: null, heading: null };
  const rest = spec.slice(hash + 1);
  const arrow = rest.indexOf('>');
  return {
    nodeId: spec.slice(0, hash).trim() || contextId,
    blockId: (arrow < 0 ? rest : rest.slice(0, arrow)).trim(),
    heading: arrow < 0 ? null : rest.slice(arrow + 1).trim(),
  };
}

export function rewriteRefs(doc, change) {
  for (const node of doc.nodes) {
    const rewrite = text => typeof text !== 'string' ? text : text.replace(REF_PATTERN, (match, spec) => {
      if (!spec.includes('#')) return match;
      const next = change(parseRef(spec, node.id), node.id);
      return next == null ? match : `[[${next}]]`;
    });
    node.note.overview = rewrite(node.note.overview);
    for (const block of node.note.blocks) if (block.kind !== 'subnode_ref') block.content = rewrite(block.content);
  }
}

// ---- 0.3：讨论按“位置”分组（同一句引文、同一节或同一张卡的所有轮次） ----
export const hasTalk = thread => thread.messages.some(item => item.role === 'user');

export function threadGroup(doc, thread) {
  return doc.anchoredThreads.filter(item => thread.quote
    ? item.quote?.id === thread.quote.id
    : !item.quote && item.scope === thread.scope && item.nodeId === thread.nodeId
      && item.blockId === thread.blockId && item.problemId === thread.problemId);
}

/** 删掉这个位置的全部轮次，返回需要清理的 Harness 会话。 */
export function deleteThreadGroup(doc, threadId) {
  const thread = find(doc.anchoredThreads, threadId, '讨论');
  const group = new Set(threadGroup(doc, thread).map(item => item.id));
  const sessionIds = doc.anchoredThreads.filter(item => group.has(item.id) && item.harnessSessionId).map(item => item.harnessSessionId);
  doc.anchoredThreads = doc.anchoredThreads.filter(item => !group.has(item.id));
  return { removed: group.size, sessionIds };
}
