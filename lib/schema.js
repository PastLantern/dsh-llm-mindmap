import { z } from 'zod';

export const id = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
export const mastery = z.enum(['untested', 'weak', 'assisted', 'mastered']);
export const nodeKind = z.enum(['concept', 'notes', 'paper', 'repo', 'hub']);
export const problemType = z.enum(['code', 'math', 'diagnosis', 'tradeoff', 'general']);
export const proposalKind = z.enum(['upsert_node', 'append_note_block', 'promote_block', 'attach_problem', 'append_variant']);
export const threadScope = z.enum(['block', 'node', 'problem']);
const text = z.string();
const title = text.refine(value => value.trim().length > 0, '标题不能为空');
const strings = z.array(text);
const assetRefs = z.array(z.object({ assetId: id, caption: text.optional(), sourceRef: text.optional() })).optional();
const revision = z.number().int().nonnegative();

function unique(items, key, ctx) {
  const seen = new Set();
  for (const [index, item] of items.entries()) {
    const value = key(item);
    if (seen.has(value)) ctx.addIssue({ code: 'custom', path: [index], message: `重复项：${value}` });
    seen.add(value);
  }
}

export const templateSchema = z.object({
  id, name: title, cardName: text.optional(),
  noteTags: z.array(title).superRefine((items, ctx) => unique(items, value => value, ctx)),
  cardDimensions: z.array(z.object({
    key: id, icon: text, title, hint: text.optional(),
    kind: z.enum(['list', 'recall_qa', 'variants', 'custom_text']), builtin: z.boolean().optional(),
  })).superRefine((items, ctx) => unique(items, item => item.key, ctx)),
});

const blockFields = { id, tag: text, addedAt: text };
export const noteBlock = z.looseObject({
  ...blockFields, kind: z.literal('note').optional(), title, content: text, assetRefs,
});
const subnodeRef = z.object({ ...blockFields, kind: z.literal('subnode_ref'), linkedNodeId: id });
export const nodeSchema = z.looseObject({
  id, parentId: id.nullable(), category: text, nodeKind, title, summary: text, keyFormula: text.optional(), mastery,
  note: z.looseObject({
    overview: text, assetRefs,
    blocks: z.array(z.union([noteBlock, subnodeRef])).superRefine((items, ctx) => unique(items, item => item.id, ctx)),
  }),
  updatedAt: text,
});
export const variantSchema = z.looseObject({ id, title, prompt: text, keyDiff: text, answerNotes: text });
export const problemSchema = z.looseObject({
  id, nodeId: id, title, problemType, mastery,
  triggerCues: strings, solutionSteps: strings, canonicalQuestion: text, canonicalAnswer: text,
  variants: z.array(variantSchema).superRefine((items, ctx) => unique(items, item => item.id, ctx)),
  customFields: z.record(id, z.union([text, strings])), assetRefs, updatedAt: text,
  due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), reviewedAt: text.optional(),
});
const quoteLocator = {
  text: z.string().min(1).max(3000),
  start: z.number().int().nonnegative(),
  before: z.string().max(160),
  after: z.string().max(160),
  occurrences: z.number().int().positive().max(20000),
  sourceDigest: z.string().regex(/^[0-9a-z-]{1,64}$/).optional(),
  contextUnique: z.boolean().optional(),
};
export const quoteSelection = z.object(quoteLocator);
const quoteAnchor = quoteSelection.extend({ id });
export const anchorSchema = z.object({
  scope: threadScope, nodeId: id, blockId: id.nullish(), problemId: id.nullish(),
  quote: quoteAnchor.optional(),
});
export const threadSchema = z.looseObject({
  ...anchorSchema.shape, blockId: id.nullable(), problemId: id.nullable(),
  id, anchorTitle: text, title, archived: z.boolean(), harnessSessionId: id.optional(), createdAt: text, updatedAt: text,
  messages: z.array(z.looseObject({
    id, role: z.enum(['user', 'assistant']), text, isIntro: z.boolean().optional(), quizProblemId: id.optional(), createdAt: text,
  })).superRefine((items, ctx) => unique(items, item => item.id, ctx)),
});
export const proposalSchema = z.looseObject({
  id, kind: proposalKind, status: z.enum(['pending', 'accepted', 'rejected']), rationale: text,
  sourceExcerpt: text.optional(), payload: z.record(text, z.unknown()),
  createdAt: text, decidedAt: text.nullish(),
});
export const assetSchema = z.object({
  id, kind: z.enum(['image', 'pdf', 'mindmap']), filename: text, mediaType: text, bytes: revision,
  relativePath: z.string().regex(/^assets\/[a-zA-Z0-9_-]+\.[a-z0-9]+$/),
  sha256: z.string().regex(/^[a-f0-9]{64}$/), pdfDocId: id.optional(), createdAt: text,
});
export const documentSchema = z.looseObject({
  version: z.literal(2), vaultId: id, revision, template: templateSchema,
  dispatchTarget: z.enum(['isolated', 'main']),
  nodes: z.array(nodeSchema).superRefine((items, ctx) => unique(items, item => item.id, ctx)),
  problems: z.array(problemSchema).superRefine((items, ctx) => unique(items, item => item.id, ctx)),
  proposals: z.array(proposalSchema).superRefine((items, ctx) => unique(items, item => item.id, ctx)),
  anchoredThreads: z.array(threadSchema).superRefine((items, ctx) => unique(items, item => item.id, ctx)),
  assets: z.array(assetSchema).superRefine((items, ctx) => unique(items, item => item.id, ctx)),
  updatedAt: text.optional(),
});
export const registrySchema = z.object({
  version: z.literal(2), activeVaultId: id,
  vaults: z.array(z.object({ id, name: title, description: text.optional(), templateId: id, createdAt: text, updatedAt: text }))
    .min(1).superRefine((items, ctx) => unique(items, item => item.id, ctx)),
}).refine(value => value.vaults.some(item => item.id === value.activeVaultId), '当前 Vault 不存在');
export const createVaultSchema = z.object({ name: title, description: text.optional(), templateId: id.optional() });
export const revisionSchema = revision.optional();
