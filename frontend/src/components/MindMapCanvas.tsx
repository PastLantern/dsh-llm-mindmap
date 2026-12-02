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
  Eye,
  EyeOff,
  GitFork,
  Layers,
  ListTree,
  Map as MapIcon,
  Maximize2,
  Plus,
  Sparkles,
} from 'lucide-react';
import type { MasteryFilter, MindMapDoc, MindMapNode } from '../types';
import { buildMindMapGraph, type FlowNodeData } from '../lib/layout';
import { computeNodeMastery, dueDays, MASTERY_LABELS, NODE_KIND_LABELS } from '../lib/markdown';
import { MindMapNodeCard } from './MindMapNode';

const nodeTypes: NodeTypes = {
  mindmapNode: MindMapNodeCard,
};

interface MindMapCanvasProps {
  doc: MindMapDoc;
  selectedId: string | null;
  noteOpen: boolean;
  focusCanvasTarget?: { nodeId: string; seq: number } | null;
  freshLandingNodeId?: string | null;
  freshLandingBadge?: string;
  onSelectNode: (nodeId: string, openDrawer?: boolean) => void;
  onAddNode: (parentId: string, afterId?: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onRenameNode: (nodeId: string) => void;
  onOpenAiResearch: (nodeId?: string) => void;
  onReviewProposal: (proposalId: string) => void;
  onGoToProposals: () => void;
  onInjectDemoProposals: () => void;
}

const CanvasInner: React.FC<MindMapCanvasProps> = ({
  doc,
  selectedId,
  focusCanvasTarget,
  freshLandingNodeId,
  freshLandingBadge,
  onSelectNode,
  onAddNode,
  onDeleteNode,
  onRenameNode,
  onOpenAiResearch,
  onReviewProposal,
  onGoToProposals,
  onInjectDemoProposals,
}) => {
  const [mapMode, setMapMode] = useState<'canvas' | 'outline'>('canvas');
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [filter, setFilter] = useState<MasteryFilter>('all');
  const [showDiffOverlay, setShowDiffOverlay] = useState(true);
  const [showCrossRefs, setShowCrossRefs] = useState(false);
  const [showMiniMap, setShowMiniMap] = useState(false);
  const { fitView, setCenter, getZoom } = useReactFlow();
  const focusedSeqRef = useRef<number>(0);

  const pendingProposals = useMemo(
    () => doc.proposals.filter((p) => p.status === 'pending'),
    [doc.proposals]
  );

  const toggleCollapse = useCallback((nid: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(nid)) next.delete(nid);
      else next.add(nid);
      return next;
    });
  }, []);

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

  const callbacks = useMemo(
    () => ({
      onToggleCollapse: toggleCollapse,
      onAddChild: (parentId: string) => onAddNode(parentId),
      onOpenNote: (nid: string) => onSelectNode(nid, true),
      onAiResearch: (nid: string) => onOpenAiResearch(nid),
      onReviewProposal,
    }),
    [toggleCollapse, onAddNode, onSelectNode, onOpenAiResearch, onReviewProposal]
  );

  const { nodes, edges } = useMemo(
    () =>
      buildMindMapGraph({
        doc,
        collapsed,
        filter,
        showDiffOverlay,
        showCrossRefs,
        freshLandingNodeId,
        freshLandingBadge,
        dueChecker,
        callbacks,
      }),
    [doc, collapsed, filter, showDiffOverlay, showCrossRefs, freshLandingNodeId, freshLandingBadge, dueChecker, callbacks]
  );

  // Uncollapse ancestors when flying to a target node
  useEffect(() => {
    if (!focusCanvasTarget) return;
    const ancestors: string[] = [];
    let cur = doc.nodes.find((n) => n.id === focusCanvasTarget.nodeId);
    const guard = new Set<string>();
    while (cur && cur.parentId && !guard.has(cur.id)) {
      guard.add(cur.id);
      ancestors.push(cur.parentId);
      cur = doc.nodes.find((n) => n.id === cur!.parentId);
    }
    if (ancestors.length) {
      setCollapsed((prev) => {
        let changed = false;
        const next = new Set(prev);
        for (const aid of ancestors) {
          if (next.delete(aid)) changed = true;
        }
        return changed ? next : prev;
      });
    }
  }, [focusCanvasTarget, doc.nodes]);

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
      })),
    [nodes, selectedId]
  );

  // Fit view when vault switches
  useEffect(() => {
    const t = setTimeout(() => {
      fitView({ padding: 0.16, duration: 280 });
    }, 60);
    return () => clearTimeout(t);
  }, [doc.vaultId, fitView]);

  // Keyboard shortcuts on canvas
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
        return;
      }
      if (!selectedId) return;
      const cur = doc.nodes.find((n) => n.id === selectedId);
      if (!cur) return;

      if (e.key === 'Tab') {
        e.preventDefault();
        onAddNode(cur.id);
      } else if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        if (mapMode === 'canvas') {
          e.preventDefault();
          onAddNode(cur.parentId ?? cur.id, cur.parentId ? cur.id : undefined);
        }
      } else if (e.key === 'F2') {
        e.preventDefault();
        onRenameNode(cur.id);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && cur.parentId !== null) {
        e.preventDefault();
        onDeleteNode(cur.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedId, doc.nodes, mapMode, onAddNode, onDeleteNode, onRenameNode]);

  // Ordered nodes for outline mode
  const outlineItems = useMemo(() => {
    const out: Array<{ node: MindMapNode; depth: number }> = [];
    const byParent = new Map<string | null, MindMapNode[]>();
    for (const n of doc.nodes) {
      const arr = byParent.get(n.parentId) ?? [];
      arr.push(n);
      byParent.set(n.parentId, arr);
    }
    const walk = (parentId: string | null, depth: number) => {
      for (const n of byParent.get(parentId) ?? []) {
        out.push({ node: n, depth });
        walk(n.id, depth + 1);
      }
    };
    walk(null, 0);
    return out;
  }, [doc.nodes]);

  return (
    <div className="map-stage">
      {/* Top Floating Banner for AI Diff / Demo */}
      {pendingProposals.length > 0 ? (
        <div className="canvas-top-banner">
          <Sparkles size={14} style={{ color: 'var(--accent)', flex: 'none' }} />
          <span className="canvas-top-banner-text">
            <strong>{pendingProposals.length}</strong> 条 AI 提案待审
          </span>
          <button
            type="button"
            className="btn xs"
            onClick={() => setShowDiffOverlay((v) => !v)}
          >
            {showDiffOverlay ? <EyeOff size={12} /> : <Eye size={12} />}
            <span>{showDiffOverlay ? '隐藏 Diff' : '画布 Diff'}</span>
          </button>
          <button type="button" className="btn pri xs" onClick={onGoToProposals}>
            审阅
          </button>
        </div>
      ) : (
        <div className="canvas-top-banner" style={{ borderColor: 'var(--line)' }}>
          <span className="canvas-top-banner-text" style={{ color: 'var(--ink-2)' }}>
            单击选中 · 双击节点进入活笔记 · <kbd>Tab</kbd> 加子节点
          </span>
          <button
            type="button"
            className="btn xs"
            onClick={onInjectDemoProposals}
            title="往队列写入一组示例 AI 调研提案，体验画布 Ghost Diff 审阅"
          >
            <Sparkles size={12} style={{ color: 'var(--accent)' }} />
            <span>演示 AI 成图 Diff</span>
          </button>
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
          proOptions={{ hideAttribution: true }}
          onNodeClick={(_e, node) => {
            const d = node.data as FlowNodeData;
            if (d.ghostSourceProposal) {
              onSelectNode(node.id, false);
              return;
            }
            onSelectNode(node.id, false);
          }}
          onNodeDoubleClick={(_e, node) => {
            const d = node.data as FlowNodeData;
            if (d.ghostSourceProposal) {
              onReviewProposal(d.ghostSourceProposal.id);
              return;
            }
            onSelectNode(node.id, true);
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
              .map(({ node, depth }) => {
                const m = computeNodeMastery(doc, node);
                const { total, due } = dueChecker(node.id);
                return (
                  <div
                    key={node.id}
                    className={`outline-row ${node.id === selectedId ? 'selected' : ''}`}
                    style={{ marginLeft: depth * 22 }}
                    onClick={() => onSelectNode(node.id, false)}
                    onDoubleClick={() => onSelectNode(node.id, true)}
                  >
                    <span className={`mm-mastery-dot ${m}`} />
                    <span className="mm-kind-pill">{NODE_KIND_LABELS[node.nodeKind]}</span>
                    <strong style={{ fontSize: 14 }}>{node.title}</strong>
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
                    <button
                      type="button"
                      className="icon-btn sm"
                      title="新增子节点"
                      onClick={(e) => {
                        e.stopPropagation();
                        onAddNode(node.id);
                      }}
                    >
                      <Plus size={13} />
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

        {mapMode === 'canvas' && (
          <>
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
      </div>
    </div>
  );
};

export const MindMapCanvas: React.FC<MindMapCanvasProps> = (props) => (
  <ReactFlowProvider>
    <CanvasInner {...props} />
  </ReactFlowProvider>
);
