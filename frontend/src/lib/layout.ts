import type { Edge, Node } from '@xyflow/react';
import type {
  Mastery,
  MasteryFilter,
  MindMapDoc,
  MindMapNode,
  NodeKind,
  Proposal,
} from '../types';
import { computeNodeMastery, extractCrossReferences } from './markdown';

export interface FlowNodeData extends Record<string, unknown> {
  nodeId: string;
  title: string;
  summary: string;
  keyFormula?: string;
  nodeKind: NodeKind;
  mastery: Mastery;
  sectionCount: number;
  problemCount: number;
  dueCount: number;
  threadCount: number;
  childCount: number;
  visibleSiblingCount: number;
  hiddenDirectChildCount: number;
  hiddenDescendantCount: number;
  isCollapsed: boolean;
  isRoot: boolean;
  isDimmed: boolean;
  diffState?: 'added' | 'modified' | 'promoted';
  isEditing?: boolean;
  isJustLanded?: boolean;
  justLandedBadge?: string;
  pendingProposals: Proposal[];
  ghostSourceProposal?: Proposal;
  onToggleCollapse: (nodeId: string) => void;
  onFocusOnlySibling: (nodeId: string) => void;
  onOpenChildrenManager: (parentId: string, rect: DOMRect) => void;
  onAddChild: (parentId: string) => void;
  onCommitRename: (nodeId: string, nextTitle: string) => void;
  onCancelRename: () => void;
  onOpenNote: (nodeId: string) => void;
  onAiResearch: (nodeId: string) => void;
  onReviewProposal: (proposalId: string) => void;
}

const NODE_WIDTH = 264;
const X_GAP = 72;
const Y_GAP = 18;

function estimateNodeHeight(
  title: string,
  summary: string,
  hasFormula: boolean,
  hasPending: boolean,
  hasHiddenChildrenPill: boolean
): number {
  let h = 68; // top meta strip + title + padding
  if (title.length > 16) h += 20;
  if (summary && summary.trim()) {
    const lines = Math.min(3, Math.ceil(summary.trim().length / 18));
    h += lines * 18 + 6;
  }
  if (hasFormula) h += 38;
  if (hasPending) h += 26;
  if (hasHiddenChildrenPill) h += 26;
  return Math.max(92, h);
}

interface LayoutNode {
  id: string;
  parentId: string | null;
  title: string;
  summary: string;
  keyFormula?: string;
  nodeKind: NodeKind;
  mastery: Mastery;
  sectionCount: number;
  problemCount: number;
  dueCount: number;
  threadCount: number;
  isRoot: boolean;
  isDimmed: boolean;
  diffState?: 'added' | 'modified' | 'promoted';
  isJustLanded?: boolean;
  justLandedBadge?: string;
  pendingProposals: Proposal[];
  ghostSourceProposal?: Proposal;
  height: number;
  children: LayoutNode[];
  visibleSiblingCount: number;
  hiddenDirectChildCount: number;
  hiddenDescendantCount: number;
}

export interface BuildGraphOptions {
  doc: MindMapDoc;
  collapsed: Set<string>;
  hiddenNodes: Set<string>;
  filter: MasteryFilter;
  showDiffOverlay: boolean;
  showCrossRefs: boolean;
  freshLandingNodeId?: string | null;
  freshLandingBadge?: string;
  dueChecker: (dueCountCheckNodeId: string) => { total: number; due: number };
  callbacks: {
    onToggleCollapse: (nodeId: string) => void;
    onFocusOnlySibling: (nodeId: string) => void;
    onOpenChildrenManager: (parentId: string, rect: DOMRect) => void;
    onAddChild: (parentId: string) => void;
    onCommitRename: (nodeId: string, nextTitle: string) => void;
    onCancelRename: () => void;
    onOpenNote: (nodeId: string) => void;
    onAiResearch: (nodeId: string) => void;
    onReviewProposal: (proposalId: string) => void;
  };
}

export function buildMindMapGraph(opts: BuildGraphOptions): {
  nodes: Node<FlowNodeData>[];
  edges: Edge[];
} {
  const {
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
  } = opts;
  const pending = doc.proposals.filter((p) => p.status === 'pending');

  // Index pending proposals by target node
  const pendingByNode = new Map<string, Proposal[]>();
  const addPending = (nid: string, p: Proposal) => {
    const arr = pendingByNode.get(nid) ?? [];
    arr.push(p);
    pendingByNode.set(nid, arr);
  };

  for (const p of pending) {
    const payload = p.payload as Record<string, string | undefined>;
    if (p.kind === 'upsert_node') {
      if (payload.nodeId) addPending(payload.nodeId, p);
    } else if (p.kind === 'append_note_block' || p.kind === 'attach_problem' || p.kind === 'promote_block') {
      if (payload.nodeId) addPending(payload.nodeId, p);
    } else if (p.kind === 'append_variant' && payload.problemId) {
      const prob = doc.problems.find((pr) => pr.id === payload.problemId);
      if (prob) addPending(prob.nodeId, p);
    }
  }

  const childrenMap = new Map<string | null, MindMapNode[]>();
  for (const n of doc.nodes) {
    const list = childrenMap.get(n.parentId) ?? [];
    list.push(n);
    childrenMap.set(n.parentId, list);
  }

  const countDescendants = (nid: string): number => {
    const kids = childrenMap.get(nid) ?? [];
    let c = kids.length;
    for (const k of kids) c += countDescendants(k.id);
    return c;
  };

  const nodeById = new Map(doc.nodes.map((n) => [n.id, n]));
  const isEffectivelyHidden = (nodeId: string): boolean => {
    const guard = new Set<string>();
    let cur = nodeById.get(nodeId);
    while (cur && !guard.has(cur.id)) {
      guard.add(cur.id);
      if (cur.parentId === null) return false;
      if (hiddenNodes.has(cur.id)) return true;
      cur = nodeById.get(cur.parentId);
    }
    return false;
  };

  const layoutNodeMap = new Map<string, LayoutNode>();

  const makeLayoutNode = (n: MindMapNode): LayoutNode => {
    const mastery = computeNodeMastery(doc, n);
    const { total: problemCount, due: dueCount } = dueChecker(n.id);
    const threadCount = doc.anchoredThreads.filter((t) => t.nodeId === n.id && !t.archived).length;
    const nodePending = pendingByNode.get(n.id) ?? [];
    const hasModifierProposal = nodePending.some(
      (p) => p.kind !== 'promote_block' && !(p.kind === 'upsert_node' && !p.payload.nodeId)
    );
    const directKids = childrenMap.get(n.id) ?? [];
    const hiddenDirectChildCount = directKids.filter((k) => hiddenNodes.has(k.id)).length;
    const siblings = n.parentId ? childrenMap.get(n.parentId) ?? [] : [n];
    const visibleSiblingCount = siblings.filter((s) => !hiddenNodes.has(s.id)).length;

    const ln: LayoutNode = {
      id: n.id,
      parentId: n.parentId,
      title: n.title,
      summary: n.summary,
      keyFormula: n.keyFormula,
      nodeKind: n.nodeKind,
      mastery,
      sectionCount: 1 + n.note.blocks.length,
      problemCount,
      dueCount,
      threadCount,
      isRoot: n.parentId === null,
      isDimmed: filter !== 'all' && mastery !== filter,
      diffState: showDiffOverlay && hasModifierProposal ? 'modified' : undefined,
      pendingProposals: nodePending,
      height: estimateNodeHeight(
        n.title,
        n.summary,
        Boolean(n.keyFormula),
        showDiffOverlay && nodePending.length > 0,
        hiddenDirectChildCount > 0 && !collapsed.has(n.id)
      ),
      children: [],
      visibleSiblingCount,
      hiddenDirectChildCount,
      hiddenDescendantCount: collapsed.has(n.id) ? countDescendants(n.id) : 0,
    };
    layoutNodeMap.set(n.id, ln);
    return ln;
  };

  for (const n of doc.nodes) {
    if (!isEffectivelyHidden(n.id)) {
      makeLayoutNode(n);
    }
  }

  // Attach real children (skipping selectively hidden nodes)
  for (const n of doc.nodes) {
    if (
      n.parentId &&
      layoutNodeMap.has(n.parentId) &&
      layoutNodeMap.has(n.id) &&
      !collapsed.has(n.parentId)
    ) {
      layoutNodeMap.get(n.parentId)!.children.push(layoutNodeMap.get(n.id)!);
    }
  }

  // Inject Ghost Diff nodes for pending new nodes and promoted blocks
  const ghostIds = new Set<string>();
  if (showDiffOverlay) {
    for (const p of pending) {
      const payload = p.payload as Record<string, string | undefined>;
      if (p.kind === 'upsert_node' && !payload.nodeId) {
        const parentId = payload.parentId ?? doc.nodes[0]?.id ?? null;
        if (parentId && layoutNodeMap.has(parentId) && !collapsed.has(parentId)) {
          const gid = `ghost-${p.id}`;
          ghostIds.add(gid);
          const title = payload.title || 'AI 提议新节点';
          const summary = payload.summary || '';
          const gn: LayoutNode = {
            id: gid,
            parentId,
            title,
            summary,
            keyFormula: payload.keyFormula,
            nodeKind: (payload.nodeKind as NodeKind) || 'concept',
            mastery: 'untested',
            sectionCount: 1,
            problemCount: 0,
            dueCount: 0,
            threadCount: 0,
            isRoot: false,
            isDimmed: false,
            diffState: 'added',
            pendingProposals: [p],
            ghostSourceProposal: p,
            height: estimateNodeHeight(title, summary, Boolean(payload.keyFormula), true, false),
            children: [],
            visibleSiblingCount: 1,
            hiddenDirectChildCount: 0,
            hiddenDescendantCount: 0,
          };
          layoutNodeMap.set(gid, gn);
          layoutNodeMap.get(parentId)!.children.push(gn);
        }
      } else if (p.kind === 'promote_block' && payload.nodeId) {
        const parentId = payload.nodeId;
        if (layoutNodeMap.has(parentId) && !collapsed.has(parentId)) {
          const gid = `ghost-${p.id}`;
          ghostIds.add(gid);
          const title = payload.targetTitle || '升格为子节点';
          const summary = payload.targetSummary || '由父节点笔记块升格';
          const gn: LayoutNode = {
            id: gid,
            parentId,
            title,
            summary,
            nodeKind: (payload.nodeKind as NodeKind) || 'notes',
            mastery: 'untested',
            sectionCount: 1,
            problemCount: 0,
            dueCount: 0,
            threadCount: 0,
            isRoot: false,
            isDimmed: false,
            diffState: 'promoted',
            pendingProposals: [p],
            ghostSourceProposal: p,
            height: estimateNodeHeight(title, summary, false, true, false),
            children: [],
            visibleSiblingCount: 1,
            hiddenDirectChildCount: 0,
            hiddenDescendantCount: 0,
          };
          layoutNodeMap.set(gid, gn);
          layoutNodeMap.get(parentId)!.children.push(gn);
        }
      }
    }
  }

  // Recursive horizontal tree layout
  const subtreeHeight = new Map<string, number>();
  const measureSubtree = (ln: LayoutNode): number => {
    if (!ln.children.length) {
      subtreeHeight.set(ln.id, ln.height);
      return ln.height;
    }
    let total = 0;
    ln.children.forEach((c, idx) => {
      total += measureSubtree(c);
      if (idx > 0) total += Y_GAP;
    });
    const h = Math.max(ln.height, total);
    subtreeHeight.set(ln.id, h);
    return h;
  };

  const allLayoutNodes = Array.from(layoutNodeMap.values());
  const explicitRoots = allLayoutNodes.filter((ln) => ln.parentId === null);
  const roots = explicitRoots.length
    ? explicitRoots
    : allLayoutNodes.filter((ln) => !ln.parentId || !layoutNodeMap.has(ln.parentId));
  roots.forEach(measureSubtree);

  const flowNodes: Node<FlowNodeData>[] = [];
  const flowEdges: Edge[] = [];

  const placeTree = (ln: LayoutNode, depth: number, topY: number) => {
    const boxH = subtreeHeight.get(ln.id) ?? ln.height;
    const x = depth * (NODE_WIDTH + X_GAP);
    const y = topY + (boxH - ln.height) / 2;

    const realChildCount = (childrenMap.get(ln.id) ?? []).length;

    flowNodes.push({
      id: ln.id,
      type: 'mindmapNode',
      position: { x, y },
      width: NODE_WIDTH,
      height: ln.height,
      initialWidth: NODE_WIDTH,
      initialHeight: ln.height,
      style: { width: NODE_WIDTH },
      data: {
        nodeId: ln.id,
        title: ln.title,
        summary: ln.summary,
        keyFormula: ln.keyFormula,
        nodeKind: ln.nodeKind,
        mastery: ln.mastery,
        sectionCount: ln.sectionCount,
        problemCount: ln.problemCount,
        dueCount: ln.dueCount,
        threadCount: ln.threadCount,
        childCount: realChildCount,
        visibleSiblingCount: ln.visibleSiblingCount,
        hiddenDirectChildCount: ln.hiddenDirectChildCount,
        hiddenDescendantCount: ln.hiddenDescendantCount,
        isCollapsed: collapsed.has(ln.id),
        isRoot: ln.isRoot,
        isDimmed: ln.isDimmed,
        diffState: ln.diffState,
        isJustLanded: Boolean(freshLandingNodeId && ln.id === freshLandingNodeId),
        justLandedBadge: freshLandingNodeId && ln.id === freshLandingNodeId ? freshLandingBadge : undefined,
        pendingProposals: ln.pendingProposals,
        ghostSourceProposal: ln.ghostSourceProposal,
        ...callbacks,
      },
    });

    if (ln.parentId && layoutNodeMap.has(ln.parentId)) {
      const isGhost = ghostIds.has(ln.id);
      flowEdges.push({
        id: `tree-${ln.parentId}-${ln.id}`,
        source: ln.parentId,
        target: ln.id,
        type: 'smoothstep',
        animated: isGhost,
        style: isGhost
          ? {
              stroke: ln.diffState === 'promoted' ? 'var(--accent)' : 'var(--diff-add)',
              strokeWidth: 2,
              strokeDasharray: '6 4',
            }
          : {
              stroke: 'var(--edge-tree)',
              strokeWidth: 1.75,
            },
      });
    }

    let childTop = topY;
    const childrenTotal =
      ln.children.reduce((acc, c) => acc + (subtreeHeight.get(c.id) ?? c.height), 0) +
      Math.max(0, ln.children.length - 1) * Y_GAP;
    if (childrenTotal < boxH) {
      childTop += (boxH - childrenTotal) / 2;
    }
    for (const child of ln.children) {
      placeTree(child, depth + 1, childTop);
      childTop += (subtreeHeight.get(child.id) ?? child.height) + Y_GAP;
    }
  };

  let rootY = 40;
  for (const r of roots) {
    placeTree(r, 0, rootY);
    rootY += (subtreeHeight.get(r.id) ?? r.height) + 48;
  }

  // Optional cross-reference semantic edges
  if (showCrossRefs) {
    const visibleIds = new Set(flowNodes.map((n) => n.id));
    const xrefs = extractCrossReferences(doc);
    for (const xr of xrefs) {
      if (visibleIds.has(xr.source) && visibleIds.has(xr.target)) {
        flowEdges.push({
          id: xr.id,
          source: xr.source,
          target: xr.target,
          type: 'default',
          style: {
            stroke: 'var(--edge-xref)',
            strokeWidth: 1.5,
            strokeDasharray: '4 4',
            opacity: 0.72,
          },
          label: xr.label ? `§ ${xr.label.slice(0, 14)}` : undefined,
          labelStyle: {
            fill: 'var(--edge-xref)',
            fontSize: 10.5,
            fontWeight: 500,
          },
          labelBgStyle: {
            fill: 'var(--surface)',
            fillOpacity: 0.9,
          },
        });
      }
    }
  }

  return { nodes: flowNodes, edges: flowEdges };
}
