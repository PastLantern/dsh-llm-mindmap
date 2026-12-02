import React, { useMemo } from 'react';
import { Handle, Position, type NodeProps, type Node } from '@xyflow/react';
import {
  BookText,
  Compass,
  FileText,
  FolderGit2,
  GitBranch,
  Lightbulb,
  MessageSquare,
  Plus,
  Sparkles,
  BookOpen,
} from 'lucide-react';
import type { FlowNodeData } from '../lib/layout';
import { NODE_KIND_LABELS, renderInlineFormulaHtml } from '../lib/markdown';
import type { NodeKind } from '../types';

const KIND_ICON_MAP: Record<NodeKind, React.FC<{ size?: number }>> = {
  concept: Lightbulb,
  notes: FileText,
  paper: BookText,
  repo: FolderGit2,
  hub: Compass,
};

export const MindMapNodeCard: React.FC<NodeProps<Node<FlowNodeData>>> = ({ data, selected }) => {
  const KindIcon = KIND_ICON_MAP[data.nodeKind] ?? Lightbulb;

  const formulaHtml = useMemo(() => {
    if (!data.keyFormula) return '';
    return renderInlineFormulaHtml(data.keyFormula);
  }, [data.keyFormula]);

  const isGhost = Boolean(data.ghostSourceProposal);

  const classes = [
    'mm-node',
    selected ? 'selected' : '',
    data.isRoot ? 'is-root' : '',
    data.isDimmed ? 'dimmed' : '',
    data.diffState === 'added' ? 'diff-added' : '',
    data.diffState === 'promoted' ? 'diff-promoted' : '',
    data.diffState === 'modified' ? 'diff-modified' : '',
    data.isJustLanded ? 'just-landed' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={classes}>
      {data.isJustLanded && (
        <span className="landing-badge">
          <Sparkles size={10} /> {data.justLandedBadge || '刚入库'}
        </span>
      )}
      {!data.isRoot && (
        <Handle
          type="target"
          position={Position.Left}
          style={{
            width: 8,
            height: 8,
            background: 'var(--surface)',
            border: '2px solid var(--edge-tree)',
          }}
        />
      )}

      {!isGhost && (
        <div className="mm-hover-actions" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="mm-action-chip"
            title="打开右侧活笔记"
            onClick={() => data.onOpenNote(data.nodeId)}
          >
            <BookOpen size={11} /> 笔记
          </button>
          <button
            type="button"
            className="mm-action-chip"
            title="添加子节点 (Tab)"
            onClick={() => data.onAddChild(data.nodeId)}
          >
            <Plus size={11} /> 子节点
          </button>
          <button
            type="button"
            className="mm-action-chip ai"
            title="让 AI 调研扩展此节点"
            onClick={() => data.onAiResearch(data.nodeId)}
          >
            <Sparkles size={11} /> AI 扩写
          </button>
        </div>
      )}

      <div className="mm-node-head">
        <span className="mm-kind-pill">
          <KindIcon size={11} />
          <span>{NODE_KIND_LABELS[data.nodeKind]}</span>
        </span>

        <div className="mm-node-badges">
          <span className="mm-badge-item" title="笔记小节数">
            §{data.sectionCount}
          </span>
          {data.problemCount > 0 && (
            <span
              className={`mm-badge-item ${data.dueCount > 0 ? 'due' : ''}`}
              title={data.dueCount > 0 ? `${data.dueCount} 张到期复习` : `${data.problemCount} 张复习卡`}
            >
              卡{data.problemCount}
              {data.dueCount > 0 ? `(${data.dueCount})` : ''}
            </span>
          )}
          {data.threadCount > 0 && (
            <span className="mm-badge-item" title={`${data.threadCount} 条隔离追问讨论`}>
              <MessageSquare size={10} />
              {data.threadCount}
            </span>
          )}
          <span className={`mm-mastery-dot ${data.mastery}`} title={`掌握度：${data.mastery}`} />
        </div>
      </div>

      <h3 className="mm-node-title">{data.title}</h3>
      {data.summary && <p className="mm-node-summary">{data.summary}</p>}

      {data.keyFormula && (
        <div
          className="mm-node-formula"
          title={data.keyFormula}
          dangerouslySetInnerHTML={{ __html: formulaHtml }}
        />
      )}

      {data.diffState && (
        <div
          className={`mm-diff-banner ${data.diffState}`}
          onClick={(e) => {
            e.stopPropagation();
            const first = data.pendingProposals[0];
            if (first) data.onReviewProposal(first.id);
          }}
        >
          <span>
            {data.diffState === 'added'
              ? '+ AI 提议新建节点'
              : data.diffState === 'promoted'
                ? '↗ 提议升格为子节点'
                : `~ ${data.pendingProposals.length} 项待审更新`}
          </span>
          <span style={{ textDecoration: 'underline' }}>审阅</span>
        </div>
      )}

      {!isGhost && (data.childCount > 0 || data.isCollapsed) && (
        <button
          type="button"
          className="mm-collapse-btn"
          title={data.isCollapsed ? `展开 ${data.hiddenDescendantCount} 个子节点` : '折叠子树'}
          onClick={(e) => {
            e.stopPropagation();
            data.onToggleCollapse(data.nodeId);
          }}
        >
          {data.isCollapsed ? `+${data.hiddenDescendantCount}` : <GitBranch size={11} />}
        </button>
      )}

      <Handle
        type="source"
        position={Position.Right}
        style={{
          width: 8,
          height: 8,
          background: 'var(--surface)',
          border: '2px solid var(--edge-tree)',
          opacity: data.childCount > 0 || data.pendingProposals.length > 0 ? 1 : 0,
        }}
      />
    </div>
  );
};
