import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  useReactFlow,
  ReactFlowProvider,
  type NodeTypes,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Eye,
  EyeOff,
  GitFork,
  Layers,
  ListTree,
  Map as MapIcon,
  Maximize2,
  Plus,
  Sparkles,
  X,
} from 'lucide-react';
import type { MasteryFilter, MindMapDoc, MindMapNode } from '../types';
import { buildMindMapGraph, type FlowNodeData } from '../lib/layout';
import { computeNodeMastery, dueDays, MASTERY_LABELS, NODE_KIND_LABELS } from '../lib/markdown';
import { MindMapNodeCard } from './MindMapNode';

const nodeTypes: NodeTypes = {
  mindmapNode: MindMapNodeCard,
};

interface OutlineTitleInputProps {
  initialTitle: string;
  onCommit: (nextTitle: string) => void;
  onCancel: () => void;
}

const OutlineTitleInput: React.FC<OutlineTitleInputProps> = ({
  initialTitle,
  onCommit,
  onCancel,
}) => {
  const [val, setVal] = useState(initialTitle);
  const inputRef = useRef<HTMLInputElement>(null);
  const committedRef = useRef(false);

  useEffect(() => {
    committedRef.current = false;
    const raf = requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.select();
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [initialTitle]);

  const commit = () => {
    if (committedRef.current) return;
    committedRef.current = true;
    onCommit(val);
  };

  const cancel = () => {
    if (committedRef.current) return;
    committedRef.current = true;
    onCancel();
  };

  return (
    <input
      ref={inputRef}
      className="outline-title-input"
      value={val}
      onChange={(e) => setVal(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
        e.preventDefault();
        if (e.key === 'Enter') commit();
        else cancel();
        e.currentTarget.closest<HTMLElement>('.outline-row')?.focus({ preventScroll: true });
      }}
    />
  );
};

interface MindMapCanvasProps {
  doc: MindMapDoc;
  selectedId: string | null;
  editingNodeId: string | null;
  noteOpen: boolean;
  hosted: boolean;
  collapsed: Set<string>;
  hiddenNodes: Set<string>;
  focusCanvasTarget?: { nodeId: string; seq: number } | null;
  freshLandingNodeId?: string | null;
  freshLandingBadge?: string;
  onToggleCollapse: (nodeId: string) => void;
  onCollapseAll: () => void;
  onExpandAll: () => void;
  onFocusOnlySibling: (nodeId: string) => void;
  onSetNodeHidden: (nodeId: string, hidden: boolean) => void;
  onSetChildrenVisibility: (parentId: string, mode: 'all' | 'none') => void;
  onClearAllHidden: () => void;
  onSelectNode: (nodeId: string, openDrawer?: boolean) => void;
  onAddNode: (parentId: string, afterId?: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onStartRenameNode: (nodeId: string) => void;
  onCommitRenameNode: (nodeId: string, nextTitle: string) => void;
  onCancelRenameNode: () => void;
  onOpenAiResearch: (nodeId?: string) => void;
  onReviewProposal: (proposalId: string) => void;
  onGoToProposals: () => void;
  onInjectDemoProposals: () => void;
}

const CanvasInner: React.FC<MindMapCanvasProps> = ({
  doc,
  selectedId,
  editingNodeId,
  hosted,
  collapsed,
  hiddenNodes,
  focusCanvasTarget,
  freshLandingNodeId,
  freshLandingBadge,
  onToggleCollapse,
  onCollapseAll,
  onExpandAll,
  onFocusOnlySibling,
  onSetNodeHidden,
  onSetChildrenVisibility,
  onClearAllHidden,
  onSelectNode,
  onAddNode,
  onDeleteNode,
  onStartRenameNode,
  onCommitRenameNode,
  onCancelRenameNode,
  onOpenAiResearch,
  onReviewProposal,
  onGoToProposals,
  onInjectDemoProposals,
}) => {
  const [mapMode, setMapMode] = useState<'canvas' | 'outline'>('canvas');
  const [filter, setFilter] = useState<MasteryFilter>('all');
  const [showDiffOverlay, setShowDiffOverlay] = useState(true);
  const [showCrossRefs, setShowCrossRefs] = useState(false);
  const [showMiniMap, setShowMiniMap] = useState(false);
  const [childrenPopover, setChildrenPopover] = useState<{
    parentId: string;
    x: number;
    y: number;
  } | null>(null);

  const { fitView, setCenter, getZoom } = useReactFlow();
  const focusedSeqRef = useRef<number>(0);
  const fittedVaultRef = useRef<string | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const pendingProposals = useMemo(
    () => doc.proposals.filter((p) => p.status === 'pending'),
    [doc.proposals]
  );

  // Close children manager popover on outside click / Escape
  useEffect(() => {
    if (!childrenPopover) return;
    const onDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setChildrenPopover(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setChildrenPopover(null);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [childrenPopover]);

  const dueChecker = useCallback(
    (nid: string) => {
      const cards = doc.problems.filter((p) => p.nodeId === nid);
      return {
        total: cards.length,
        due: cards.filter((p) => dueDays(p) <= 0).length,
      };
    },
    [doc.problems]
  );

  const handleOpenChildrenManager = useCallback((parentId: string, rect: DOMRect) => {
    const x = Math.min(window.innerWidth - 300, Math.max(12, rect.left));
    const y = Math.min(window.innerHeight - 370, Math.max(56, rect.bottom + 6));
    setChildrenPopover({ parentId, x, y });
  }, []);

  const callbacks = useMemo(
    () => ({
      onToggleCollapse,
      onFocusOnlySibling,
      onOpenChildrenManager: handleOpenChildrenManager,
      onAddChild: (parentId: string) => onAddNode(parentId),
      onCommitRename: onCommitRenameNode,
      onCancelRename: onCancelRenameNode,
      onOpenNote: (nid: string) => onSelectNode(nid, true),
      onAiResearch: (nid: string) => onOpenAiResearch(nid),
      onReviewProposal,
    }),
    [
      onToggleCollapse,
      onFocusOnlySibling,
      handleOpenChildrenManager,
      onAddNode,
      onCommitRenameNode,
      onCancelRenameNode,
      onSelectNode,
      onOpenAiResearch,
      onReviewProposal,
    ]
  );

  const { nodes, edges } = useMemo(
    () =>
      buildMindMapGraph({
        doc,
        collapsed,
        hiddenNodes,
        filter,
        showDiffOverlay,
        showCrossRefs,
        freshLandingNodeId,
        freshLandingBadge,
        dueChecker,
        callbacks,
      }),
    [
      doc,
      collapsed,
      hiddenNodes,
      filter,
      showDiffOverlay,
      showCrossRefs,
      freshLandingNodeId,
      freshLandingBadge,
      dueChecker,
      callbacks,
    ]
  );

  // Smoothly pan & zoom to focusCanvasTarget once node coordinates exist
  useEffect(() => {
    if (!focusCanvasTarget || mapMode !== 'canvas') return;
    if (focusedSeqRef.current === focusCanvasTarget.seq) return;
    const targetNode = nodes.find((n) => n.id === focusCanvasTarget.nodeId);
    if (!targetNode) return;
    focusedSeqRef.current = focusCanvasTarget.seq;
    const zoom = Math.max(getZoom(), 0.92);
    const t = setTimeout(() => {
      void setCenter(
        targetNode.position.x + 132,
        targetNode.position.y + (targetNode.height ?? 100) / 2,
        { zoom, duration: 420 }
      );
    }, 50);
    return () => clearTimeout(t);
  }, [focusCanvasTarget, nodes, mapMode, setCenter, getZoom]);

  const styledNodes = useMemo(
    () =>
      nodes.map((n) => ({
        ...n,
        selected: n.id === selectedId,
        data: {
          ...n.data,
          isEditing: n.id === editingNodeId,
        },
      })),
    [nodes, selectedId, editingNodeId]
  );

  // Only auto-fit when entering a new vault without an active fly-to target
  useEffect(() => {
    if (focusCanvasTarget && focusedSeqRef.current !== focusCanvasTarget.seq) return;
    if (fittedVaultRef.current === doc.vaultId) return;
    fittedVaultRef.current = doc.vaultId;
    const t = setTimeout(() => {
      fitView({ padding: 0.16, duration: 280 });
    }, 60);
    return () => clearTimeout(t);
  }, [doc.vaultId, fitView, focusCanvasTarget]);

  const handleNodeShortcut = (e: React.KeyboardEvent<HTMLDivElement>, nodeId: string) => {
    if (editingNodeId || e.defaultPrevented || e.nativeEvent.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
    const node = doc.nodes.find((n) => n.id === nodeId);
    if (!node) return;

    let action: () => void;
    if (e.key === 'Enter' && e.shiftKey) {
      action = () => onAddNode(node.id);
    } else if (e.shiftKey) {
      return;
    } else if (e.key === 'Enter' && mapMode === 'canvas') {
      action = () => onAddNode(node.parentId ?? node.id, node.parentId ? node.id : undefined);
    } else if (e.key === 'F2') {
      action = () => onStartRenameNode(node.id);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && node.parentId !== null) {
      action = () => onDeleteNode(node.id);
    } else {
      return;
    }

    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) action();
  };

  // Ordered nodes for outline mode (respects collapsed branches)
  const outlineItems = useMemo(() => {
    const out: Array<{
      node: MindMapNode;
      depth: number;
      childCount: number;
      descendantCount: number;
      isCollapsed: boolean;
    }> = [];
    const byParent = new Map<string | null, MindMapNode[]>();
    for (const n of doc.nodes) {
      const arr = byParent.get(n.parentId) ?? [];
      arr.push(n);
      byParent.set(n.parentId, arr);
    }
    const countDescendants = (nid: string, guard = new Set<string>()): number => {
      if (guard.has(nid)) return 0;
      guard.add(nid);
      const kids = byParent.get(nid) ?? [];
      let total = kids.length;
      for (const k of kids) {
        total += countDescendants(k.id, guard);
      }
      return total;
    };
    const visited = new Set<string>();
    const walk = (parentId: string | null, depth: number) => {
      for (const n of byParent.get(parentId) ?? []) {
        if (visited.has(n.id)) continue;
        visited.add(n.id);
        const childCount = (byParent.get(n.id) ?? []).length;
        const descendantCount = countDescendants(n.id);
        const isCollapsed = childCount > 0 && collapsed.has(n.id);
        out.push({ node: n, depth, childCount, descendantCount, isCollapsed });
        if (!isCollapsed) {
          walk(n.id, depth + 1);
        }
      }
    };
    walk(null, 0);
    return out;
  }, [doc.nodes, collapsed]);

  const popoverParent = childrenPopover
    ? doc.nodes.find((n) => n.id === childrenPopover.parentId)
    : null;
  const popoverChildren = useMemo(
    () => (popoverParent ? doc.nodes.filter((n) => n.parentId === popoverParent.id) : []),
    [doc.nodes, popoverParent]
  );

  return (
    <div className="map-stage">
      {/* Top Floating Banner for AI Diff / Demo */}
      {pendingProposals.length > 0 ? (
        <div className="canvas-top-banner">
          <Sparkles size={14} style={{ color: 'var(--accent)', flex: 'none' }} />
          <span className="canvas-top-banner-text">
            <strong>{pendingProposals.length}</strong> 条 AI 提案待审
          </span>
          {mapMode === 'canvas' && (
            <button
              type="button"
              className="btn xs"
              onClick={() => setShowDiffOverlay((v) => !v)}
            >
              {showDiffOverlay ? <EyeOff size={12} /> : <Eye size={12} />}
              <span>{showDiffOverlay ? '隐藏 Diff' : '画布 Diff'}</span>
            </button>
          )}
          <button type="button" className="btn pri xs" onClick={onGoToProposals}>
            审阅
          </button>
        </div>
      ) : (
        <div className="canvas-top-banner" style={{ borderColor: 'var(--line)' }}>
          <span className="canvas-top-banner-text" style={{ color: 'var(--ink-2)' }}>
            {mapMode === 'canvas' ? (
              <>
                单击选中 · 双击节点进入活笔记 · <kbd>Shift+Enter</kbd> 加子节点
              </>
            ) : (
              '单击选中 · 双击节点进入活笔记 · 点击左侧箭头折叠分支'
            )}
          </span>
          {!hosted && (
            <button
              type="button"
              className="btn xs"
              onClick={onInjectDemoProposals}
              title="往队列写入一组示例 AI 调研提案，体验画布 Ghost Diff 审阅"
            >
              <Sparkles size={12} style={{ color: 'var(--accent)' }} />
              <span>演示 AI 成图 Diff</span>
            </button>
          )}
        </div>
      )}

      {mapMode === 'canvas' ? (
        <ReactFlow
          nodes={styledNodes}
          edges={edges}
          nodeTypes={nodeTypes}
          fitView
          minZoom={0.25}
          maxZoom={1.7}
          nodesDraggable={false}
          nodesConnectable={false}
          deleteKeyCode={null}
          zoomOnDoubleClick={false}
          proOptions={{ hideAttribution: true }}
          onKeyDownCapture={(e) => {
            const target = e.target;
            if (target instanceof HTMLElement && target.matches('.react-flow__node') &&
                e.currentTarget.contains(target) && target.dataset.id) {
              handleNodeShortcut(e, target.dataset.id);
            }
          }}
          onNodeClick={(e, node) => {
            if (e.currentTarget instanceof HTMLElement) e.currentTarget.focus({ preventScroll: true });
            onSelectNode(node.id, false);
          }}
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} color="var(--canvas-dot)" />
          <Controls showInteractive={false} position="bottom-left" />
          {showMiniMap && (
            <MiniMap
              position="bottom-right"
              pannable
              zoomable
              nodeColor={(n) => {
                const d = n.data as FlowNodeData;
                if (d.diffState === 'added') return '#15803D';
                if (d.diffState === 'modified') return '#D99B16';
                if (d.mastery === 'weak') return '#DC3E36';
                if (d.mastery === 'assisted') return '#D99B16';
                if (d.mastery === 'mastered') return '#219A5C';
                return '#9CA3AF';
              }}
            />
          )}
        </ReactFlow>
      ) : (
        <div className="outline-view">
          <div className="outline-list">
            {outlineItems
              .filter(({ node }) => filter === 'all' || computeNodeMastery(doc, node) === filter)
              .map(({ node, depth, childCount, descendantCount, isCollapsed }) => {
                const m = computeNodeMastery(doc, node);
                const { total, due } = dueChecker(node.id);
                const isHidden = hiddenNodes.has(node.id);
                return (
                  <div
                    key={node.id}
                    className={`outline-row ${node.id === selectedId ? 'selected' : ''}`}
                    style={{ marginLeft: depth * 22, opacity: isHidden ? 0.5 : 1 }}
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.target === e.currentTarget) handleNodeShortcut(e, node.id);
                    }}
                    onClick={(e) => {
                      e.currentTarget.focus({ preventScroll: true });
                      onSelectNode(node.id, false);
                    }}
                    onDoubleClick={() => onSelectNode(node.id, true)}
                  >
                    {childCount > 0 ? (
                      <button
                        type="button"
                        className="outline-collapse-btn"
                        aria-label={isCollapsed ? '展开子节点' : '收起子节点'}
                        title={isCollapsed ? `展开分支（含 ${descendantCount} 个子节点）` : '收起该分支'}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleCollapse(node.id);
                        }}
                        onDoubleClick={(e) => e.stopPropagation()}
                      >
                        {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                      </button>
                    ) : (
                      <span className="outline-collapse-spacer" aria-hidden="true" />
                    )}
                    <span className={`mm-mastery-dot ${m}`} />
                    <span className="mm-kind-pill">{NODE_KIND_LABELS[node.nodeKind]}</span>
                    {node.id === editingNodeId ? (
                      <OutlineTitleInput
                        initialTitle={node.title}
                        onCommit={(nextTitle) => onCommitRenameNode(node.id, nextTitle)}
                        onCancel={onCancelRenameNode}
                      />
                    ) : (
                      <strong style={{ fontSize: 14 }}>{node.title}</strong>
                    )}
                    {isCollapsed && descendantCount > 0 && (
                      <button
                        type="button"
                        className="outline-collapsed-pill"
                        title="点击展开已收起的子节点"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleCollapse(node.id);
                        }}
                        onDoubleClick={(e) => e.stopPropagation()}
                      >
                        +{descendantCount}
                      </button>
                    )}
                    <span
                      style={{
                        flex: 1,
                        fontSize: 12.5,
                        color: 'var(--ink-2)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {node.summary}
                    </span>
                    <span style={{ fontSize: 11.5, color: 'var(--ink-3)', fontFamily: 'var(--font-mono)' }}>
                      §{1 + node.note.blocks.length}
                      {total > 0 ? ` · 卡${total}${due > 0 ? `(${due})` : ''}` : ''}
                    </span>
                    {node.parentId !== null && (
                      <button
                        type="button"
                        className="icon-btn sm"
                        title={isHidden ? '在导图画布中显示' : '在导图画布中隐藏'}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSetNodeHidden(node.id, !isHidden);
                        }}
                        onDoubleClick={(e) => e.stopPropagation()}
                      >
                        {isHidden ? <EyeOff size={13} /> : <Eye size={13} />}
                      </button>
                    )}
                    <button
                      type="button"
                      className="icon-btn sm"
                      title="新增子节点"
                      onClick={(e) => {
                        e.stopPropagation();
                        onAddNode(node.id);
                      }}
                      onDoubleClick={(e) => e.stopPropagation()}
                    >
                      <Plus size={13} />
                    </button>
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {/* Selective Children Visibility Manager Popover */}
      {childrenPopover && popoverParent && (
        <div
          ref={popoverRef}
          className="children-vis-popover"
          style={{ left: childrenPopover.x, top: childrenPopover.y }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="children-vis-head">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <strong style={{ fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {popoverParent.title} · 子节点显示
              </strong>
              <button type="button" className="icon-btn sm" onClick={() => setChildrenPopover(null)}>
                <X size={13} />
              </button>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="btn xs"
                style={{ flex: 1 }}
                onClick={() => onSetChildrenVisibility(popoverParent.id, 'all')}
              >
                全部显示 ({popoverChildren.length})
              </button>
              <button
                type="button"
                className="btn xs"
                style={{ flex: 1 }}
                onClick={() => {
                  onToggleCollapse(popoverParent.id);
                  setChildrenPopover(null);
                }}
              >
                整支收起
              </button>
            </div>
          </div>
          <div className="children-vis-list">
            {popoverChildren.map((child) => {
              const visible = !hiddenNodes.has(child.id);
              return (
                <div key={child.id} className="children-vis-row">
                  <button
                    type="button"
                    onClick={() => onSetNodeHidden(child.id, visible)}
                    style={{
                      flex: 1,
                      border: 0,
                      background: 'transparent',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 7,
                      textAlign: 'left',
                      minWidth: 0,
                    }}
                  >
                    <span
                      style={{
                        width: 15,
                        height: 15,
                        borderRadius: 4,
                        border: `1.5px solid ${visible ? 'var(--accent)' : 'var(--line-2)'}`,
                        background: visible ? 'var(--accent)' : 'transparent',
                        color: '#fff',
                        display: 'grid',
                        placeItems: 'center',
                        flex: 'none',
                      }}
                    >
                      {visible ? <Check size={10} /> : null}
                    </span>
                    <span
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        opacity: visible ? 1 : 0.55,
                      }}
                    >
                      {child.title}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="btn xs"
                    onClick={() => onFocusOnlySibling(child.id)}
                    title="只显示这一项，收起同级其他兄弟"
                  >
                    只看它
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Bottom Floating Control Dock */}
      <div className="canvas-dock">
        <div className="seg-group">
          <button
            type="button"
            className={`seg-btn ${mapMode === 'canvas' ? 'active' : ''}`}
            onClick={() => setMapMode('canvas')}
          >
            <Layers size={13} />
            <span>空间导图</span>
          </button>
          <button
            type="button"
            className={`seg-btn ${mapMode === 'outline' ? 'active' : ''}`}
            onClick={() => setMapMode('outline')}
          >
            <ListTree size={13} />
            <span>大纲视图</span>
          </button>
        </div>

        <span className="dock-sep" />

        <div className="seg-group">
          {(['all', 'weak', 'assisted', 'mastered'] as MasteryFilter[]).map((f) => (
            <button
              key={f}
              type="button"
              className={`seg-btn ${filter === f ? 'active' : ''}`}
              onClick={() => setFilter(f)}
            >
              {f !== 'all' && <span className={`mm-mastery-dot ${f}`} />}
              <span>{f === 'all' ? '全部' : MASTERY_LABELS[f]}</span>
            </button>
          ))}
        </div>

        {hiddenNodes.size > 0 && (
          <>
            <span className="dock-sep" />
            <button
              type="button"
              className="seg-btn"
              style={{
                border: '1px solid var(--amber-line)',
                background: 'var(--amber-soft)',
                color: 'var(--amber)',
              }}
              onClick={onClearAllHidden}
              title="恢复显示所有已选择性隐藏的节点"
            >
              <Eye size={13} />
              <span>已藏 {hiddenNodes.size} · 恢复</span>
            </button>
          </>
        )}

        {mapMode === 'canvas' && (
          <>
            <span className="dock-sep" />

            <button
              type="button"
              className={`seg-btn ${showCrossRefs ? 'active' : ''}`}
              style={{
                border: '1px solid var(--line)',
                background: showCrossRefs ? 'var(--accent-soft)' : 'transparent',
                color: showCrossRefs ? 'var(--accent)' : 'var(--ink-2)',
              }}
              onClick={() => setShowCrossRefs((v) => !v)}
              title="显示笔记间 [[...]] 跨节点语义引用虚线（默认关闭以保持画布清爽）"
            >
              <GitFork size={13} />
              <span>关联连线</span>
            </button>

            <button
              type="button"
              className={`seg-btn ${showMiniMap ? 'active' : ''}`}
              onClick={() => setShowMiniMap((v) => !v)}
              title="开关右下角鸟瞰小地图"
            >
              <MapIcon size={13} />
            </button>
            <button
              type="button"
              className="seg-btn"
              onClick={() => fitView({ padding: 0.16, duration: 280 })}
              title="适配全图视野"
            >
              <Maximize2 size={13} />
            </button>
          </>
        )}

        {mapMode === 'outline' && (
          <>
            <span className="dock-sep" />
            <button
              type="button"
              className="seg-btn"
              onClick={onCollapseAll}
              title="收起分支（全收起后再点一次连同根节点一起收起）"
            >
              <ChevronsDownUp size={13} />
              <span>全部收起</span>
            </button>
            <button
              type="button"
              className="seg-btn"
              disabled={collapsed.size === 0}
              onClick={onExpandAll}
              title="展开所有已收起的分支"
            >
              <ChevronsUpDown size={13} />
              <span>全部展开</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
};

export const MindMapCanvas: React.FC<MindMapCanvasProps> = (props) => (
  <ReactFlowProvider>
    <CanvasInner {...props} />
  </ReactFlowProvider>
);
