import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  MainTab,
  MindMapDoc,
  PendingDraftPayload,
  Proposal,
  ThemeMode,
  VaultRegistry,
} from './types';
import { api, extractMindMapDoc, PENDING_DRAFT_KEY } from './lib/api';
import { dueDays } from './lib/markdown';
import { describeAppliedLanding, type AppliedLandingTarget } from './lib/proposalLanding';
import { TopBar } from './components/TopBar';
import { MindMapCanvas } from './components/MindMapCanvas';
import { NoteDrawer } from './components/NoteDrawer';
import { CanvasProposalDrawer } from './components/CanvasProposalDrawer';
import { ProposalsView } from './components/ProposalsView';
import { ReviewView } from './components/ReviewView';
import { LibraryView } from './components/LibraryView';
import {
  AiResearchModal,
  DraftModal,
  SearchModal,
  ToastStack,
  type ToastItem,
} from './components/Modals';

function readInitialParam<T extends string>(key: string, allowed: T[], fallback: T): T {
  const val = new URLSearchParams(location.search).get(key) as T | null;
  return val && allowed.includes(val) ? val : fallback;
}

function lsGet<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(`llm-mindmap:${key}`);
    return raw == null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

function lsSet(key: string, value: unknown) {
  try {
    localStorage.setItem(`llm-mindmap:${key}`, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}

export const App: React.FC = () => {
  const params = useMemo(() => new URLSearchParams(location.search), []);
  const isPanelMode = params.has('panel');

  const [doc, setDoc] = useState<MindMapDoc | null>(null);
  const [registry, setRegistry] = useState<VaultRegistry | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(() => api.currentSessionId);

  const [activeTab, setActiveTab] = useState<MainTab>(() =>
    readInitialParam('view', ['map', 'proposals', 'review', 'library'], 'map')
  );
  const [selectedId, setSelectedId] = useState<string | null>(() => params.get('nodeId'));
  const [openedNoteId, setOpenedNoteId] = useState<string | null>(() => params.get('nodeId'));
  const [sectionDraftSource, setSectionDraftSource] = useState<{ doc: MindMapDoc; nodeId: string } | null>(null);
  const [viewportWidth, setViewportWidth] = useState<number>(() => window.innerWidth);
  const isNarrow = isPanelMode || viewportWidth < 760;

  const [noteOpen, setNoteOpen] = useState<boolean>(() => Boolean(params.get('nodeId')));
  const [noteWidth, setNoteWidth] = useState<number>(() => lsGet('noteW', 540));
  const [noteFullscreen, setNoteFullscreen] = useState(false);
  const [theme, setTheme] = useState<ThemeMode>(() => lsGet<ThemeMode>('theme', 'light'));

  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [selectedProposalId, setSelectedProposalId] = useState<string | null>(null);
  const [canvasReviewProposalId, setCanvasReviewProposalId] = useState<string | null>(null);
  const [reviewProblemId, setReviewProblemId] = useState<string | null>(null);
  const [draftNodeId, setDraftNodeId] = useState<string | null>(null);
  const [freshLanding, setFreshLanding] = useState<{
    nodeId?: string;
    blockId?: string;
    problemId?: string;
    badgeText: string;
    seq: number;
  } | null>(null);
  const [focusCanvasTarget, setFocusCanvasTarget] = useState<{
    nodeId: string;
    seq: number;
  } | null>(null);
  const [scrollTarget, setScrollTarget] = useState<{
    nodeId: string;
    blockId?: string | null;
    heading?: string | null;
    seq: number;
  } | null>(null);

  const [searchOpen, setSearchOpen] = useState(false);
  const [aiModalTargetId, setAiModalTargetId] = useState<string | null | undefined>(undefined);
  const [pendingDraft, setPendingDraft] = useState<PendingDraftPayload | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [hiddenNodeIds, setHiddenNodeIds] = useState<Set<string>>(() => new Set());
  const loadedVisVaultRef = React.useRef<string | null>(null);

  useEffect(() => {
    const vid = doc?.vaultId;
    if (!vid || loadedVisVaultRef.current === vid) return;
    loadedVisVaultRef.current = vid;
    setCollapsedIds(new Set(lsGet<string[]>(`collapsed:${vid}`, [])));
    setHiddenNodeIds(new Set(lsGet<string[]>(`hidden:${vid}`, [])));
  }, [doc?.vaultId]);

  const updateCollapsed = useCallback(
    (updater: (prev: Set<string>) => Set<string>) => {
      setCollapsedIds((prev) => {
        const next = updater(prev);
        if (doc?.vaultId) lsSet(`collapsed:${doc.vaultId}`, Array.from(next));
        return next;
      });
    },
    [doc?.vaultId]
  );

  const updateHidden = useCallback(
    (updater: (prev: Set<string>) => Set<string>) => {
      setHiddenNodeIds((prev) => {
        const next = updater(prev);
        if (doc?.vaultId) lsSet(`hidden:${doc.vaultId}`, Array.from(next));
        return next;
      });
    },
    [doc?.vaultId]
  );

  const toggleCollapseNode = useCallback(
    (nodeId: string) => {
      updateCollapsed((prev) => {
        const next = new Set(prev);
        if (next.has(nodeId)) next.delete(nodeId);
        else next.add(nodeId);
        return next;
      });
    },
    [updateCollapsed]
  );

  const collapseAllBranches = useCallback(() => {
    if (!doc) return;
    const parentIds = new Set<string>();
    for (const n of doc.nodes) {
      if (n.parentId) parentIds.add(n.parentId);
    }
    const collapsibleIds = doc.nodes.filter((n) => parentIds.has(n.id)).map((n) => n.id);
    const subCollapsibleIds = doc.nodes
      .filter((n) => n.parentId !== null && parentIds.has(n.id))
      .map((n) => n.id);
    updateCollapsed((prev) => {
      if (subCollapsibleIds.length > 0 && subCollapsibleIds.some((id) => !prev.has(id))) {
        return new Set([...prev, ...subCollapsibleIds]);
      }
      return new Set(collapsibleIds);
    });
  }, [doc, updateCollapsed]);

  const expandAllNodes = useCallback(() => {
    updateCollapsed(() => new Set());
  }, [updateCollapsed]);

  const focusOnlySibling = useCallback(
    (nodeId: string) => {
      if (!doc) return;
      const target = doc.nodes.find((n) => n.id === nodeId);
      if (!target || !target.parentId) return;
      const siblings = doc.nodes.filter((n) => n.parentId === target.parentId);
      updateHidden((prev) => {
        const next = new Set(prev);
        for (const s of siblings) {
          if (s.id === nodeId) next.delete(s.id);
          else next.add(s.id);
        }
        return next;
      });
    },
    [doc, updateHidden]
  );

  const setNodeHidden = useCallback(
    (nodeId: string, hidden: boolean) => {
      updateHidden((prev) => {
        const next = new Set(prev);
        if (hidden) next.add(nodeId);
        else next.delete(nodeId);
        return next;
      });
    },
    [updateHidden]
  );

  const setChildrenVisibility = useCallback(
    (parentId: string, mode: 'all' | 'none') => {
      if (!doc) return;
      const kids = doc.nodes.filter((n) => n.parentId === parentId);
      updateHidden((prev) => {
        const next = new Set(prev);
        for (const k of kids) {
          if (mode === 'all') next.delete(k.id);
          else next.add(k.id);
        }
        return next;
      });
    },
    [doc, updateHidden]
  );

  const clearAllHidden = useCallback(() => {
    updateHidden(() => new Set());
  }, [updateHidden]);

  const revealNodePath = useCallback(
    (targetNodeId: string, docRef?: MindMapDoc) => {
      const source = docRef ?? doc;
      if (!source) return;
      const ancestorIds: string[] = [];
      let cur = source.nodes.find((n) => n.id === targetNodeId);
      const guard = new Set<string>();
      while (cur && cur.parentId && !guard.has(cur.id)) {
        guard.add(cur.id);
        ancestorIds.push(cur.parentId);
        cur = source.nodes.find((n) => n.id === cur!.parentId);
      }
      if (ancestorIds.length) {
        updateCollapsed((prev) => {
          let changed = false;
          const next = new Set(prev);
          for (const aid of ancestorIds) {
            if (next.delete(aid)) changed = true;
          }
          return changed ? next : prev;
        });
      }
      updateHidden((prev) => {
        let changed = false;
        const next = new Set(prev);
        if (next.delete(targetNodeId)) changed = true;
        for (const aid of ancestorIds) {
          if (next.delete(aid)) changed = true;
        }
        return changed ? next : prev;
      });
    },
    [doc, updateCollapsed, updateHidden]
  );

  const notify = useCallback(
    (
      message: string,
      error = false,
      undoToken?: string,
      action?: ToastItem['action']
    ) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, message, error, undoToken, action }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, undoToken || action ? 7500 : 3800);
    },
    []
  );

  const triggerFreshLanding = useCallback(
    (target: AppliedLandingTarget, badgeText = '刚入库', docRef?: MindMapDoc) => {
      const seq = Date.now();
      setFreshLanding({
        nodeId: target.nodeId,
        blockId: target.blockId,
        problemId: target.problemId,
        badgeText,
        seq,
      });
      if (target.nodeId) {
        revealNodePath(target.nodeId, docRef);
        setFocusCanvasTarget({ nodeId: target.nodeId, seq });
      }
      setTimeout(() => {
        setFreshLanding((prev) => (prev?.seq === seq ? null : prev));
      }, 4500);
    },
    [revealNodePath]
  );

  const jumpToLanding = useCallback(
    (target: AppliedLandingTarget, badgeText = '刚入库') => {
      setCanvasReviewProposalId(null);
      triggerFreshLanding(target, badgeText);
      if (target.tab === 'review') {
        if (target.problemId) setReviewProblemId(target.problemId);
        setActiveTab('review');
        return;
      }
      setActiveTab('map');
      if (target.nodeId) {
        setSelectedId(target.nodeId);
        if (target.blockId) {
          setOpenedNoteId(target.nodeId);
          setNoteOpen(true);
          setScrollTarget({
            nodeId: target.nodeId,
            blockId: target.blockId,
            seq: Date.now(),
          });
        } else {
          setNoteOpen(false);
        }
      }
    },
    [triggerFreshLanding]
  );

  // Apply theme
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && mq?.matches);
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    };
    apply();
    lsSet('theme', theme);
    mq?.addEventListener?.('change', apply);
    return () => mq?.removeEventListener?.('change', apply);
  }, [theme]);

  // Track viewport resize
  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const resetVaultTransientState = useCallback(() => {
    setEditingNodeId(null);
    setNoteOpen(false);
    setNoteFullscreen(false);
    setCanvasReviewProposalId(null);
    setDraftNodeId(null);
    setReviewProblemId(null);
  }, []);

  const adoptDoc = useCallback((raw: unknown) => {
    const nextDoc = extractMindMapDoc(raw);
    if (!nextDoc) return;
    setDoc(nextDoc);
    setSelectedId((prev) => {
      if (prev && nextDoc.nodes.some((n) => n.id === prev)) return prev;
      const paramNode = new URLSearchParams(location.search).get('nodeId');
      if (paramNode && nextDoc.nodes.some((n) => n.id === paramNode)) return paramNode;
      const rope = nextDoc.nodes.find((n) => n.id === 'node-rope');
      return rope?.id ?? nextDoc.nodes[0]?.id ?? null;
    });
    setOpenedNoteId((prev) => {
      if (prev && nextDoc.nodes.some((n) => n.id === prev)) return prev;
      const paramNode = new URLSearchParams(location.search).get('nodeId');
      if (paramNode && nextDoc.nodes.some((n) => n.id === paramNode)) return paramNode;
      return null;
    });
  }, []);

  const loadAll = useCallback(
    async (vaultId?: string) => {
      try {
        const [reg, loaded] = await Promise.all([api.listVaults(), api.load(vaultId)]);
        setRegistry(reg);
        adoptDoc(loaded);
        setLoadError(null);
      } catch (err) {
        setLoadError((err as Error).message || '无法连接导图服务');
      }
    },
    [adoptDoc]
  );

  useEffect(() => {
    void loadAll(params.get('vaultId') ?? undefined);
    const draft = api.consumePendingDraft();
    if (draft) setPendingDraft(draft);
  }, [loadAll, params]);

  // DSH host messaging + BroadcastChannel sync + background revision polling
  useEffect(() => {
    const onWindowMessage = (e: MessageEvent) => {
      if (e.origin !== location.origin || e.source !== window.parent) return;
      const d = e.data as { type?: string; sessionId?: string | null } | null;
      if (d?.type === 'llm-mindmap/session') {
        const prev = api.currentSessionId;
        api.setSessionId(d.sessionId ?? null);
        setSessionId(api.currentSessionId);
        if (api.currentSessionId !== prev) {
          setEditingNodeId(null);
          setCanvasReviewProposalId(null);
          void loadAll();
        }
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === PENDING_DRAFT_KEY && e.newValue) {
        const draft = api.consumePendingDraft();
        if (draft) setPendingDraft(draft);
      }
    };
    window.addEventListener('message', onWindowMessage);
    window.addEventListener('storage', onStorage);

    if (api.channel) {
      api.channel.onmessage = (ev) => {
        const data = ev.data as { type?: string; vaultId?: string } | null;
        if (data?.type === 'llm-mindmap/draft') {
          const draft = api.consumePendingDraft();
          if (draft) setPendingDraft(draft);
          return;
        }
        if (doc && data?.vaultId === doc.vaultId) {
          void api.refresh(doc.vaultId).then((latest) => {
            if (latest.revision > doc.revision) adoptDoc(latest);
          });
        }
      };
    }

    const pollTimer = setInterval(() => {
      if (document.visibilityState !== 'visible' || !doc) return;
      void api
        .get<{ vaultId: string; revision: number }>('revision', { vaultId: doc.vaultId })
        .then((info) => {
          if (info.revision > doc.revision) {
            return api.refresh(doc.vaultId).then((latest) => adoptDoc(latest));
          }
          return undefined;
        })
        .catch(() => {});
    }, 4000);

    return () => {
      window.removeEventListener('message', onWindowMessage);
      window.removeEventListener('storage', onStorage);
      clearInterval(pollTimer);
    };
  }, [doc, adoptDoc, loadAll]);

  // Report sidebar focused node to DSH host after 1.5s dwell
  useEffect(() => {
    if (!sessionId || !doc || !noteOpen || !openedNoteId || activeTab !== 'map') return;
    const t = setTimeout(() => {
      void api
        .write('POST', 'session/focus', { nodeId: openedNoteId }, { checkRevision: false })
        .catch(() => {});
    }, 1500);
    return () => clearTimeout(t);
  }, [sessionId, doc, noteOpen, openedNoteId, activeTab]);

  // Global keyboard shortcuts (Ctrl+K, Escape)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
      } else if (e.key === 'Escape') {
        if (searchOpen) setSearchOpen(false);
        else if (aiModalTargetId !== undefined) setAiModalTargetId(undefined);
        else if (noteFullscreen) setNoteFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [searchOpen, aiModalTargetId, noteFullscreen]);

  const runWrite = useCallback(
    async (
      fn: () => Promise<MindMapDoc>,
      successMsg?: string,
      opts: { showUndo?: boolean } = {}
    ): Promise<MindMapDoc | null> => {
      try {
        const next = await fn();
        adoptDoc(next);
        if (successMsg) {
          notify(successMsg, false, opts.showUndo ? next.undoToken : undefined);
        }
        return next;
      } catch (err) {
        const e = err as Error & { status?: number };
        if (e.status === 409 && doc) {
          try {
            adoptDoc(await api.refresh(doc.vaultId));
            notify('其他会话已修改导图，本次保存未成功，请检查后重试', true);
          } catch {
            notify('版本冲突，暂时无法刷新导图，请恢复连接后重试', true);
          }
        } else {
          notify(e.message || '操作失败', true);
        }
        return null;
      }
    },
    [adoptDoc, doc, notify]
  );

  // Actions
  const handleSelectNode = useCallback((nodeId: string, openDrawer = false) => {
    setSelectedId(nodeId);
    if (openDrawer) {
      setOpenedNoteId(nodeId);
      setNoteOpen(true);
    }
  }, []);

  const handleAddNode = useCallback(
    async (parentId: string, afterId?: string) => {
      updateCollapsed((prev) => {
        if (!prev.has(parentId)) return prev;
        const next = new Set(prev);
        next.delete(parentId);
        return next;
      });
      const updated = await runWrite(() =>
        api.write<MindMapDoc>('POST', 'nodes', {
          parentId,
          title: '新知识点',
          summary: '',
          ...(afterId ? { afterId } : {}),
        })
      );
      const created = updated?.result as { id?: string } | undefined;
      if (created?.id) {
        setSelectedId(created.id);
        setEditingNodeId(created.id);
        setFocusCanvasTarget({ nodeId: created.id, seq: Date.now() });
      }
    },
    [runWrite, updateCollapsed]
  );

  const handleDeleteNode = useCallback(
    async (nodeId: string) => {
      const target = doc?.nodes.find((n) => n.id === nodeId);
      if (!target || target.parentId === null) return;
      await runWrite(
        () => api.write<MindMapDoc>('DELETE', `nodes/${encodeURIComponent(nodeId)}`),
        `已删除节点「${target.title}」`,
        { showUndo: true }
      );
    },
    [doc, runWrite]
  );

  const handleStartRenameNode = useCallback((nodeId: string) => {
    setSelectedId(nodeId);
    setEditingNodeId(nodeId);
  }, []);

  const handleCommitRenameNode = useCallback(
    async (nodeId: string, nextTitle: string) => {
      setEditingNodeId(null);
      const target = doc?.nodes.find((n) => n.id === nodeId);
      const trimmed = nextTitle.trim();
      if (!target || !trimmed || trimmed === target.title) return;
      await runWrite(
        () => api.write<MindMapDoc>('PATCH', `nodes/${encodeURIComponent(nodeId)}`, { title: trimmed }),
        '已重命名节点'
      );
    },
    [doc, runWrite]
  );

  const handleCancelRenameNode = useCallback(() => {
    setEditingNodeId(null);
  }, []);

  const handleAcceptProposal = useCallback(
    async (
      proposalId: string,
      edits: Record<string, unknown> = {},
      options: { fromCanvas?: boolean } = {}
    ) => {
      const next = await runWrite(() =>
        api.write<MindMapDoc>('POST', `proposals/${encodeURIComponent(proposalId)}/accept`, {
          edits,
        })
      );
      if (!next) return;
      const accepted =
        (next.result as Proposal | undefined) ??
        next.proposals.find((p) => p.id === proposalId);
      if (!accepted) {
        notify('已采纳提案并同步写入 Markdown');
        return;
      }
      const landing = describeAppliedLanding(next, accepted);
      if (options.fromCanvas) {
        setCanvasReviewProposalId(null);
        triggerFreshLanding(landing.target, landing.badgeText, next);
        if (landing.target.nodeId) setSelectedId(landing.target.nodeId);
      }
      notify(landing.toastMessage, false, undefined, {
        label: landing.actionLabel,
        onClick: () => jumpToLanding(landing.target, landing.badgeText),
      });
    },
    [jumpToLanding, notify, runWrite, triggerFreshLanding]
  );

  const handleRejectProposal = useCallback(
    async (proposalId: string, options: { fromCanvas?: boolean } = {}) => {
      const next = await runWrite(
        () => api.write<MindMapDoc>('POST', `proposals/${encodeURIComponent(proposalId)}/reject`, {}),
        '已驳回该提案'
      );
      if (next && options.fromCanvas) {
        setCanvasReviewProposalId(null);
      }
    },
    [runWrite]
  );

  const handleAcceptAllProposals = useCallback(async () => {
    if (!doc) return;
    const pending = doc.proposals.filter((p) => p.status === 'pending');
    for (const p of pending) {
      const res = await runWrite(() =>
        api.write<MindMapDoc>('POST', `proposals/${encodeURIComponent(p.id)}/accept`, { edits: {} })
      );
      if (!res) break;
    }
    notify(`已全部采纳 ${pending.length} 条提案`);
  }, [doc, notify, runWrite]);

  const handleInjectDemoProposals = useCallback(async () => {
    if (!doc) return;
    const archParent = doc.nodes.find((n) => n.id === 'cat-arch')?.id ?? doc.nodes[0]?.id;
    const ropeNode = doc.nodes.find((n) => n.id === 'node-rope')?.id ?? doc.nodes[0]?.id;
    if (!archParent || !ropeNode) return;

    const samples: Array<{ kind: string; payload: Record<string, unknown> }> = [
      {
        kind: 'upsert_node',
        payload: {
          parentId: archParent,
          title: 'MLA 多头潜注意力',
          nodeKind: 'concept',
          summary: '低秩联合压缩 KV 并对位置编码做解耦旋转',
          keyFormula: '\\mathbf{c}_t^{KV} = W^{DKV}\\mathbf{h}_t',
          insertParentRef: true,
          rationale: 'DeepSeek-V2/V3 核心架构创新：通过潜向量大幅降低推理期 KV Cache 显存占用，建议独立成节。',
          sourceExcerpt: 'DeepSeek-V2 Technical Report §2.1 · arXiv:2405.04434',
        },
      },
      {
        kind: 'append_note_block',
        payload: {
          nodeId: ropeNode,
          blockTitle: 'AI 调研补遗：长文本下高频分量失真边界',
          tag: '论文进展',
          content:
            '### 为什么 YaRN 需要修正 Softmax 温度\n在长窗外推时，低频分量被插值拉长后会导致注意力分布熵升高。YaRN 引入温度缩放 $\\sqrt{1/t} \\approx 0.1\\ln s + 1$，把锐度拉回预训练分布区间。\n\n详见 [[#nb-rope-extrapolation]] 对比表。',
          rationale: '结合近期长窗外推文献，补充 YaRN 温度缩放的物理直觉并关联前文实验对比。',
          sourceExcerpt: 'YaRN: Efficient Context Window Extension of LLMs · §3.2',
        },
      },
      {
        kind: 'attach_problem',
        payload: {
          nodeId: ropeNode,
          problemType: 'tradeoff',
          title: '为什么 MLA 不能直接对完整 KV 做 RoPE 旋转？',
          triggerCues: ['压缩矩阵吸收 (Matrix Absorption)', '相对位置旋转矩阵夹在 Q/K 之间'],
          solutionSteps: [
            '1. 推理时希望把 W_UK 合并进 W_Q 以免恢复完整 Key；',
            '2. 若中间夹了依赖位置 m, n 的旋转矩阵 R_{m-n}，矩阵乘法结合律被破坏；',
            '3. 因此解耦出独立的 Decoupled RoPE 分支单独携带位置信号。',
          ],
          canonicalQuestion: 'DeepSeek MLA 为什么要把 RoPE 从压缩的潜向量中拆出来单独做 Decoupled RoPE？',
          canonicalAnswer:
            '如果对压缩前的完整 K 做 RoPE，那么吸收权重时就会被位置相关的旋转矩阵 $R_{m-n}$ 卡在 $W_Q$ 和 $W_{UK}$ 中间，导致无法预先做矩阵吸收而失去加速与省显存意义。',
          rationale: '巩固压缩注意力与位置编码耦合冲突的核心考点。',
          sourceExcerpt: 'DeepSeek-V2 §2.1.2 Decoupled Rotary Position Embedding',
        },
      },
    ];

    for (const s of samples) {
      const ok = await runWrite(() =>
        api.write<MindMapDoc>('POST', 'proposals', { kind: s.kind, payload: s.payload })
      );
      if (!ok) return;
    }
    notify('已注入 3 条示例 AI 调研提案，画布已高亮显示 Diff！');
  }, [doc, notify, runWrite]);

  // A refresh can remove the edited section or its node. Keep the form available
  // for retrying or copying its contents until the user finishes editing.
  const draftSource = sectionDraftSource?.doc.vaultId === doc?.vaultId &&
    (!openedNoteId || openedNoteId === sectionDraftSource?.nodeId) ? sectionDraftSource : null;
  const noteDoc = draftSource?.doc ?? doc;
  const activeNode = noteDoc?.nodes.find((n) => n.id === (draftSource?.nodeId ?? openedNoteId));

  const pendingCount = useMemo(
    () => (doc ? doc.proposals.filter((p) => p.status === 'pending').length : 0),
    [doc]
  );

  const dueCount = useMemo(
    () => (doc ? doc.problems.filter((p) => dueDays(p) <= 0).length : 0),
    [doc]
  );

  if (loadError) {
    return (
      <div style={{ height: '100%', display: 'grid', placeItems: 'center', padding: 24 }}>
        <div style={{ textAlign: 'center', maxWidth: 420 }}>
          <h2>无法连接伴学导图服务</h2>
          <p style={{ color: 'var(--ink-2)' }}>{loadError}</p>
          <button type="button" className="btn pri" onClick={() => void loadAll()}>
            重试加载
          </button>
        </div>
      </div>
    );
  }

  if (!doc) {
    return (
      <div style={{ height: '100%', display: 'grid', placeItems: 'center', color: 'var(--ink-2)' }}>
        正在加载知识库与导图...
      </div>
    );
  }

  return (
    <div className={`app-shell ${isNarrow ? 'is-narrow' : ''}`}>
      <TopBar
        doc={doc}
        registry={registry}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        pendingCount={pendingCount}
        dueCount={dueCount}
        hosted={Boolean(sessionId)}
        theme={theme}
        onThemeChange={setTheme}
        onOpenSearch={() => setSearchOpen(true)}
        onOpenAiResearch={() => setAiModalTargetId(selectedId)}
        onSwitchVault={(vid) =>
          void api
            .write<VaultRegistry>('POST', `vaults/${encodeURIComponent(vid)}/activate`, {}, { checkRevision: false })
            .then((reg) => {
              setRegistry({ version: reg.version, activeVaultId: reg.activeVaultId, vaults: reg.vaults });
              resetVaultTransientState();
              return loadAll(vid);
            })
            .catch((e) => notify((e as Error).message, true))
        }
        onCreateVault={(name, templateId) =>
          void api
            .write<VaultRegistry & { state?: MindMapDoc }>('POST', 'vaults', { name, templateId })
            .then(async (res) => {
              const createdDoc = extractMindMapDoc(res);
              resetVaultTransientState();
              setActiveTab('map');
              setRegistry({ version: res.version, activeVaultId: res.activeVaultId, vaults: res.vaults });
              if (createdDoc) adoptDoc(createdDoc);
              else await loadAll(res.activeVaultId);
            })
            .then(() => notify(`已新建知识库「${name}」`))
            .catch((e) => notify((e as Error).message, true))
        }
        onCreateExampleVault={(example) =>
          void api
            .write<VaultRegistry & { state?: MindMapDoc }>('POST', 'vaults/example', { example })
            .then(async (res) => {
              const createdDoc = extractMindMapDoc(res);
              resetVaultTransientState();
              setActiveTab('map');
              setRegistry({ version: res.version, activeVaultId: res.activeVaultId, vaults: res.vaults });
              if (createdDoc) adoptDoc(createdDoc);
              else await loadAll(res.activeVaultId);
            })
            .then(() => notify('已创建示例知识库'))
            .catch((e) => notify((e as Error).message, true))
        }
        onDeleteVault={(vid) =>
          void api
            .write<VaultRegistry>('DELETE', `vaults/${encodeURIComponent(vid)}`, {}, { checkRevision: false })
            .then(async (res) => {
              setRegistry({ version: res.version, activeVaultId: res.activeVaultId, vaults: res.vaults });
              if (vid === doc?.vaultId) {
                resetVaultTransientState();
                await loadAll(res.activeVaultId);
              }
            })
            .then(() => notify('已删除知识库'))
            .catch((e) => notify((e as Error).message, true))
        }
      />

      <main className="workspace-body">
        {activeTab === 'map' && (
          <>
            <MindMapCanvas
              doc={doc}
              selectedId={selectedId}
              noteOpen={noteOpen}
              hosted={Boolean(sessionId)}
              collapsed={collapsedIds}
              hiddenNodes={hiddenNodeIds}
              focusCanvasTarget={focusCanvasTarget}
              freshLandingNodeId={freshLanding?.nodeId}
              freshLandingBadge={freshLanding?.badgeText}
              onToggleCollapse={toggleCollapseNode}
              onCollapseAll={collapseAllBranches}
              onExpandAll={expandAllNodes}
              onFocusOnlySibling={focusOnlySibling}
              onSetNodeHidden={setNodeHidden}
              onSetChildrenVisibility={setChildrenVisibility}
              onClearAllHidden={clearAllHidden}
              editingNodeId={editingNodeId}
              onSelectNode={(nid, openDrawer) => {
                if (openDrawer) setCanvasReviewProposalId(null);
                handleSelectNode(nid, openDrawer);
              }}
              onAddNode={(pid, afterId) => void handleAddNode(pid, afterId)}
              onDeleteNode={(nid) => void handleDeleteNode(nid)}
              onStartRenameNode={handleStartRenameNode}
              onCommitRenameNode={(nid, title) => void handleCommitRenameNode(nid, title)}
              onCancelRenameNode={handleCancelRenameNode}
              onOpenAiResearch={(nid) => setAiModalTargetId(nid ?? selectedId)}
              onReviewProposal={(pid) => {
                setNoteOpen(false);
                setCanvasReviewProposalId(pid);
              }}
              onGoToProposals={() => setActiveTab('proposals')}
              onInjectDemoProposals={() => void handleInjectDemoProposals()}
            />

            {canvasReviewProposalId && (() => {
              const reviewProp = doc.proposals.find(
                (p) => p.id === canvasReviewProposalId && p.status === 'pending'
              );
              if (!reviewProp) return null;
              return (
                <CanvasProposalDrawer
                  doc={doc}
                  proposal={reviewProp}
                  isNarrow={isNarrow}
                  onClose={() => setCanvasReviewProposalId(null)}
                  onSelectProposal={(pid) => setCanvasReviewProposalId(pid)}
                  onAccept={(pid, edits) => handleAcceptProposal(pid, edits, { fromCanvas: true })}
                  onReject={(pid) => handleRejectProposal(pid, { fromCanvas: true })}
                  onOpenFullProposals={(pid) => {
                    setCanvasReviewProposalId(null);
                    setSelectedProposalId(pid);
                    setActiveTab('proposals');
                  }}
                />
              );
            })()}

            {noteOpen && !canvasReviewProposalId && activeNode && noteDoc && (
              <NoteDrawer
                key={noteDoc.vaultId + '/' + activeNode.id}
                doc={noteDoc}
                node={activeNode}
                onSectionDraftChange={setSectionDraftSource}
                justLandedBlockId={freshLanding?.nodeId === activeNode.id ? freshLanding.blockId : null}
                scrollTarget={scrollTarget}
                width={noteWidth}
                isNarrow={isNarrow}
                fullscreen={noteFullscreen}
                onWidthChange={(w) => {
                  setNoteWidth(w);
                  lsSet('noteW', w);
                }}
                onToggleFullscreen={() => setNoteFullscreen((v) => !v)}
                onClose={() => {
                  setNoteFullscreen(false);
                  setNoteOpen(false);
                }}
                onNavigateNode={(nid, blockId, heading) => {
                  setSelectedId(nid);
                  setOpenedNoteId(nid);
                  setNoteOpen(true);
                  if (blockId) {
                    setScrollTarget({ nodeId: nid, blockId, heading, seq: Date.now() });
                  }
                }}
                onSaveMeta={async (nid, patch) => {
                  await runWrite(
                    () => api.write<MindMapDoc>('PATCH', `nodes/${encodeURIComponent(nid)}`, patch),
                    '已更新节点信息'
                  );
                }}
                onSaveOverview={async (nid, overview) =>
                  Boolean(await runWrite(
                    () => api.write<MindMapDoc>('PUT', `nodes/${encodeURIComponent(nid)}/overview`, { overview }),
                    '已保存核心框架'
                  ))}
                onAddBlock={async (nid, input) =>
                  Boolean(await runWrite(
                    () => api.write<MindMapDoc>('POST', `nodes/${encodeURIComponent(nid)}/blocks`, input),
                    '已插入新小节'
                  ))}
                onUpdateBlock={async (nid, bid, input) =>
                  Boolean(await runWrite(
                    () =>
                      api.write<MindMapDoc>(
                        'PATCH',
                        `nodes/${encodeURIComponent(nid)}/blocks/${encodeURIComponent(bid)}`,
                        input
                      ),
                    '已保存小节修改'
                  ))}
                onMoveBlock={async (nid, bid, toIndex) => {
                  await runWrite(() =>
                    api.write<MindMapDoc>(
                      'POST',
                      `nodes/${encodeURIComponent(nid)}/blocks/${encodeURIComponent(bid)}/move`,
                      { toIndex }
                    )
                  );
                }}
                onDeleteBlock={async (nid, bid) => {
                  await runWrite(
                    () =>
                      api.write<MindMapDoc>(
                        'DELETE',
                        `nodes/${encodeURIComponent(nid)}/blocks/${encodeURIComponent(bid)}`
                      ),
                    '已删除该小节',
                    { showUndo: true }
                  );
                }}
                onPromoteBlock={async (nid, bid, targetTitle, targetSummary) => {
                  const res = await runWrite(
                    () =>
                      api.write<MindMapDoc>(
                        'POST',
                        `nodes/${encodeURIComponent(nid)}/blocks/${encodeURIComponent(bid)}/promote`,
                        { targetTitle, targetSummary }
                      ),
                    `已升格为子节点「${targetTitle}」`
                  );
                  const created = res?.result as { id?: string } | undefined;
                  if (created?.id) {
                    setSelectedId(created.id);
                    setOpenedNoteId(created.id);
                  }
                }}
                onAcceptProposal={(pid) => handleAcceptProposal(pid)}
                onRejectProposal={(pid) => handleRejectProposal(pid)}
                onOpenProblemInReview={(pid) => {
                  setReviewProblemId(pid);
                  setActiveTab('review');
                }}
                onOpenAiResearch={(nid) => setAiModalTargetId(nid)}
                onNotify={(m, err) => notify(m, err)}
              />
            )}
          </>
        )}

        {activeTab === 'proposals' && (
          <ProposalsView
            doc={doc}
            hosted={Boolean(sessionId)}
            selectedProposalId={selectedProposalId}
            onSelectProposal={setSelectedProposalId}
            onAcceptProposal={handleAcceptProposal}
            onRejectProposal={handleRejectProposal}
            onAcceptAll={handleAcceptAllProposals}
            onInjectDemoProposals={handleInjectDemoProposals}
            onPreviewInMap={() => setActiveTab('map')}
            onJumpToLanding={jumpToLanding}
          />
        )}

        {activeTab === 'review' && (
          <ReviewView
            doc={doc}
            initialProblemId={reviewProblemId}
            justLandedProblemId={freshLanding?.problemId}
            onRateProblem={async (pid, rating) => {
              await runWrite(
                () =>
                  api.write<MindMapDoc>('POST', `problems/${encodeURIComponent(pid)}/review`, {
                    rating,
                  }),
                rating === 'again'
                  ? '已标记明天再来'
                  : rating === 'hard'
                    ? '已安排 3 天后复习'
                    : '太稳了！已安排 7 天后复习'
              );
            }}
            onJumpToNode={(nid) => {
              setSelectedId(nid);
              setOpenedNoteId(nid);
              setNoteOpen(true);
              setActiveTab('map');
            }}
          />
        )}

        {activeTab === 'library' && (
          <LibraryView
            doc={doc}
            hosted={Boolean(sessionId)}
            onDocUpdated={adoptDoc}
            onNotify={(m, err) => notify(m, err)}
          />
        )}
      </main>

      {searchOpen && (
        <SearchModal
          doc={doc}
          onClose={() => setSearchOpen(false)}
          onSelectNode={(nid) => {
            revealNodePath(nid);
            setSelectedId(nid);
            setOpenedNoteId(nid);
            setNoteOpen(true);
            setActiveTab('map');
            setFocusCanvasTarget({ nodeId: nid, seq: Date.now() });
          }}
          onSelectProblem={(pid) => {
            setReviewProblemId(pid);
            setActiveTab('review');
          }}
        />
      )}

      {aiModalTargetId !== undefined && (
        <AiResearchModal
          doc={doc}
          targetNodeId={aiModalTargetId}
          hosted={Boolean(sessionId)}
          onClose={() => setAiModalTargetId(undefined)}
          onDispatchToMain={async (prompt) => {
            await api.write('POST', 'main/prompt', { text: prompt }, { checkRevision: false });
            notify('已将调研指令派发至 Harness 主会话');
          }}
          onInjectDemoProposals={handleInjectDemoProposals}
          onNotify={(m) => notify(m)}
        />
      )}

      {pendingDraft && (
        <DraftModal
          doc={doc}
          draft={pendingDraft}
          defaultNodeId={draftNodeId ?? selectedId ?? doc.nodes[0]?.id ?? ''}
          onClose={() => {
            setPendingDraft(null);
            setDraftNodeId(null);
          }}
          onSubmitProposal={async (input) => {
            await runWrite(
              () =>
                api.write<MindMapDoc>('POST', 'proposals', {
                  kind: 'append_note_block',
                  payload: input,
                }),
              '已将对话内容提交至 AI 待审队列'
            );
            setActiveTab('proposals');
          }}
        />
      )}

      <ToastStack
        toasts={toasts}
        onUndo={(token, tid) => {
          void runWrite(() => api.write<MindMapDoc>('POST', `undo/${encodeURIComponent(token)}`, {}), '已撤销上次操作');
          setToasts((prev) => prev.filter((t) => t.id !== tid));
        }}
        onDismiss={(tid) => setToasts((prev) => prev.filter((t) => t.id !== tid))}
      />
    </div>
  );
};
