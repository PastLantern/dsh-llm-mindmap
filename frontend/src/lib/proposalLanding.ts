import type { MindMapDoc, MindMapNode, Proposal } from '../types';
import { getNodeSections } from './markdown';

export function getNodeAncestors(doc: MindMapDoc, nodeId: string): MindMapNode[] {
  const chain: MindMapNode[] = [];
  let cur = doc.nodes.find((n) => n.id === nodeId);
  const guard = new Set<string>();
  while (cur && !guard.has(cur.id)) {
    guard.add(cur.id);
    chain.unshift(cur);
    cur = cur.parentId ? doc.nodes.find((n) => n.id === cur!.parentId) : undefined;
  }
  return chain;
}

export function getNodePath(doc: MindMapDoc, nodeId: string): string {
  const chain = getNodeAncestors(doc, nodeId);
  return chain.map((n) => n.title).join(' / ');
}

export interface PlannedLandingInfo {
  headline: string;
  path: string;
  detail: string;
  targetNodeId?: string;
}

export function describePlannedLanding(doc: MindMapDoc, p: Proposal): PlannedLandingInfo {
  const pl = p.payload as Record<string, string | undefined>;

  if (p.kind === 'upsert_node') {
    if (pl.nodeId) {
      const existing = doc.nodes.find((n) => n.id === pl.nodeId);
      const path = existing ? getNodePath(doc, existing.id) : pl.nodeId;
      return {
        headline: '将更新已有节点',
        path,
        detail: `覆盖/更新「${pl.title || existing?.title || '目标节点'}」的标题、摘要或核心公式`,
        targetNodeId: existing?.id,
      };
    }
    const parentId = pl.parentId ?? doc.nodes[0]?.id;
    const parentPath = parentId ? getNodePath(doc, parentId) : '根节点';
    return {
      headline: '将挂载为新子节点',
      path: `${parentPath} / ➕ ${pl.title || '新节点'}`,
      detail: pl.insertParentRef
        ? '同时在父节点正文末尾保留单源引用卡片'
        : '挂载在该父节点下成为独立知识节点',
      targetNodeId: parentId,
    };
  }

  if (p.kind === 'append_note_block') {
    const node = pl.nodeId ? doc.nodes.find((n) => n.id === pl.nodeId) : undefined;
    const path = node ? getNodePath(doc, node.id) : pl.nodeId || '目标节点';
    if (!node) {
      return { headline: '将追加笔记小节', path, detail: `新增小节「${pl.blockTitle || ''}」` };
    }
    const sections = getNodeSections(doc, node);
    let insertNum = sections.length + 1;
    let positionHint = `追加到末尾（成为第 §${insertNum} 节）`;
    if (pl.afterBlockId) {
      if (pl.afterBlockId === 'overview') {
        insertNum = 2;
        positionHint = '插入到第 §2 节（紧跟 §1 核心框架之后）';
      } else {
        const afterSec = sections.find((s) => s.key === pl.afterBlockId);
        if (afterSec) {
          insertNum = afterSec.num + 1;
          positionHint = `插入到第 §${insertNum} 节（紧跟 §${afterSec.num} ${afterSec.title} 之后）`;
        }
      }
    }
    return {
      headline: `将写入活笔记第 §${insertNum} 节`,
      path: `${path} → §${insertNum} ${pl.blockTitle || '新小节'}`,
      detail: positionHint,
      targetNodeId: node.id,
    };
  }

  if (p.kind === 'promote_block') {
    const node = pl.nodeId ? doc.nodes.find((n) => n.id === pl.nodeId) : undefined;
    const parentPath = node ? getNodePath(doc, node.id) : pl.nodeId || '父节点';
    const sec = node && pl.blockId ? getNodeSections(doc, node).find((s) => s.key === pl.blockId) : undefined;
    const newTitle = pl.targetTitle || sec?.title || '新子节点';
    return {
      headline: '将升格为独立子节点',
      path: `${parentPath} / 🌱 ${newTitle}`,
      detail: sec
        ? `原 §${sec.num}「${sec.title}」将独立成子导图节点，原位置保留实时同步引用卡片并迁移批注`
        : '原位置保留实时同步引用卡片并迁移批注',
      targetNodeId: node?.id,
    };
  }

  if (p.kind === 'attach_problem') {
    const node = pl.nodeId ? doc.nodes.find((n) => n.id === pl.nodeId) : undefined;
    const path = node ? getNodePath(doc, node.id) : pl.nodeId || '目标节点';
    const cardName = doc.template.cardName || '复习卡';
    return {
      headline: `将加入节点配套${cardName}`,
      path: `${path} → 🃏 ${pl.title || '新卡片'}`,
      detail: `可在「${cardName}复习」和该节点笔记底部直接练习`,
      targetNodeId: node?.id,
    };
  }

  if (p.kind === 'append_variant') {
    const prob = pl.problemId ? doc.problems.find((pr) => pr.id === pl.problemId) : undefined;
    const node = prob ? doc.nodes.find((n) => n.id === prob.nodeId) : undefined;
    const path = node ? getNodePath(doc, node.id) : '所属节点';
    return {
      headline: '将追加题卡变式追问',
      path: `${path} → ${prob?.title || '目标卡片'} / ${pl.variantTitle || '新变式'}`,
      detail: prob ? `将追加为第 ${prob.variants.length + 1} 条变式` : '追加到目标复习卡',
      targetNodeId: node?.id,
    };
  }

  return { headline: '待审变更', path: '当前知识库', detail: '' };
}

export interface AppliedLandingTarget {
  tab: 'map' | 'review';
  nodeId?: string;
  blockId?: string;
  problemId?: string;
}

export interface AppliedLandingInfo {
  summary: string;
  toastMessage: string;
  actionLabel: string;
  badgeText: string;
  target: AppliedLandingTarget;
}

export function describeAppliedLanding(doc: MindMapDoc, p: Proposal): AppliedLandingInfo {
  const pl = p.payload as Record<string, string | undefined>;
  const at = p.appliedTarget;

  if (p.kind === 'upsert_node') {
    const targetId = at?.nodeId ?? pl.nodeId ?? doc.nodes.find((n) => n.title === pl.title && n.parentId === (pl.parentId ?? doc.nodes[0]?.id))?.id;
    const node = targetId ? doc.nodes.find((n) => n.id === targetId) : undefined;
    const path = node ? getNodePath(doc, node.id) : pl.title || '节点';
    const isNew = at?.isNew ?? !pl.nodeId;
    return {
      summary: `${isNew ? '已新增节点' : '已更新节点'}：${path}`,
      toastMessage: `已入库 → ${path}`,
      actionLabel: '在导图定位',
      badgeText: isNew ? '刚新增入库' : '刚更新入库',
      target: { tab: 'map', nodeId: node?.id },
    };
  }

  if (p.kind === 'append_note_block') {
    const nodeId = at?.nodeId ?? pl.nodeId;
    const node = nodeId ? doc.nodes.find((n) => n.id === nodeId) : undefined;
    const blockId =
      at?.blockId ??
      node?.note.blocks.find((b) => b.kind !== 'subnode_ref' && b.title === pl.blockTitle)?.id;
    const sec = node && blockId ? getNodeSections(doc, node).find((s) => s.key === blockId) : undefined;
    const secStr = sec ? `第 §${sec.num} 节` : '笔记新小节';
    const titleStr = node ? `${node.title} · ${secStr}` : secStr;
    return {
      summary: `已追加至「${getNodePath(doc, node?.id || '') || node?.title || '节点'}」${secStr}（${pl.blockTitle || ''}）`,
      toastMessage: `已追加至「${titleStr}」`,
      actionLabel: `定位 ${sec ? `§${sec.num}` : '该小节'}`,
      badgeText: '刚追加小节',
      target: { tab: 'map', nodeId: node?.id, blockId },
    };
  }

  if (p.kind === 'promote_block') {
    const nodeId = at?.nodeId ?? doc.nodes.find((n) => n.parentId === pl.nodeId && n.title === (pl.targetTitle || n.title))?.id;
    const node = nodeId ? doc.nodes.find((n) => n.id === nodeId) : undefined;
    const path = node ? getNodePath(doc, node.id) : pl.targetTitle || '新子节点';
    return {
      summary: `已升格为子节点：${path}（原位置保留同步引用）`,
      toastMessage: `已升格为子节点 → ${path}`,
      actionLabel: '定位新节点',
      badgeText: '刚升格成节点',
      target: { tab: 'map', nodeId: node?.id },
    };
  }

  if (p.kind === 'attach_problem') {
    const nodeId = at?.nodeId ?? pl.nodeId;
    const probId =
      at?.problemId ??
      doc.problems.find((pr) => pr.nodeId === nodeId && pr.title === pl.title)?.id;
    const node = nodeId ? doc.nodes.find((n) => n.id === nodeId) : undefined;
    const cardName = doc.template.cardName || '复习卡';
    return {
      summary: `已为「${node?.title || '节点'}」新增${cardName}：${pl.title || ''}`,
      toastMessage: `已加入「${node?.title || '节点'}」${cardName}`,
      actionLabel: '去练这题',
      badgeText: '刚入库卡片',
      target: { tab: 'review', nodeId: node?.id, problemId: probId },
    };
  }

  if (p.kind === 'append_variant') {
    const probId = at?.problemId ?? pl.problemId;
    const prob = probId ? doc.problems.find((pr) => pr.id === probId) : undefined;
    const node = prob ? doc.nodes.find((n) => n.id === prob.nodeId) : undefined;
    return {
      summary: `已为题卡「${prob?.title || ''}」追加变式：${pl.variantTitle || ''}`,
      toastMessage: `已追加变式至「${node?.title || prob?.title || '复习卡'}」`,
      actionLabel: '查看题卡',
      badgeText: '刚追加变式',
      target: { tab: 'review', nodeId: node?.id, problemId: prob?.id },
    };
  }

  return {
    summary: '已采纳并写入知识库',
    toastMessage: '已采纳并同步写入 Markdown',
    actionLabel: '回到导图',
    badgeText: '刚入库',
    target: { tab: 'map' },
  };
}
