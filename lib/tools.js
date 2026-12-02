import { find, MindMapError, nodeMastery, quizFeedback, stageProposal } from './changes.js';
import { noteSections } from './markdown.js';

const text = { type: 'string' };
const bool = { type: 'boolean' };
const list = items => ({ type: 'array', items });
const enumeration = (...values) => ({ ...text, enum: values });
const record = additionalProperties => ({ type: 'object', additionalProperties });
const object = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const types = enumeration('code', 'math', 'diagnosis', 'tradeoff', 'general');
const nodeKind = enumeration('concept', 'notes', 'paper', 'repo', 'hub');
const mastery = enumeration('untested', 'weak', 'assisted', 'mastered');
const assetRefs = list(object({ assetId: text, caption: text, sourceRef: text }, ['assetId']));
const variantFields = { variantTitle: text, prompt: text, keyDiff: text, answerNotes: text };
const source = { vaultId: text, rationale: text, sourceExcerpt: text };
const proposalOutput = object({
  proposalId: text, vaultId: text, status: { type: 'string', const: 'pending' }, revision: { type: 'integer' },
}, ['proposalId', 'vaultId', 'status', 'revision']);
const asOutput = schema => ({ schema, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] });
const outbound = record(true);

export function visibleOutline(doc, limit = 120) {
  return doc.nodes.slice(0, limit).map(node => ({
    id: node.id, parentId: node.parentId, title: node.title, summary: node.summary, nodeKind: node.nodeKind, mastery: nodeMastery(doc, node),
  }));
}

function readScope(doc, args) {
  switch (args.scope) {
    case 'outline':
      return { nodes: visibleOutline(doc), nodeCount: doc.nodes.length, pendingCount: doc.proposals.filter(item => item.status === 'pending').length };
    case 'node': {
      const node = find(doc.nodes, args.nodeId, '节点');
      return {
        node: { ...node, mastery: nodeMastery(doc, node) },
        sections: noteSections(doc, node).map(({ key, num, title, child }) => ({ num, blockId: key, title, ...(child ? { childNodeId: child.id } : {}) })),
        children: doc.nodes.filter(item => item.parentId === node.id).map(({ id, title, summary }) => ({ id, title, summary })),
        problems: doc.problems.filter(problem => problem.nodeId === node.id).map(({ id, title, mastery, due }) => ({ id, title, mastery, ...(due ? { due } : {}) })),
      };
    }
    case 'problem': return { problem: find(doc.problems, args.problemId, '母题卡') };
    case 'proposals': return {
      proposals: doc.proposals.filter(proposal => proposal.status === 'pending').slice(-40).map(({ id, kind, rationale, payload }) => ({
        id, kind, rationale: rationale.slice(0, 180), title: payload.title ?? payload.blockTitle ?? payload.variantTitle ?? payload.targetTitle ?? '',
      })),
    };
    case 'template': return { template: doc.template };
    default: throw new MindMapError(400, '未知读取范围');
  }
}

export function registerTools(ctx, { storeForAgent, readSource, authorizeAgent }) {
  const add = (name, description, parameters, schema, execute, presentationMeta) => {
    ctx.effect(() => ctx.tools.register({
      name: 'llm_mindmap_' + name, description, parameters,
      output: { ...asOutput(schema), ...(presentationMeta ? { presentationMeta } : {}) },
      async execute(args, execution) {
        authorizeAgent(execution.agent, 'llm_mindmap_' + name);
        const store = await storeForAgent(execution.agent);
        return execute(store, args, execution);
      },
    }));
  };
  const propose = (suffix, kind, description, fields, required) => {
    add('propose_' + suffix, description, object({ ...fields, ...source }, [...required, 'rationale']), proposalOutput, async (store, args) => {
      const doc = await store.transact(args.vaultId, undefined, draft => stageProposal(draft, kind, args));
      return { proposalId: doc.result.id, vaultId: doc.vaultId, status: 'pending', revision: doc.revision };
    }, (_args, value) => ({ kind: 'llm-mindmap-proposal', vaultId: value.vaultId, proposalId: value.proposalId }));
  };

  add('list_vaults', '列出知识库和当前 Vault。', object({ includeTemplateSummary: bool }), outbound, async (store, args) => {
    const registry = await store.listVaults();
    if (args.includeTemplateSummary) {
      for (const meta of registry.vaults) {
        const { template } = await store.read(meta.id);
        meta.templateSummary = { id: template.id, name: template.name, noteTags: template.noteTags, cardDimensions: template.cardDimensions };
      }
    }
    return registry;
  });
  add('read', '按范围读取导图索引、单个节点（含各节编号和笔记块 ID）、复习卡、待审队列或模板。', object({
    vaultId: text, scope: enumeration('outline', 'node', 'problem', 'proposals', 'template'), nodeId: text, problemId: text,
  }, ['scope']), outbound, async (store, args) => {
    const doc = await store.read(args.vaultId);
    return { vaultId: doc.vaultId, revision: doc.revision, ...readScope(doc, args) };
  });
  propose('node', 'upsert_node', '提议新建或更新知识节点，等待用户审核。', {
    parentId: { oneOf: [text, { type: 'null' }] }, nodeId: text, nodeKind, title: text, summary: text, keyFormula: text, insertParentRef: bool,
  }, ['parentId', 'title', 'summary']);
  propose('note_block', 'append_note_block', '提议给笔记追加一节。优先使用当前模板中的标签。正文里用 ### 小标题分出 N.1、N.2；引用别的小节写 [[节点ID#笔记块ID]]（同一篇可省略节点 ID，引用小标题写 [[#笔记块ID>小标题]]），不要手写编号。afterBlockId 指定插在哪一节后面（overview 表示紧跟核心框架），省略则追加到最后。', {
    nodeId: text, blockTitle: text, tag: text, content: text, assetRefs, afterBlockId: text,
  }, ['nodeId', 'blockTitle', 'tag', 'content']);
  propose('promote_block', 'promote_block', '提议将笔记块升格为子节点，保留原位置的单源引用和批注。', {
    nodeId: text, blockId: text, targetTitle: text, targetSummary: text, nodeKind,
  }, ['nodeId', 'blockId']);
  propose('problem', 'attach_problem', '按当前模板提议新建母题卡。把额外维度写入 customFields。', {
    nodeId: text, problemType: types, title: text, triggerCues: list(text), solutionSteps: list(text),
    canonicalQuestion: text, canonicalAnswer: text,
    customFields: { ...record(true), description: '以自定义维度的 key 为键，值为文本或文本列表。' }, assetRefs,
  }, ['nodeId', 'problemType', 'title', 'triggerCues', 'solutionSteps', 'canonicalQuestion', 'canonicalAnswer']);
  propose('variant', 'append_variant', '提议为现有母题卡追加变式。', {
    problemId: text, ...variantFields,
  }, ['problemId', ...Object.keys(variantFields)]);
  add('quiz_feedback', '记录测验掌握度。附带的变式仍需用户审核。', object({
    vaultId: text, nodeId: text, problemId: text, mastery,
    newVariant: object({ ...variantFields, rationale: text }, Object.keys(variantFields)),
  }, ['mastery']), object({
    revision: { type: 'integer' }, mastery, proposalId: text,
  }, ['revision', 'mastery']), async (store, args) => {
    const doc = await store.transact(args.vaultId, undefined, draft => quizFeedback(draft, args));
    return { revision: doc.revision, mastery: args.mastery, ...(doc.result ? { proposalId: doc.result.id } : {}) };
  });
  add('read_source_section', '读取本地 PDF 缓存的目录或限长单节正文。', object({
    vaultId: text, docId: text, mode: enumeration('toc', 'section'), sectionId: text, maxChars: { type: 'integer' },
  }, ['docId', 'mode']), outbound, (store, args) => readSource(store, args));
}
