import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Edit3,
  ExternalLink,
  Maximize2,
  MessageSquare,
  Minimize2,
  Plus,
  Sparkles,
  Sprout,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Mastery,
  MindMapDoc,
  MindMapNode,
  NodeKind,
  Proposal,
  QuoteAnchor,
} from '../types';
import {
  computeNodeMastery,
  extractHeadings,
  getNodeSections,
  MASTERY_LABELS,
  masteryExplanation,
  NODE_KIND_LABELS,
  PROPOSAL_KIND_LABELS,
  renderInlineFormulaHtml,
  type ResolvedRefDisplay,
  type SectionInfo,
} from '../lib/markdown';
import { MarkdownContent } from './MarkdownContent';

interface NoteDrawerProps {
  doc: MindMapDoc;
  node: MindMapNode;
  justLandedBlockId?: string | null;
  scrollTarget?: {
    nodeId: string;
    blockId?: string | null;
    heading?: string | null;
    seq: number;
  } | null;
  width: number;
  isNarrow: boolean;
  fullscreen: boolean;
  hosted: boolean;
  onWidthChange: (w: number) => void;
  onToggleFullscreen: () => void;
  onClose: () => void;
  onNavigateNode: (nodeId: string, blockId?: string | null, heading?: string | null) => void;
  onSaveMeta: (
    nodeId: string,
    patch: Partial<{
      title: string;
      summary: string;
      keyFormula: string;
      nodeKind: NodeKind;
      mastery: Mastery;
    }>
  ) => Promise<void>;
  onSaveOverview: (nodeId: string, overview: string) => Promise<void>;
  onAddBlock: (
    nodeId: string,
    input: { title: string; tag: string; content: string; afterId?: string }
  ) => Promise<void>;
  onUpdateBlock: (
    nodeId: string,
    blockId: string,
    input: { title: string; tag: string; content: string }
  ) => Promise<void>;
  onMoveBlock: (nodeId: string, blockId: string, toIndex: number) => Promise<void>;
  onDeleteBlock: (nodeId: string, blockId: string) => Promise<void>;
  onPromoteBlock: (
    nodeId: string,
    blockId: string,
    targetTitle: string,
    targetSummary: string
  ) => Promise<void>;
  onAcceptProposal: (proposalId: string) => Promise<void>;
  onRejectProposal: (proposalId: string) => Promise<void>;
  onStartThread: (input: {
    scope: 'block' | 'node' | 'problem';
    nodeId: string;
    blockId: string | null;
    problemId: string | null;
    text: string;
    quoteId?: string;
    selection?: Omit<QuoteAnchor, 'id'>;
  }) => Promise<void>;
  onOpenThread: (threadId: string) => void;
  onOpenProblemInReview: (problemId: string) => void;
  onOpenAiResearch: (nodeId: string) => void;
  onNotify: (msg: string, error?: boolean) => void;
}

interface SelectionState {
  text: string;
  x: number;
  y: number;
  scope: 'block' | 'node';
  blockId: string;
  selection: Omit<QuoteAnchor, 'id'>;
}

export const NoteDrawer: React.FC<NoteDrawerProps> = ({
  doc,
  node,
  justLandedBlockId,
  scrollTarget,
  width,
  isNarrow,
  fullscreen,
  hosted,
  onWidthChange,
  onToggleFullscreen,
  onClose,
  onNavigateNode,
  onSaveMeta,
  onSaveOverview,
  onAddBlock,
  onUpdateBlock,
  onMoveBlock,
  onDeleteBlock,
  onPromoteBlock,
  onAcceptProposal,
  onRejectProposal,
  onStartThread,
  onOpenThread,
  onOpenProblemInReview,
  onOpenAiResearch,
  onNotify,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [tocOpen, setTocOpen] = useState(true);
  const [editingMeta, setEditingMeta] = useState(false);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [addingAfterKey, setAddingAfterKey] = useState<string | null>(null);
  const [promotingBlockId, setPromotingBlockId] = useState<string | null>(null);
  const [startingThread, setStartingThread] = useState(false);
  const [composerState, setComposerState] = useState<{
    scope: 'block' | 'node' | 'problem';
    blockId: string | null;
    problemId: string | null;
    title: string;
    quoteText?: string;
    selection?: Omit<QuoteAnchor, 'id'>;
  } | null>(null);
  const [composerInput, setComposerInput] = useState('');
  const [selPopup, setSelPopup] = useState<SelectionState | null>(null);

  // Meta editor form state
  const [metaTitle, setMetaTitle] = useState(node.title);
  const [metaSummary, setMetaSummary] = useState(node.summary);
  const [metaFormula, setMetaFormula] = useState(node.keyFormula || '');
  const [metaKind, setMetaKind] = useState<NodeKind>(node.nodeKind);
  const [metaMastery, setMetaMastery] = useState<Mastery>(node.mastery);

  // Section editor form state
  const [secTitle, setSecTitle] = useState('');
  const [secTag, setSecTag] = useState(doc.template.noteTags[0] || '笔记');
  const [secContent, setSecContent] = useState('');
  const [secPreview, setSecPreview] = useState(false);

  // Promote form state
  const [promoteTitle, setPromoteTitle] = useState('');
  const [promoteSummary, setPromoteSummary] = useState('');

  useEffect(() => {
    setEditingMeta(false);
    setEditingKey(null);
    setAddingAfterKey(null);
    setPromotingBlockId(null);
    setSelPopup(null);
    setMetaTitle(node.title);
    setMetaSummary(node.summary);
    setMetaFormula(node.keyFormula || '');
    setMetaKind(node.nodeKind);
    setMetaMastery(node.mastery);
  }, [node.id, node.title, node.summary, node.keyFormula, node.nodeKind, node.mastery]);

  const sections = useMemo(() => getNodeSections(doc, node), [doc, node]);
  const nodeProblems = useMemo(
    () => doc.problems.filter((p) => p.nodeId === node.id),
    [doc.problems, node.id]
  );
  const computedMastery = useMemo(() => computeNodeMastery(doc, node), [doc, node]);

  // Ancestors breadcrumb
  const ancestors = useMemo(() => {
    const chain: MindMapNode[] = [];
    let cur: MindMapNode | undefined = node;
    const guard = new Set<string>();
    while (cur && cur.parentId && !guard.has(cur.id)) {
      guard.add(cur.id);
      const p = doc.nodes.find((n) => n.id === cur!.parentId);
      if (p) chain.unshift(p);
      cur = p;
    }
    return chain;
  }, [doc.nodes, node]);

  // Children not explicitly embedded via subnode_ref
  const unlinkedChildren = useMemo(() => {
    const linkedIds = new Set(
      node.note.blocks
        .filter((b) => b.kind === 'subnode_ref')
        .map((b) => (b as { linkedNodeId: string }).linkedNodeId)
    );
    return doc.nodes.filter((n) => n.parentId === node.id && !linkedIds.has(n.id));
  }, [doc.nodes, node]);

  // Pending proposals targeting this node
  const nodePendingProposals = useMemo(() => {
    return doc.proposals.filter((p) => {
      if (p.status !== 'pending') return false;
      const payload = p.payload as Record<string, string | undefined>;
      if (payload.nodeId === node.id) return true;
      if (p.kind === 'append_variant' && payload.problemId) {
        return nodeProblems.some((pr) => pr.id === payload.problemId);
      }
      return false;
    });
  }, [doc.proposals, node.id, nodeProblems]);

  // Threads grouped by section
  const threadsForBlock = useCallback(
    (blockId: string) =>
      doc.anchoredThreads.filter(
        (t) => t.nodeId === node.id && !t.archived && (t.blockId ?? 'overview') === blockId
      ),
    [doc.anchoredThreads, node.id]
  );

  // Resizer drag logic
  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    const onMove = (ev: MouseEvent) => {
      const next = Math.min(820, Math.max(360, startW + (startX - ev.clientX)));
      onWidthChange(next);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // Text selection detection for "追问这句"
  const handleMouseUpOnSection = (e: React.MouseEvent, sec: SectionInfo) => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) {
      setSelPopup(null);
      return;
    }
    const txt = sel.toString().trim();
    if (txt.length < 2 || txt.length > 2800) {
      setSelPopup(null);
      return;
    }
    const raw = sec.content || '';
    const idx = raw.indexOf(txt);
    const start = idx >= 0 ? idx : 0;
    const before = idx >= 0 ? raw.slice(Math.max(0, idx - 80), idx) : '';
    const after = idx >= 0 ? raw.slice(idx + txt.length, idx + txt.length + 80) : '';
    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    setSelPopup({
      text: txt,
      x: Math.min(window.innerWidth - 110, Math.max(110, rect.left + rect.width / 2)),
      y: Math.max(54, rect.top - 8),
      scope: 'block',
      blockId: sec.key,
      selection: {
        text: txt,
        start,
        before,
        after,
        occurrences: 1,
        contextUnique: idx >= 0,
      },
    });
    void e;
  };

  const handleRefClick = useCallback(
    (resolved: ResolvedRefDisplay) => {
      onNavigateNode(resolved.targetNodeId, resolved.targetBlockId, resolved.heading);
    },
    [onNavigateNode]
  );

  const openEditor = (sec: SectionInfo) => {
    setAddingAfterKey(null);
    setEditingKey(sec.key);
    setSecTitle(sec.title);
    setSecTag(sec.tag);
    setSecContent(sec.content || '');
    setSecPreview(false);
  };

  const openAdder = (afterKey: string) => {
    setEditingKey(null);
    setAddingAfterKey(afterKey);
    setSecTitle('');
    setSecTag(doc.template.noteTags[0] || '工程实践');
    setSecContent('');
    setSecPreview(false);
  };

  const saveSectionEdit = async () => {
    if (!editingKey) return;
    if (editingKey === 'overview') {
      await onSaveOverview(node.id, secContent);
    } else {
      if (!secTitle.trim()) {
        onNotify('小节标题不能为空', true);
        return;
      }
      await onUpdateBlock(node.id, editingKey, {
        title: secTitle.trim(),
        tag: secTag,
        content: secContent,
      });
    }
    setEditingKey(null);
  };

  const saveNewBlock = async () => {
    if (!addingAfterKey) return;
    if (!secTitle.trim()) {
      onNotify('请输入小节标题', true);
      return;
    }
    await onAddBlock(node.id, {
      title: secTitle.trim(),
      tag: secTag,
      content: secContent,
      afterId: addingAfterKey,
    });
    setAddingAfterKey(null);
  };

  const scrollToSection = useCallback((key: string, headingText?: string | null) => {
    const container = scrollRef.current;
    if (!container) return;
    const secEl = container.querySelector<HTMLElement>(`[data-sec-key="${key}"]`);
    if (!secEl) return;

    let targetEl: HTMLElement = secEl;
    if (headingText) {
      const heads = Array.from(secEl.querySelectorAll<HTMLElement>('.mh'));
      const found = heads.find((h) => h.textContent?.includes(headingText));
      if (found) targetEl = found;
    }

    const cRect = container.getBoundingClientRect();
    const tRect = targetEl.getBoundingClientRect();
    container.scrollTo({
      top: container.scrollTop + (tRect.top - cRect.top) - 12,
      behavior: 'smooth',
    });

    secEl.classList.add('pulse');
    setTimeout(() => secEl.classList.remove('pulse'), 1400);
  }, []);

  useEffect(() => {
    if (!scrollTarget || scrollTarget.nodeId !== node.id || !scrollTarget.blockId) return;
    const t = setTimeout(() => {
      scrollToSection(scrollTarget.blockId!, scrollTarget.heading);
    }, 60);
    return () => clearTimeout(t);
  }, [scrollTarget, node.id, scrollToSection]);

  const formulaHtml = useMemo(
    () => (node.keyFormula ? renderInlineFormulaHtml(node.keyFormula) : ''),
    [node.keyFormula]
  );

  return (
    <>
      {!fullscreen && <div className="note-resizer" onMouseDown={startResize} title="拖动调整笔记栏宽度" />}
      <aside
        className={`note-drawer ${fullscreen ? 'fullscreen' : ''}`}
        style={{ width: isNarrow || fullscreen ? '100%' : width }}
        aria-label="节点活笔记"
      >
        {/* Header */}
        <div className="note-header">
          <div className="note-header-top">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
              {isNarrow && (
                <button type="button" className="btn sm" onClick={onClose}>
                  <ArrowLeft size={13} /> 返回导图
                </button>
              )}
              <div className="breadcrumbs">
                {ancestors.map((a) => (
                  <React.Fragment key={a.id}>
                    <button
                      type="button"
                      className="crumb-btn"
                      onClick={() => onNavigateNode(a.id)}
                    >
                      {a.title}
                    </button>
                    <span>/</span>
                  </React.Fragment>
                ))}
                <span style={{ color: 'var(--ink-2)', fontWeight: 600 }}>{node.title}</span>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button
                type="button"
                className="btn xs"
                onClick={() => {
                  const existing = doc.anchoredThreads.find(
                    (t) =>
                      !t.archived &&
                      !t.quote &&
                      t.scope === 'node' &&
                      t.nodeId === node.id
                  );
                  if (existing) {
                    onOpenThread(existing.id);
                    return;
                  }
                  setComposerState({
                    scope: 'node',
                    blockId: null,
                    problemId: null,
                    title: `节点深挖 · ${node.title}`,
                  });
                }}
                title="针对本节点开启隔离深挖讨论"
              >
                <MessageSquare size={12} style={{ color: 'var(--amber)' }} />
                <span>隔离深挖</span>
              </button>
              <button
                type="button"
                className="btn xs"
                onClick={() => onOpenAiResearch(node.id)}
                title="围绕本节点让 AI 补充资料与小节"
              >
                <Sparkles size={12} style={{ color: 'var(--accent)' }} />
                <span>AI 扩写</span>
              </button>
              <button
                type="button"
                className="icon-btn sm"
                onClick={() => setEditingMeta((v) => !v)}
                title="编辑节点信息与公式"
              >
                <Edit3 size={14} />
              </button>
              {!isNarrow && (
                <button
                  type="button"
                  className="icon-btn sm"
                  onClick={onToggleFullscreen}
                  title={fullscreen ? '退出全屏阅读' : '全屏阅读笔记'}
                >
                  {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                </button>
              )}
              <button type="button" className="icon-btn sm" onClick={onClose} title="关闭笔记栏">
                <X size={15} />
              </button>
            </div>
          </div>

          <div className="note-title-row">
            <div style={{ minWidth: 0, flex: 1 }}>
              <h2 className="note-title">{node.title}</h2>
              {node.summary && <p className="note-summary-text">{node.summary}</p>}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 'none' }}>
              <span className="mm-kind-pill">{NODE_KIND_LABELS[node.nodeKind]}</span>
              <span
                className="host-pill"
                style={{ height: 24, fontSize: 11.5 }}
                title={masteryExplanation(doc, node)}
              >
                <span className={`mm-mastery-dot ${computedMastery}`} />
                <span>{MASTERY_LABELS[computedMastery]}</span>
              </span>
            </div>
          </div>

          {node.keyFormula && !editingMeta && (
            <div
              className="mm-node-formula"
              style={{ marginTop: 2, fontSize: 12.5, padding: '6px 10px' }}
              dangerouslySetInnerHTML={{ __html: formulaHtml }}
            />
          )}

          {editingMeta && (
            <div
              style={{
                padding: 10,
                borderRadius: 9,
                background: 'var(--surface-2)',
                border: '1px solid var(--line)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 130px', gap: 8 }}>
                <input
                  className="field-in"
                  value={metaTitle}
                  onChange={(e) => setMetaTitle(e.target.value)}
                  placeholder="节点标题"
                />
                <select
                  className="field-in"
                  value={metaKind}
                  onChange={(e) => setMetaKind(e.target.value as NodeKind)}
                >
                  {Object.entries(NODE_KIND_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <input
                className="field-in"
                value={metaSummary}
                onChange={(e) => setMetaSummary(e.target.value)}
                placeholder="精粹摘要（建议 ≤40 字）"
              />
              <input
                className="field-in"
                value={metaFormula}
                onChange={(e) => setMetaFormula(e.target.value)}
                placeholder="核心 LaTeX 公式（可选，不含 $$）"
              />
              {nodeProblems.length === 0 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                  <span style={{ color: 'var(--ink-2)' }}>手动掌握度：</span>
                  {(['untested', 'weak', 'assisted', 'mastered'] as Mastery[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`btn xs ${metaMastery === m ? 'pri' : ''}`}
                      onClick={() => setMetaMastery(m)}
                    >
                      {MASTERY_LABELS[m]}
                    </button>
                  ))}
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                <button type="button" className="btn sm" onClick={() => setEditingMeta(false)}>
                  取消
                </button>
                <button
                  type="button"
                  className="btn pri sm"
                  onClick={async () => {
                    if (!metaTitle.trim()) return;
                    await onSaveMeta(node.id, {
                      title: metaTitle.trim(),
                      summary: metaSummary.trim(),
                      keyFormula: metaFormula.trim() || undefined,
                      nodeKind: metaKind,
                      ...(nodeProblems.length === 0 ? { mastery: metaMastery } : {}),
                    });
                    setEditingMeta(false);
                  }}
                >
                  保存信息
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Scrollable Content */}
        <div className="note-scroll" ref={scrollRef}>
          {/* TOC */}
          <div className="note-toc">
            <div className="note-toc-title" onClick={() => setTocOpen((v) => !v)}>
              <span>
                本节目录（{sections.length} 节 · {nodeProblems.length} 张{doc.template.cardName || '复习卡'}）
              </span>
              {tocOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </div>
            {tocOpen && (
              <div className="note-toc-items">
                {sections.map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    className="toc-chip"
                    onClick={() => scrollToSection(s.key)}
                  >
                    <strong style={{ color: 'var(--accent)', fontFamily: 'var(--font-mono)' }}>
                      §{s.num}
                    </strong>
                    <span>{s.title}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Pending AI Proposals targeting this node */}
          {nodePendingProposals.map((p: Proposal) => {
            const payload = p.payload as Record<string, string | undefined>;
            const title =
              payload.blockTitle || payload.title || payload.targetTitle || payload.variantTitle || '待审提案';
            return (
              <div key={p.id} className="inline-diff-card">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 700, color: 'var(--diff-add)' }}>
                    <Sparkles size={13} />
                    <span>{PROPOSAL_KIND_LABELS[p.kind] || p.kind}：{title}</span>
                  </div>
                  <div style={{ display: 'flex', gap: 5 }}>
                    <button
                      type="button"
                      className="btn xs"
                      onClick={() => onRejectProposal(p.id)}
                    >
                      驳回
                    </button>
                    <button
                      type="button"
                      className="btn pri xs"
                      onClick={() => onAcceptProposal(p.id)}
                    >
                      <Check size={12} /> 采纳入库
                    </button>
                  </div>
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-2)', marginTop: 4 }}>
                  理由：{p.rationale}
                </div>
                {p.sourceExcerpt && (
                  <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 2 }}>
                    出处：{p.sourceExcerpt}
                  </div>
                )}
              </div>
            );
          })}

          {/* Sections: Overview (§1) + Blocks (§2, §3...) */}
          {sections.map((sec) => {
            const blockIndex =
              sec.kind === 'overview'
                ? -1
                : node.note.blocks.findIndex((b) => b.id === sec.key);
            const blockThreads = threadsForBlock(sec.key);
            const subHeadings = sec.content ? extractHeadings(sec.content, sec.num) : [];

            return (
              <React.Fragment key={sec.key}>
                {sec.kind === 'subnode_ref' && sec.childNode ? (
                  <div
                    data-sec-key={sec.key}
                    className="subnode-card"
                    onClick={() => onNavigateNode(sec.childNode!.id)}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                        <span className="sec-num">§{sec.num}</span>
                        <span className={`mm-mastery-dot ${computeNodeMastery(doc, sec.childNode)}`} />
                        <strong style={{ fontSize: 14 }}>{sec.childNode.title}</strong>
                        <span className="tag-chip">单源子节点引用</span>
                      </div>
                      {sec.childNode.summary && (
                        <div style={{ fontSize: 12.5, color: 'var(--ink-2)', marginTop: 4 }}>
                          {sec.childNode.summary}
                        </div>
                      )}
                    </div>
                    <ExternalLink size={15} style={{ color: 'var(--accent)', flex: 'none' }} />
                  </div>
                ) : (
                  <section
                    data-sec-key={sec.key}
                    className={`sec-card ${sec.kind === 'overview' ? 'overview' : ''} ${justLandedBlockId === sec.key ? 'just-landed' : ''}`}
                  >
                    <div className="sec-head">
                      <div className="sec-head-left">
                        <span className="sec-num">§{sec.num}</span>
                        <h3 className="sec-title">{sec.title}</h3>
                        {justLandedBlockId === sec.key && (
                          <span className="landing-inline-pill">
                            <Sparkles size={10} /> 刚入库
                          </span>
                        )}
                        <span className="tag-chip">{sec.tag}</span>
                        {subHeadings.length > 0 && (
                          <span className="sec-subcount">{subHeadings.length} 子节</span>
                        )}
                      </div>

                      <div className="sec-actions">
                        <button
                          type="button"
                          className="icon-btn sm"
                          title="就本节发起或续接隔离讨论"
                          onClick={() => {
                            const existing = doc.anchoredThreads.find(
                              (t) =>
                                !t.archived &&
                                !t.quote &&
                                t.scope === 'block' &&
                                t.nodeId === node.id &&
                                t.blockId === sec.key
                            );
                            if (existing) {
                              onOpenThread(existing.id);
                              return;
                            }
                            setComposerState({
                              scope: 'block',
                              blockId: sec.key,
                              problemId: null,
                              title: `§${sec.num} ${sec.title}`,
                            });
                          }}
                        >
                          <MessageSquare size={13} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn sm"
                          title="在本节后插入新小节"
                          onClick={() => openAdder(sec.key)}
                        >
                          <Plus size={13} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn sm"
                          title="编辑本节"
                          onClick={() => openEditor(sec)}
                        >
                          <Edit3 size={13} />
                        </button>
                        {sec.kind === 'note' && (
                          <>
                            <button
                              type="button"
                              className="icon-btn sm"
                              title="上移"
                              disabled={blockIndex <= 0}
                              onClick={() => onMoveBlock(node.id, sec.key, blockIndex - 1)}
                            >
                              <ArrowUp size={13} />
                            </button>
                            <button
                              type="button"
                              className="icon-btn sm"
                              title="下移"
                              disabled={blockIndex >= node.note.blocks.length - 1}
                              onClick={() => onMoveBlock(node.id, sec.key, blockIndex + 1)}
                            >
                              <ArrowDown size={13} />
                            </button>
                            <button
                              type="button"
                              className="icon-btn sm"
                              title="升格为独立子节点（保留单源引用与迁移批注）"
                              onClick={() => {
                                setPromotingBlockId(sec.key);
                                setPromoteTitle(sec.title);
                                setPromoteSummary('');
                              }}
                            >
                              <Sprout size={13} />
                            </button>
                            <button
                              type="button"
                              className="icon-btn sm"
                              title="删除本节（可撤销）"
                              onClick={() => onDeleteBlock(node.id, sec.key)}
                            >
                              <Trash2 size={13} />
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {editingKey === sec.key ? (
                      <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {sec.kind === 'note' && (
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 130px', gap: 8 }}>
                            <input
                              className="field-in"
                              value={secTitle}
                              onChange={(e) => setSecTitle(e.target.value)}
                              placeholder="小节标题"
                            />
                            <select
                              className="field-in"
                              value={secTag}
                              onChange={(e) => setSecTag(e.target.value)}
                            >
                              {doc.template.noteTags.map((t) => (
                                <option key={t} value={t}>
                                  {t}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}

                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>
                            支持 Markdown、$$LaTeX$$、以及 [[#块ID]] 小节引用 · Ctrl+Enter 保存
                          </span>
                          <button
                            type="button"
                            className="btn xs"
                            onClick={() => setSecPreview((v) => !v)}
                          >
                            {secPreview ? '返回编辑' : '实时预览'}
                          </button>
                        </div>

                        {secPreview ? (
                          <div
                            style={{
                              padding: 12,
                              borderRadius: 8,
                              border: '1px solid var(--line)',
                              background: 'var(--surface-2)',
                              minHeight: 140,
                            }}
                          >
                            <MarkdownContent
                              source={secContent}
                              doc={doc}
                              contextNodeId={node.id}
                              sectionNum={sec.num}
                              onRefClick={handleRefClick}
                            />
                          </div>
                        ) : (
                          <textarea
                            className="field-in"
                            rows={8}
                            value={secContent}
                            onChange={(e) => setSecContent(e.target.value)}
                            onKeyDown={(e) => {
                              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                                e.preventDefault();
                                void saveSectionEdit();
                              }
                            }}
                            autoFocus
                          />
                        )}

                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                          <button type="button" className="btn sm" onClick={() => setEditingKey(null)}>
                            取消
                          </button>
                          <button type="button" className="btn pri sm" onClick={() => void saveSectionEdit()}>
                            保存小节
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div
                        className="sec-body"
                        onMouseUp={(e) => handleMouseUpOnSection(e, sec)}
                      >
                        {sec.content?.trim() ? (
                          <MarkdownContent
                            source={sec.content}
                            doc={doc}
                            contextNodeId={node.id}
                            sectionNum={sec.num}
                            idPrefix={`sec-${sec.key}`}
                            onRefClick={handleRefClick}
                            highlights={blockThreads
                              .filter((t) => Boolean(t.quote?.text))
                              .map((t) => ({ threadId: t.id, text: t.quote!.text }))}
                            onHighlightClick={onOpenThread}
                          />
                        ) : (
                          <div style={{ color: 'var(--ink-3)', fontSize: 13 }}>
                            暂无内容，点击右上角编辑或「AI 扩写」补充。
                          </div>
                        )}
                      </div>
                    )}

                    {/* Promote block inline form */}
                    {promotingBlockId === sec.key && (
                      <div
                        style={{
                          padding: 12,
                          borderTop: '1px solid var(--line)',
                          background: 'var(--accent-soft)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8,
                        }}
                      >
                        <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--accent)' }}>
                          🌱 升格为子节点（原位置保留单源实时引用卡片，批注自动迁移）
                        </div>
                        <input
                          className="field-in"
                          value={promoteTitle}
                          onChange={(e) => setPromoteTitle(e.target.value)}
                          placeholder="新子节点标题"
                        />
                        <input
                          className="field-in"
                          value={promoteSummary}
                          onChange={(e) => setPromoteSummary(e.target.value)}
                          placeholder="一句话精粹（可选）"
                        />
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                          <button
                            type="button"
                            className="btn sm"
                            onClick={() => setPromotingBlockId(null)}
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            className="btn pri sm"
                            onClick={async () => {
                              await onPromoteBlock(
                                node.id,
                                sec.key,
                                promoteTitle.trim() || sec.title,
                                promoteSummary.trim()
                              );
                              setPromotingBlockId(null);
                            }}
                          >
                            确认升格
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Anchored discussion threads */}
                    {blockThreads.length > 0 && (
                      <div className="threads-strip">
                        <span style={{ fontSize: 11.5, color: 'var(--ink-3)', fontWeight: 600 }}>
                          隔离讨论：
                        </span>
                        {blockThreads.map((th) => (
                          <button
                            key={th.id}
                            type="button"
                            className="thread-chip"
                            onClick={() => onOpenThread(th.id)}
                            title={th.quote ? `原句：${th.quote.text}` : th.title}
                          >
                            <MessageSquare size={11} />
                            <span>{th.quote ? `“${th.quote.text.slice(0, 18)}”` : th.title}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </section>
                )}

                {/* Inline Add Block Form */}
                {addingAfterKey === sec.key && (
                  <div
                    className="sec-card"
                    style={{ borderColor: 'var(--accent)', padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}
                  >
                    <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--accent)' }}>
                      在 §{sec.num} 后面插入新小节
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 130px', gap: 8 }}>
                      <input
                        className="field-in"
                        value={secTitle}
                        onChange={(e) => setSecTitle(e.target.value)}
                        placeholder="小节标题..."
                        autoFocus
                      />
                      <select
                        className="field-in"
                        value={secTag}
                        onChange={(e) => setSecTag(e.target.value)}
                      >
                        {doc.template.noteTags.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </div>
                    <textarea
                      className="field-in"
                      rows={5}
                      value={secContent}
                      onChange={(e) => setSecContent(e.target.value)}
                      placeholder="正文支持 Markdown、$$LaTeX$$ 公式、[[节点ID#块ID]] 引用..."
                      onKeyDown={(e) => {
                        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                          e.preventDefault();
                          void saveNewBlock();
                        }
                      }}
                    />
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                      <button type="button" className="btn sm" onClick={() => setAddingAfterKey(null)}>
                        取消
                      </button>
                      <button type="button" className="btn pri sm" onClick={() => void saveNewBlock()}>
                        插入小节
                      </button>
                    </div>
                  </div>
                )}
              </React.Fragment>
            );
          })}

          {/* Linked Problems */}
          {nodeProblems.length > 0 && (
            <div style={{ marginTop: 18 }}>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink-2)', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                <BookOpen size={14} style={{ color: 'var(--accent)' }} />
                <span>配套{doc.template.cardName || '复习卡'}（{nodeProblems.length}）</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {nodeProblems.map((p) => (
                  <div
                    key={p.id}
                    style={{
                      padding: '10px 14px',
                      borderRadius: 10,
                      border: '1px solid var(--line)',
                      background: 'var(--surface-2)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                        <span className={`mm-mastery-dot ${p.mastery}`} />
                        <strong style={{ fontSize: 13.5 }}>{p.title}</strong>
                      </div>
                      {p.triggerCues[0] && (
                        <div style={{ fontSize: 12, color: 'var(--ink-2)', marginTop: 2 }}>
                          题眼：{p.triggerCues[0]}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      className="btn sm"
                      onClick={() => onOpenProblemInReview(p.id)}
                    >
                      去练这题
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Unlinked Children */}
          {unlinkedChildren.length > 0 && (
            <div style={{ marginTop: 18 }}>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink-2)', marginBottom: 8 }}>
                下级笔记（{unlinkedChildren.length}）
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 8 }}>
                {unlinkedChildren.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onNavigateNode(c.id)}
                    style={{
                      padding: '9px 12px',
                      borderRadius: 9,
                      border: '1px solid var(--line)',
                      background: 'var(--surface-2)',
                      textAlign: 'left',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span className={`mm-mastery-dot ${computeNodeMastery(doc, c)}`} />
                      <strong style={{ fontSize: 13 }}>{c.title}</strong>
                    </div>
                    {c.summary && (
                      <div style={{ fontSize: 11.5, color: 'var(--ink-2)', marginTop: 3 }}>
                        {c.summary}
                      </div>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Floating Selection Toolbar */}
        {selPopup && (
          <div className="sel-toolbar" style={{ left: selPopup.x, top: selPopup.y }}>
            <button
              type="button"
              onClick={() => {
                setComposerState({
                  scope: 'block',
                  blockId: selPopup.blockId,
                  problemId: null,
                  title: '划词追问',
                  quoteText: selPopup.text,
                  selection: selPopup.selection,
                });
                setSelPopup(null);
              }}
            >
              <MessageSquare size={12} /> 追问这句
            </button>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(selPopup.text);
                onNotify('已复制选中片段');
                setSelPopup(null);
              }}
            >
              <Copy size={12} /> 复制
            </button>
          </div>
        )}

        {/* Thread Composer Modal */}
        {composerState && (
          <div className="modal-backdrop" onClick={() => setComposerState(null)}>
            <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
              <div className="modal-head">
                <strong>发起隔离追问 · {composerState.title}</strong>
                <button type="button" className="icon-btn sm" onClick={() => setComposerState(null)}>
                  <X size={15} />
                </button>
              </div>
              <div className="modal-body">
                {composerState.quoteText && (
                  <blockquote
                    style={{
                      margin: 0,
                      padding: '8px 12px',
                      borderLeft: '3px solid var(--accent)',
                      background: 'var(--surface-2)',
                      borderRadius: 6,
                      fontSize: 13,
                    }}
                  >
                    “{composerState.quoteText}”
                  </blockquote>
                )}
                {!hosted && (
                  <div
                    style={{
                      padding: '8px 12px',
                      borderRadius: 8,
                      background: 'var(--accent-soft)',
                      color: 'var(--accent)',
                      fontSize: 12.5,
                    }}
                  >
                    独立预览模式：将自动调用本地 Mock 隔离引擎回复，并完整演示上下文边界、多轮续聊、归档重开与「存到导图」。
                  </div>
                )}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                  {[
                    '用通俗类比讲一遍',
                    '这句话背后的假设和边界坑点是什么？',
                    '展开推导一下关键公式',
                  ].map((q) => (
                    <button
                      key={q}
                      type="button"
                      className="toc-chip"
                      onClick={() => setComposerInput(q)}
                    >
                      {q}
                    </button>
                  ))}
                </div>
                <textarea
                  className="field-in"
                  rows={4}
                  value={composerInput}
                  onChange={(e) => setComposerInput(e.target.value)}
                  placeholder="输入想追问的细节、边界条件或反例..."
                  autoFocus
                />
              </div>
              <div className="modal-foot">
                <button type="button" className="btn" onClick={() => setComposerState(null)}>
                  取消
                </button>
                <button
                  type="button"
                  className="btn pri"
                  disabled={startingThread || !composerInput.trim()}
                  onClick={async () => {
                    if (!composerInput.trim()) return;
                    setStartingThread(true);
                    try {
                      await onStartThread({
                        scope: composerState.scope,
                        nodeId: node.id,
                        blockId: composerState.blockId,
                        problemId: composerState.problemId,
                        text: composerInput.trim(),
                        selection: composerState.selection,
                      });
                      setComposerInput('');
                      setComposerState(null);
                    } finally {
                      setStartingThread(false);
                    }
                  }}
                >
                  {startingThread ? '正在建立隔离会话…' : '开启隔离追问'}
                </button>
              </div>
            </div>
          </div>
        )}
      </aside>
    </>
  );
};
