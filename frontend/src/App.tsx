import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AnchoredThread,
  MainTab,
  MindMapDoc,
  PendingDraftPayload,
  Proposal,
  ThemeMode,
  VaultRegistry,
} from './types';
import { api, PENDING_DRAFT_KEY } from './lib/api';
import { dueDays } from './lib/markdown';
import { describeAppliedLanding, type AppliedLandingTarget } from './lib/proposalLanding';
import { TopBar } from './components/TopBar';
import { MindMapCanvas } from './components/MindMapCanvas';
import { NoteDrawer } from './components/NoteDrawer';
import { CanvasProposalDrawer } from './components/CanvasProposalDrawer';
import { ThreadPanel } from './components/ThreadPanel';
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
  const [viewportWidth, setViewportWidth] = useState<number>(() => window.innerWidth);
  const isNarrow = isPanelMode || viewportWidth < 760;

  const [noteOpen, setNoteOpen] = useState<boolean>(() => Boolean(params.get('nodeId')));
  const [noteWidth, setNoteWidth] = useState<number>(() => lsGet('noteW', 490));
  const [noteFullscreen, setNoteFullscreen] = useState(false);
  const [theme, setTheme] = useState<ThemeMode>(() => lsGet<ThemeMode>('theme', 'light'));

  const [selectedProposalId, setSelectedProposalId] = useState<string | null>(null);
  const [canvasReviewProposalId, setCanvasReviewProposalId] = useState<string | null>(null);
  const [reviewProblemId, setReviewProblemId] = useState<string | null>(null);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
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
    (target: AppliedLandingTarget, badgeText = '刚入库') => {
      const seq = Date.now();
      setFreshLanding({
        nodeId: target.nodeId,
        blockId: target.blockId,
        problemId: target.problemId,
        badgeText,
        seq,
      });
      if (target.nodeId) {
        setFocusCanvasTarget({ nodeId: target.nodeId, seq });
      }
      setTimeout(() => {
        setFreshLanding((prev) => (prev?.seq === seq ? null : prev));
      }, 4500);
    },
    []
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

  const adoptDoc = useCallback((nextDoc: MindMapDoc) => {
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
    void loadAll();
    const draft = api.consumePendingDraft();
    if (draft) setPendingDraft(draft);
  }, [loadAll]);

  // DSH host messaging + BroadcastChannel sync + background revision polling
  useEffect(() => {
    const onWindowMessage = (e: MessageEvent) => {
      if (e.origin !== location.origin || e.source !== window.parent) return;
      const d = e.data as { type?: string; sessionId?: string | null } | null;
      if (d?.type === 'llm-mindmap/session') {
        api.setSessionId(d.sessionId ?? null);
        setSessionId(api.currentSessionId);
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
  }, [doc, adoptDoc]);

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
          notify('导图内容已在其他会话更新，已自动刷新', true);
          await loadAll(doc.vaultId);
        } else {
          notify(e.message || '操作失败', true);
        }
        return null;
      }
    },
    [adoptDoc, doc, loadAll, notify]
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
      const title = window.prompt('输入新节点名称：', '新知识点');
      if (!title || !title.trim()) return;
      const updated = await runWrite(
        () =>
          api.write<MindMapDoc>('POST', 'nodes', {
            parentId,
            title: title.trim(),
            summary: '',
            ...(afterId ? { afterId } : {}),
          }),
        `已新增节点「${title.trim()}」`
      );
      const created = updated?.result as { id?: string } | undefined;
      if (created?.id) {
        setSelectedId(created.id);
        setOpenedNoteId(created.id);
        setNoteOpen(true);
      }
    },
    [runWrite]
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

  const handleRenameNode = useCallback(
    async (nodeId: string) => {
      const target = doc?.nodes.find((n) => n.id === nodeId);
      if (!target) return;
      const next = window.prompt('重命名节点：', target.title);
      if (!next || !next.trim() || next.trim() === target.title) return;
      await runWrite(
        () => api.write<MindMapDoc>('PATCH', `nodes/${encodeURIComponent(nodeId)}`, { title: next.trim() }),
        '已重命名节点'
      );
    },
    [doc, runWrite]
  );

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
        triggerFreshLanding(landing.target, landing.badgeText);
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

  const activeNode = useMemo(
    () => (doc && openedNoteId ? doc.nodes.find((n) => n.id === openedNoteId) ?? null : null),
    [doc, openedNoteId]
  );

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
        onSwitchVault={(vid) => void loadAll(vid)}
        onCreateVault={(name, templateId) =>
          void api
            .write<MindMapDoc>('POST', 'vaults', { name, templateId })
            .then((next) => {
              adoptDoc(next);
              return api.listVaults().then(setRegistry);
            })
            .then(() => notify(`已新建知识库「${name}」`))
            .catch((e) => notify((e as Error).message, true))
        }
        onCreateExampleVault={(example) =>
          void api
            .write<MindMapDoc>('POST', 'vaults/example', { example })
            .then((next) => {
              adoptDoc(next);
              return api.listVaults().then(setRegistry);
            })
            .then(() => notify('已创建示例知识库'))
            .catch((e) => notify((e as Error).message, true))
        }
        onDeleteVault={(vid) =>
          void api
            .write<MindMapDoc>('DELETE', `vaults/${encodeURIComponent(vid)}`)
            .then((next) => {
              adoptDoc(next);
              return api.listVaults().then(setRegistry);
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
              focusCanvasTarget={focusCanvasTarget}
              freshLandingNodeId={freshLanding?.nodeId}
              freshLandingBadge={freshLanding?.badgeText}
              onSelectNode={(nid, openDrawer) => {
                if (openDrawer) setCanvasReviewProposalId(null);
                handleSelectNode(nid, openDrawer);
              }}
              onAddNode={(pid, afterId) => void handleAddNode(pid, afterId)}
              onDeleteNode={(nid) => void handleDeleteNode(nid)}
              onRenameNode={(nid) => void handleRenameNode(nid)}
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

            {noteOpen && !canvasReviewProposalId && activeNode && (
              <NoteDrawer
                doc={doc}
                node={activeNode}
                justLandedBlockId={freshLanding?.nodeId === activeNode.id ? freshLanding.blockId : null}
                scrollTarget={scrollTarget}
                width={noteWidth}
                isNarrow={isNarrow}
                fullscreen={noteFullscreen}
                hosted={Boolean(sessionId)}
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
                onSaveOverview={async (nid, overview) => {
                  await runWrite(
                    () => api.write<MindMapDoc>('PUT', `nodes/${encodeURIComponent(nid)}/overview`, { overview }),
                    '已保存核心框架'
                  );
                }}
                onAddBlock={async (nid, input) => {
                  await runWrite(
                    () => api.write<MindMapDoc>('POST', `nodes/${encodeURIComponent(nid)}/blocks`, input),
                    '已插入新小节'
                  );
                }}
                onUpdateBlock={async (nid, bid, input) => {
                  await runWrite(
                    () =>
                      api.write<MindMapDoc>(
                        'PATCH',
                        `nodes/${encodeURIComponent(nid)}/blocks/${encodeURIComponent(bid)}`,
                        input
                      ),
                    '已保存小节修改'
                  );
                }}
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
                onStartThread={async (input) => {
                  if (sessionId) {
                    const res = await api.write<MindMapDoc & { sessionId?: string }>('POST', 'threads/start', {
                      ...input,
                      mainHint: api.getMainHint(),
                    });
                    adoptDoc(res);
                    const created = res.result as { id?: string } | undefined;
                    if (created?.id) setActiveThreadId(created.id);
                    if (res.sessionId) api.openThreadInHarness(res.sessionId);
                  } else {
                    const opened = await runWrite(() =>
                      api.write<MindMapDoc>('POST', 'threads/open', {
                        scope: input.scope,
                        nodeId: input.nodeId,
                        blockId: input.blockId,
                        problemId: input.problemId,
                        ...(input.quoteId ? { quoteId: input.quoteId } : {}),
                        ...(input.selection ? { selection: input.selection } : {}),
                      })
                    );
                    const created = opened?.result as AnchoredThread | undefined;
                    if (!created?.id) return;
                    setActiveThreadId(created.id);
                    await runWrite(() =>
                      api.write<MindMapDoc>(
                        'POST',
                        `threads/${encodeURIComponent(created.id)}/messages`,
                        { text: input.text }
                      )
                    );
                  }
                }}
                onOpenThread={(tid) => setActiveThreadId(tid)}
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
            onAskProblem={(problem) => {
              void runWrite(() =>
                api.write<MindMapDoc>('POST', 'threads/open', {
                  scope: 'problem',
                  nodeId: problem.nodeId,
                  blockId: null,
                  problemId: problem.id,
                })
              ).then((res) => {
                const th = res?.result as AnchoredThread | undefined;
                if (th?.id) setActiveThreadId(th.id);
              });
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

        {activeThreadId && (() => {
          const activeThread = doc.anchoredThreads.find((t) => t.id === activeThreadId);
          if (!activeThread) return null;
          return (
            <ThreadPanel
              doc={doc}
              thread={activeThread}
              hosted={Boolean(sessionId)}
              isNarrow={isNarrow}
              onClose={() => setActiveThreadId(null)}
              onSelectThread={(tid) => setActiveThreadId(tid)}
              onSendMessage={async (tid, text) => {
                await runWrite(() =>
                  api.write<MindMapDoc>('POST', `threads/${encodeURIComponent(tid)}/messages`, {
                    text,
                  })
                );
              }}
              onResetThread={async (tid) => {
                const res = await runWrite(
                  () => api.write<MindMapDoc>('POST', `threads/${encodeURIComponent(tid)}/reset`, {}),
                  '已归档上一轮并开启纯净新讨论'
                );
                const next = res?.result as AnchoredThread | undefined;
                return next?.id ?? null;
              }}
              onDeleteThreadGroup={async (tid) => {
                await runWrite(
                  () => api.write<MindMapDoc>('DELETE', `threads/${encodeURIComponent(tid)}`),
                  '已删除该锚点讨论',
                  { showUndo: true }
                );
              }}
              onSaveToMindmap={(nid, text) => {
                setDraftNodeId(nid);
                setPendingDraft({ text, at: Date.now() });
              }}
              onJumpToNode={(nid, blockId) => {
                setSelectedId(nid);
                setOpenedNoteId(nid);
                setNoteOpen(true);
                setActiveTab('map');
                if (blockId) {
                  setScrollTarget({ nodeId: nid, blockId, seq: Date.now() });
                }
              }}
              onNotify={(m, err) => notify(m, err)}
            />
          );
        })()}
      </main>

      {searchOpen && (
        <SearchModal
          doc={doc}
          onClose={() => setSearchOpen(false)}
          onSelectNode={(nid) => {
            setSelectedId(nid);
            setOpenedNoteId(nid);
            setNoteOpen(true);
            setActiveTab('map');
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
