import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  Box,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Edit3,
  ExternalLink,
  Maximize2,
  Minimize2,
  MoreHorizontal,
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
} from '../types';
import { api } from '../lib/api';
import {
  computeNodeMastery,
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
  onSectionDraftChange: (source: { doc: MindMapDoc; nodeId: string } | null) => void;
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
  onSaveOverview: (nodeId: string, overview: string) => Promise<boolean>;
  onAddBlock: (
    nodeId: string,
    input: { title: string; tag: string; content: string; afterId: string; clientBlockId: string }
  ) => Promise<boolean>;
  onUpdateBlock: (
    nodeId: string,
    blockId: string,
    input: { title: string; tag: string; content: string }
  ) => Promise<boolean>;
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
  onOpenProblemInReview: (problemId: string) => void;
  onOpenAiResearch: (nodeId: string) => void;
  onNotify: (msg: string, error?: boolean) => void;
}

export const NoteDrawer: React.FC<NoteDrawerProps> = ({
  doc,
  node,
  onSectionDraftChange,
  justLandedBlockId,
  scrollTarget,
  width,
  isNarrow,
  fullscreen,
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
  onOpenProblemInReview,
  onOpenAiResearch,
  onNotify,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const mdDirCacheRef = useRef<Map<string, { markdownDir: string; vaultName: string }>>(new Map());

  const [propsOpen, setPropsOpen] = useState(false);
  const [obsidianOpen, setObsidianOpen] = useState(false);
  const [mdMeta, setMdMeta] = useState<{ markdownDir: string; vaultName: string } | null>(null);
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);

  const [editingMeta, setEditingMeta] = useState(false);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [addingAfterKey, setAddingAfterKey] = useState<string | null>(null);
  const [promotingBlockId, setPromotingBlockId] = useState<string | null>(null);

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
  const [savingSection, setSavingSection] = useState(false);
  const newBlockId = useRef('');
  const sectionEditorOpen = editingKey !== null || addingAfterKey !== null;
  useEffect(() => {
    if (!sectionEditorOpen) return;
    onSectionDraftChange({ doc, nodeId: node.id });
    return () => onSectionDraftChange(null);
  }, [sectionEditorOpen, doc, node.id, onSectionDraftChange]);

  // Promote form state
  const [promoteTitle, setPromoteTitle] = useState('');
  const [promoteSummary, setPromoteSummary] = useState('');

  useEffect(() => {
    setEditingMeta(false);
    setPromotingBlockId(null);
    setOpenMenuKey(null);
    setMetaTitle(node.title);
    setMetaSummary(node.summary);
    setMetaFormula(node.keyFormula || '');
    setMetaKind(node.nodeKind);
    setMetaMastery(node.mastery);
  }, [node.id, node.title, node.summary, node.keyFormula, node.nodeKind, node.mastery]);

  // Fetch & cache local Obsidian-synced markdown directory for current vault
  useEffect(() => {
    const cached = mdDirCacheRef.current.get(doc.vaultId);
    if (cached) {
      setMdMeta(cached);
      return;
    }
    let alive = true;
    void api
      .get<{ markdownDir?: string; vaultName?: string }>('markdown', { vaultId: doc.vaultId })
      .then((res) => {
        if (!alive) return;
        const entry = {
          markdownDir: res.markdownDir || '',
          vaultName: res.vaultName || '',
        };
        mdDirCacheRef.current.set(doc.vaultId, entry);
        setMdMeta(entry);
      })
      .catch(() => {
        /* ignore offline fallback */
      });
    return () => {
      alive = false;
    };
  }, [doc.vaultId]);

  // Close overflow menu on outside click
  useEffect(() => {
    if (!openMenuKey) return;
    const onDown = () => setOpenMenuKey(null);
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [openMenuKey]);

  const sections = useMemo(() => getNodeSections(doc, node), [doc, node]);
  const nodeProblems = useMemo(
    () => doc.problems.filter((p) => p.nodeId === node.id),
    [doc.problems, node.id]
  );
  const computedMastery = useMemo(() => computeNodeMastery(doc, node), [doc, node]);

  const sep = mdMeta?.markdownDir?.includes('\\') ? '\\' : '/';
  const nodeMdPath = mdMeta?.markdownDir
    ? `${mdMeta.markdownDir}${sep}nodes${sep}${node.id}.md`
    : `nodes/${node.id}.md`;
  const indexMdPath = mdMeta?.markdownDir ? `${mdMeta.markdownDir}${sep}INDEX.md` : '';
  const obsidianNoteUri = mdMeta?.markdownDir
    ? `obsidian://open?path=${encodeURIComponent(nodeMdPath)}`
    : undefined;
  const obsidianIndexUri = indexMdPath
    ? `obsidian://open?path=${encodeURIComponent(indexMdPath)}`
    : undefined;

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

  const handleRefClick = useCallback(
    (resolved: ResolvedRefDisplay) => {
      onNavigateNode(resolved.targetNodeId, resolved.targetBlockId, resolved.heading);
    },
    [onNavigateNode]
  );

  const openEditor = (sec: SectionInfo) => {
    if (savingSection) return;
    setOpenMenuKey(null);
    setAddingAfterKey(null);
    setEditingKey(sec.key);
    setSecTitle(sec.title);
    setSecTag(sec.tag);
    setSecContent(sec.content || '');
    setSecPreview(false);
  };

  const openAdder = (afterKey: string) => {
    if (savingSection) return;
    newBlockId.current = 'nb-' + crypto.randomUUID();
    setOpenMenuKey(null);
    setEditingKey(null);
    setAddingAfterKey(afterKey);
    setSecTitle('');
    setSecTag(doc.template.noteTags[0] || '工程实践');
    setSecContent('');
    setSecPreview(false);
  };

  const saveSection = async () => {
    if (savingSection || !sectionEditorOpen) return;
    if (editingKey !== 'overview' && !secTitle.trim()) {
      onNotify('小节标题不能为空', true);
      return;
    }
    setSavingSection(true);
    try {
      const input = { title: secTitle.trim(), tag: secTag, content: secContent };
      let saved = false;
      if (addingAfterKey) saved = await onAddBlock(node.id, { ...input, afterId: addingAfterKey, clientBlockId: newBlockId.current });
      else if (editingKey === 'overview') saved = await onSaveOverview(node.id, secContent);
      else if (editingKey) saved = await onUpdateBlock(node.id, editingKey, input);
      if (saved) {
        setEditingKey(null);
        setAddingAfterKey(null);
      }
    } finally {
      setSavingSection(false);
    }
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
      top: container.scrollTop + (tRect.top - cRect.top) - 16,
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

  const propSummary = `${NODE_KIND_LABELS[node.nodeKind]} · ${MASTERY_LABELS[computedMastery]} · ${sections.length} 节${
    nodeProblems.length ? ` · ${nodeProblems.length} 张${doc.template.cardName || '复习卡'}` : ''
  }`;

  return (
    <>
      {!fullscreen && (
        <div className="note-resizer" onMouseDown={startResize} title="拖动调整笔记栏宽度" />
      )}
      <aside
        className={`note-drawer ${fullscreen ? 'fullscreen' : ''}`}
        style={{ width: isNarrow || fullscreen ? '100%' : width }}
        aria-label="节点活笔记"
      >
        {/* Minimal Obsidian-like Sticky Top Bar */}
        <div className="ob-topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1 }}>
            {isNarrow && (
              <button type="button" className="btn xs" onClick={onClose}>
                <ArrowLeft size={12} /> 返回
              </button>
            )}
            <div className="breadcrumbs" style={{ overflow: 'hidden', flexWrap: 'nowrap' }}>
              {ancestors.map((a) => (
                <React.Fragment key={a.id}>
                  <button
                    type="button"
                    className="crumb-btn"
                    style={{ whiteSpace: 'nowrap', maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis' }}
                    onClick={() => onNavigateNode(a.id)}
                  >
                    {a.title}
                  </button>
                  <span>/</span>
                </React.Fragment>
              ))}
              <span
                style={{
                  color: 'var(--ink)',
                  fontWeight: 500,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {node.title}
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flex: 'none' }}>
            <button
              type="button"
              className={`ob-top-btn ${obsidianOpen ? 'active' : ''}`}
              onClick={() => setObsidianOpen((v) => !v)}
              title="查看并联动本地 Obsidian Markdown 文件"
            >
              <Box size={13} />
              <span>Obsidian</span>
            </button>
            <button
              type="button"
              className="ob-top-btn ai"
              onClick={() => onOpenAiResearch(node.id)}
              title="围绕本节点让 AI 补充资料与小节"
            >
              <Sparkles size={12} />
              <span>AI</span>
            </button>
            <button
              type="button"
              className={`icon-btn sm ${editingMeta ? 'active' : ''}`}
              onClick={() => setEditingMeta((v) => !v)}
              title="编辑节点信息与公式"
            >
              <Edit3 size={13} />
            </button>
            {!isNarrow && (
              <button
                type="button"
                className="icon-btn sm"
                onClick={onToggleFullscreen}
                title={fullscreen ? '退出全屏阅读' : '全屏阅读笔记'}
              >
                {fullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
              </button>
            )}
            <button type="button" className="icon-btn sm" onClick={onClose} title="关闭笔记栏">
              <X size={14} />
            </button>
          </div>
        </div>

        {/* Obsidian Local Sync & Open Drawer Strip */}
        {obsidianOpen && (
          <div className="ob-obsidian-bar">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12.5 }}>
                <span className="ob-sync-dot" />
                <span>Markdown 单向导出 · 在 Obsidian 中改过的文件会保留</span>
              </div>
              {mdMeta?.vaultName && (
                <span style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>Vault：{mdMeta.vaultName}</span>
              )}
            </div>

            <div className="ob-path-row">
              <code className="ob-path" title={nodeMdPath}>
                {nodeMdPath}
              </code>
              <button
                type="button"
                className="btn xs"
                onClick={() => {
                  void navigator.clipboard?.writeText(nodeMdPath).then(() => {
                    onNotify('已复制节点 Markdown 文件路径');
                  });
                }}
              >
                <Copy size={11} /> 复制路径
              </button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>
                建议在 Obsidian 中以 Vault 打开上层 <code style={{ fontFamily: 'var(--font-mono)' }}>markdown/</code> 目录。
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {obsidianIndexUri && (
                  <a className="btn xs" href={obsidianIndexUri}>
                    打开目录索引
                  </a>
                )}
                {obsidianNoteUri && (
                  <a className="btn pri xs" href={obsidianNoteUri}>
                    在 Obsidian 中打开 <ExternalLink size={11} />
                  </a>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Continuous Markdown Document Body */}
        <div className="note-scroll" ref={scrollRef}>
          <article className="ob-article">
            <h1 className="ob-h1">{node.title}</h1>
            {node.summary && <p className="ob-summary">{node.summary}</p>}

            {/* Collapsible Obsidian Properties Strip */}
            <div className="ob-props">
              <button
                type="button"
                className="ob-props-toggle"
                onClick={() => setPropsOpen((v) => !v)}
              >
                {propsOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                <span>文档属性</span>
                <span className="ob-props-hint">· {propSummary}</span>
              </button>

              {propsOpen && (
                <div className="ob-props-panel">
                  <div className="ob-props-grid">
                    <span className="ob-prop-key">类型</span>
                    <span>{NODE_KIND_LABELS[node.nodeKind]}</span>

                    <span className="ob-prop-key">掌握度</span>
                    <span title={masteryExplanation(doc, node)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <span className={`mm-mastery-dot ${computedMastery}`} />
                      <span>{MASTERY_LABELS[computedMastery]}</span>
                    </span>

                    <span className="ob-prop-key">同步文件</span>
                    <span className="ob-prop-mono">{`nodes/${node.id}.md`}</span>

                    {sections.length >= 2 && (
                      <>
                        <span className="ob-prop-key">小节导航</span>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                          {sections.map((s) => (
                            <button
                              key={s.key}
                              type="button"
                              className="toc-chip"
                              onClick={() => scrollToSection(s.key)}
                            >
                              {s.num}. {s.title}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                    <button
                      type="button"
                      className="btn xs"
                      onClick={() => setEditingMeta(true)}
                    >
                      <Edit3 size={11} /> 编辑标题 / 摘要 / 公式
                    </button>
                  </div>
                </div>
              )}
            </div>

            {node.keyFormula && !editingMeta && (
              <div
                className="ob-formula-banner"
                dangerouslySetInnerHTML={{ __html: formulaHtml }}
              />
            )}

            {/* Inline Meta Editor */}
            {editingMeta && (
              <div className="ob-edit-box" style={{ marginBottom: 20 }}>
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
                  <div style={{ fontSize: 12.5, color: 'var(--ink-2)', marginTop: 4 }}>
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

            {/* Continuous Markdown Document Sections */}
            {sections.map((sec) => {
              const blockIndex =
                sec.kind === 'overview'
                  ? -1
                  : node.note.blocks.findIndex((b) => b.id === sec.key);

              return (
                <React.Fragment key={sec.key}>
                  {sec.kind === 'subnode_ref' && sec.childNode ? (
                    <button
                      type="button"
                      data-sec-key={sec.key}
                      className="ob-subnode-link"
                      onClick={() => onNavigateNode(sec.childNode!.id)}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                        <span className={`mm-mastery-dot ${computeNodeMastery(doc, sec.childNode)}`} />
                        <span style={{ fontWeight: 600, fontSize: 14.5, color: 'var(--ink)' }}>
                          {sec.num}. {sec.childNode.title}
                        </span>
                        {sec.childNode.summary && (
                          <span className="ob-subnode-sum">{sec.childNode.summary}</span>
                        )}
                      </div>
                      <ExternalLink size={14} style={{ color: 'var(--ink-3)', flex: 'none' }} />
                    </button>
                  ) : (
                    <section
                      data-sec-key={sec.key}
                      className={`ob-sec ${justLandedBlockId === sec.key ? 'just-landed' : ''}`}
                    >
                      <div className="ob-sec-head">
                        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0, flex: 1 }}>
                          <h2 className="ob-h2">
                            {sec.num}. {sec.title}
                          </h2>
                          {justLandedBlockId === sec.key && (
                            <span className="landing-inline-pill">
                              <Sparkles size={10} /> 刚入库
                            </span>
                          )}
                        </div>

                        <div
                          className={`ob-sec-actions ${openMenuKey === sec.key ? 'menu-open' : ''}`}
                          onMouseDown={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            className="ob-sec-btn"
                            onClick={() => openEditor(sec)}
                          >
                            编辑
                          </button>
                          <button
                            type="button"
                            className="ob-sec-btn"
                            onClick={() => openAdder(sec.key)}
                          >
                            + 节
                          </button>
                          {sec.kind === 'note' && (
                            <div style={{ position: 'relative' }}>
                              <button
                                type="button"
                                className="ob-sec-btn"
                                title="更多操作"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setOpenMenuKey((prev) => (prev === sec.key ? null : sec.key));
                                }}
                              >
                                <MoreHorizontal size={14} />
                              </button>
                              {openMenuKey === sec.key && (
                                <div className="ob-sec-menu" onClick={(e) => e.stopPropagation()}>
                                  <button
                                    type="button"
                                    disabled={blockIndex <= 0}
                                    onClick={() => {
                                      setOpenMenuKey(null);
                                      void onMoveBlock(node.id, sec.key, blockIndex - 1);
                                    }}
                                  >
                                    <ArrowUp size={12} /> 上移本节
                                  </button>
                                  <button
                                    type="button"
                                    disabled={blockIndex >= node.note.blocks.length - 1}
                                    onClick={() => {
                                      setOpenMenuKey(null);
                                      void onMoveBlock(node.id, sec.key, blockIndex + 1);
                                    }}
                                  >
                                    <ArrowDown size={12} /> 下移本节
                                  </button>
                                  <button
                                    type="button"
                                    style={{ color: 'var(--accent)' }}
                                    onClick={() => {
                                      setOpenMenuKey(null);
                                      setPromotingBlockId(sec.key);
                                      setPromoteTitle(sec.title);
                                      setPromoteSummary('');
                                    }}
                                  >
                                    <Sprout size={12} /> 升格为子节点
                                  </button>
                                  <div className="ob-menu-sep" />
                                  <button
                                    type="button"
                                    className="danger"
                                    onClick={() => {
                                      setOpenMenuKey(null);
                                      void onDeleteBlock(node.id, sec.key);
                                    }}
                                  >
                                    <Trash2 size={12} /> 删除本节
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {editingKey === sec.key ? (
                        <fieldset className="ob-edit-box" disabled={savingSection}>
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
                            <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>
                              支持 Markdown、$$/\[LaTeX\]/$$、代码高亮与 [[#块ID]] · Ctrl+Enter 保存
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
                            <div className="ob-preview-box">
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
                                  void saveSection();
                                }
                              }}
                              autoFocus
                            />
                          )}

                          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                            <button type="button" className="btn sm" onClick={() => setEditingKey(null)}>
                              取消
                            </button>
                            <button type="button" className="btn pri sm" onClick={() => void saveSection()}>
                              保存小节
                            </button>
                          </div>
                        </fieldset>
                      ) : (
                        <div className="ob-sec-body">
                          {sec.content?.trim() ? (
                            <MarkdownContent
                              source={sec.content}
                              doc={doc}
                              contextNodeId={node.id}
                              sectionNum={sec.num}
                              idPrefix={`sec-${sec.key}`}
                              onRefClick={handleRefClick}
                            />
                          ) : (
                            <button
                              type="button"
                              className="ob-empty-sec-btn"
                              onClick={() => openEditor(sec)}
                            >
                              暂无内容，点击编写或使用右上角 AI 扩写…
                            </button>
                          )}
                        </div>
                      )}

                      {/* Promote block inline form */}
                      {promotingBlockId === sec.key && (
                        <div className="ob-edit-box" style={{ marginTop: 12, borderColor: 'var(--accent-line)' }}>
                          <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--accent)' }}>
                            🌱 升格为子节点（原位置保留单源实时引用）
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
                    </section>
                  )}

                  {/* Inline Add Block Form */}
                  {addingAfterKey === sec.key && (
                    <fieldset className="ob-edit-box" disabled={savingSection} style={{ margin: '18px 0', borderColor: 'var(--accent)' }}>
                      <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--accent)' }}>
                        在「{sec.num}. {sec.title}」后面插入新小节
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
                        placeholder="正文支持 Markdown、$$ / \[LaTeX\]、代码高亮、[[节点ID#块ID]]..."
                        onKeyDown={(e) => {
                          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                            e.preventDefault();
                            void saveSection();
                          }
                        }}
                      />
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                        <button type="button" className="btn sm" onClick={() => setAddingAfterKey(null)}>
                          取消
                        </button>
                        <button type="button" className="btn pri sm" onClick={() => void saveSection()}>
                          插入小节
                        </button>
                      </div>
                    </fieldset>
                  )}
                </React.Fragment>
              );
            })}

            {!addingAfterKey && (
              <div style={{ marginTop: 22 }}>
                <button
                  type="button"
                  className="ob-add-end-btn"
                  onClick={() => openAdder(sections[sections.length - 1]?.key || 'overview')}
                >
                  <Plus size={13} /> 在末尾新增一节
                </button>
              </div>
            )}

            {/* Obsidian Backlinks / Outgoing Footer */}
            {(unlinkedChildren.length > 0 || nodeProblems.length > 0) && (
              <footer className="ob-footer">
                {unlinkedChildren.length > 0 && (
                  <div className="ob-footer-group">
                    <div className="ob-footer-label">下级笔记（{unlinkedChildren.length}）</div>
                    <div className="ob-footer-list">
                      {unlinkedChildren.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          className="ob-footer-row"
                          onClick={() => onNavigateNode(c.id)}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                            <span className={`mm-mastery-dot ${computeNodeMastery(doc, c)}`} />
                            <span className="ob-footer-title">{c.title}</span>
                            {c.summary && <span className="ob-footer-sub">{c.summary}</span>}
                          </div>
                          <ExternalLink size={12} style={{ color: 'var(--ink-3)', flex: 'none' }} />
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {nodeProblems.length > 0 && (
                  <div className="ob-footer-group">
                    <div className="ob-footer-label">
                      <BookOpen size={12} /> 配套{doc.template.cardName || '复习卡'}（{nodeProblems.length}）
                    </div>
                    <div className="ob-footer-list">
                      {nodeProblems.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          className="ob-footer-row"
                          onClick={() => onOpenProblemInReview(p.id)}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                            <span className={`mm-mastery-dot ${p.mastery}`} />
                            <span className="ob-footer-title">{p.title}</span>
                          </div>
                          <span className="ob-footer-action">去练这题 →</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </footer>
            )}
          </article>
        </div>
      </aside>
    </>
  );
};
