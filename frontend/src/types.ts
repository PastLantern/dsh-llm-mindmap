export type Mastery = 'untested' | 'weak' | 'assisted' | 'mastered';
export type NodeKind = 'concept' | 'notes' | 'paper' | 'repo' | 'hub';
export type ProblemType = 'code' | 'math' | 'diagnosis' | 'tradeoff' | 'general';
export type ProposalKind =
  | 'upsert_node'
  | 'append_note_block'
  | 'promote_block'
  | 'attach_problem'
  | 'append_variant';

export interface AssetRef {
  assetId: string;
  caption?: string;
  sourceRef?: string;
}

export interface NoteBlock {
  id: string;
  kind?: 'note';
  tag: string;
  title: string;
  content: string;
  assetRefs?: AssetRef[];
  addedAt: string;
}

export interface SubnodeRefBlock {
  id: string;
  kind: 'subnode_ref';
  tag: string;
  linkedNodeId: string;
  addedAt: string;
}

export type AnyNoteBlock = NoteBlock | SubnodeRefBlock;

export interface MindMapNode {
  id: string;
  parentId: string | null;
  category: string;
  nodeKind: NodeKind;
  title: string;
  summary: string;
  keyFormula?: string;
  mastery: Mastery;
  note: {
    overview: string;
    assetRefs?: AssetRef[];
    blocks: AnyNoteBlock[];
  };
  updatedAt: string;
}

export interface VariantItem {
  id: string;
  title: string;
  prompt: string;
  keyDiff: string;
  answerNotes: string;
}

export interface ProblemCard {
  id: string;
  nodeId: string;
  title: string;
  problemType: ProblemType;
  mastery: Mastery;
  triggerCues: string[];
  solutionSteps: string[];
  canonicalQuestion: string;
  canonicalAnswer: string;
  variants: VariantItem[];
  customFields: Record<string, string | string[]>;
  assetRefs?: AssetRef[];
  updatedAt: string;
  due?: string;
  reviewedAt?: string;
}

export interface QuoteAnchor {
  id: string;
  text: string;
  start: number;
  before: string;
  after: string;
  occurrences: number;
  sourceDigest?: string;
  contextUnique?: boolean;
}

export interface ThreadMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  isIntro?: boolean;
  quizProblemId?: string;
  harness?: boolean;
  delivery?: string;
  createdAt: string;
}

export interface AnchoredThread {
  id: string;
  scope: 'block' | 'node' | 'problem';
  nodeId: string;
  blockId: string | null;
  problemId: string | null;
  quote?: QuoteAnchor;
  anchorTitle: string;
  title: string;
  archived: boolean;
  harnessSessionId?: string;
  originSessionId?: string;
  createdAt: string;
  updatedAt: string;
  messages: ThreadMessage[];
}

export interface ProposalAppliedTarget {
  kind: 'node' | 'block' | 'problem';
  nodeId: string;
  blockId?: string;
  parentNodeId?: string;
  problemId?: string;
  variantId?: string;
  isNew?: boolean;
}

export interface Proposal {
  id: string;
  kind: ProposalKind;
  status: 'pending' | 'accepted' | 'rejected';
  rationale: string;
  sourceExcerpt?: string;
  payload: Record<string, unknown>;
  appliedTarget?: ProposalAppliedTarget;
  createdAt: string;
  decidedAt?: string | null;
}

export interface AssetItem {
  id: string;
  kind: 'image' | 'pdf' | 'mindmap';
  filename: string;
  mediaType: string;
  bytes: number;
  relativePath: string;
  sha256: string;
  pdfDocId?: string;
  createdAt: string;
}

export interface CardDimension {
  key: string;
  icon: string;
  title: string;
  hint?: string;
  kind: 'list' | 'recall_qa' | 'variants' | 'custom_text';
  builtin?: boolean;
}

export interface VaultTemplate {
  id: string;
  name: string;
  cardName?: string;
  noteTags: string[];
  cardDimensions: CardDimension[];
}

export interface MindMapDoc {
  version: 2;
  vaultId: string;
  revision: number;
  template: VaultTemplate;
  dispatchTarget: 'isolated' | 'main';
  nodes: MindMapNode[];
  problems: ProblemCard[];
  proposals: Proposal[];
  anchoredThreads: AnchoredThread[];
  assets: AssetItem[];
  updatedAt?: string;
  undoToken?: string;
  result?: unknown;
}

export interface VaultMeta {
  id: string;
  name: string;
  description?: string;
  templateId: string;
  createdAt: string;
  updatedAt: string;
}

export interface VaultRegistry {
  version: 2;
  activeVaultId: string;
  vaults: VaultMeta[];
}

export interface PdfToc {
  docId: string;
  filename: string;
  title: string;
  author: string;
  abstract: string;
  pages: number;
  sections: Array<{
    id: string;
    title: string;
    level: number;
    startPage: number;
    endPage: number;
  }>;
  images: Array<{ filename: string; page: number }>;
}

export type MainTab = 'map' | 'proposals' | 'review' | 'library';
export type ThemeMode = 'system' | 'light' | 'dark';
export type MasteryFilter = 'all' | Mastery;

export interface PendingDraftPayload {
  sessionId?: string;
  text: string;
  at: number;
}
