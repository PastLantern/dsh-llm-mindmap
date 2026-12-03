import React, { useMemo, useState, useEffect } from 'react';
import { ArrowRight, Check, CheckCheck, CheckCircle2, Eye, FileText, Inbox, MapPin, Sparkles, X } from 'lucide-react';
import type { MindMapDoc, Proposal } from '../types';
import { PROPOSAL_KIND_LABELS } from '../lib/markdown';
import {
  describeAppliedLanding,
  describePlannedLanding,
  type AppliedLandingTarget,
} from '../lib/proposalLanding';
import { ProposalPreviewBody } from './ProposalPreviewBody';

interface ProposalsViewProps {
  doc: MindMapDoc;
  hosted: boolean;
  selectedProposalId: string | null;
  onSelectProposal: (id: string | null) => void;
  onAcceptProposal: (id: string, edits?: Record<string, unknown>) => Promise<void>;
  onRejectProposal: (id: string) => Promise<void>;
  onAcceptAll: () => Promise<void>;
  onInjectDemoProposals: () => Promise<void>;
  onPreviewInMap: () => void;
  onJumpToLanding: (target: AppliedLandingTarget, badgeText?: string) => void;
}

export const ProposalsView: React.FC<ProposalsViewProps> = ({
  doc,
  hosted,
  selectedProposalId,
  onSelectProposal,
  onAcceptProposal,
  onRejectProposal,
  onAcceptAll,
  onInjectDemoProposals,
  onPreviewInMap,
  onJumpToLanding,
}) => {
  const [statusFilter, setStatusFilter] = useState<'pending' | 'all'>('pending');
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editBody, setEditBody] = useState('');

  const items = useMemo(() => {
    const list =
      statusFilter === 'pending'
        ? doc.proposals.filter((p) => p.status === 'pending')
        : doc.proposals;
    return [...list].reverse();
  }, [doc.proposals, statusFilter]);

  const active: Proposal | undefined = useMemo(
    () => items.find((p) => p.id === selectedProposalId) ?? items[0],
    [items, selectedProposalId]
  );

  useEffect(() => {
    if (!active) return;
    setEditing(false);
    const pl = active.payload as Record<string, string | undefined>;
    setEditTitle(pl.blockTitle || pl.title || pl.targetTitle || pl.variantTitle || '');
    setEditBody(pl.content || pl.summary || pl.targetSummary || pl.canonicalQuestion || '');
  }, [active?.id]);

  const getTitle = (p: Proposal) => {
    const pl = p.payload as Record<string, string | undefined>;
    return pl.blockTitle || pl.title || pl.targetTitle || pl.variantTitle || p.id;
  };

  const buildEdits = (p: Proposal): Record<string, unknown> => {
    if (!editing) return {};
    if (p.kind === 'append_note_block') return { blockTitle: editTitle.trim(), content: editBody };
    if (p.kind === 'upsert_node') return { title: editTitle.trim(), summary: editBody };
    if (p.kind === 'promote_block') return { targetTitle: editTitle.trim(), targetSummary: editBody };
    return {};
  };

  const pendingCount = doc.proposals.filter((p) => p.status === 'pending').length;

  const plannedLanding = useMemo(
    () => (active && active.status === 'pending' ? describePlannedLanding(doc, active) : null),
    [doc, active]
  );

  const appliedLanding = useMemo(
    () => (active && active.status === 'accepted' ? describeAppliedLanding(doc, active) : null),
    [doc, active]
  );

  return (
    <div className="page-container">
      <div className="split-view">
        {/* Left queue */}
        <div className="split-left">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <strong style={{ fontSize: 14 }}>AI 待审与 Diff 队列</strong>
            <div className="seg-group">
              <button
                type="button"
                className={`seg-btn ${statusFilter === 'pending' ? 'active' : ''}`}
                onClick={() => setStatusFilter('pending')}
              >
                待审 ({pendingCount})
              </button>
              <button
                type="button"
                className={`seg-btn ${statusFilter === 'all' ? 'active' : ''}`}
                onClick={() => setStatusFilter('all')}
              >
                全部 ({doc.proposals.length})
              </button>
            </div>
          </div>

          {pendingCount > 0 && (
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" className="btn sm" style={{ flex: 1 }} onClick={onPreviewInMap}>
                <Eye size={13} /> 在导图中看 Diff
              </button>
              <button type="button" className="btn pri sm" style={{ flex: 1 }} onClick={onAcceptAll}>
                <CheckCheck size={13} /> 全部采纳
              </button>
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {items.length === 0 ? (
              <div
                style={{
                  padding: '28px 14px',
                  textAlign: 'center',
                  border: '1px dashed var(--line-2)',
                  borderRadius: 10,
                  background: 'var(--surface-2)',
                }}
              >
                <Inbox size={26} style={{ color: 'var(--ink-3)', margin: '0 auto 8px' }} />
                <div style={{ fontSize: 13, fontWeight: 600 }}>暂无待审提案</div>
                <p style={{ fontSize: 12, color: 'var(--ink-2)', margin: '4px 0 12px' }}>
                  {hosted
                    ? '由 AI 调研、论文拆解或划词「存到导图」生成的修改建议将在此排队审阅。'
                    : '可点此写入一组 AI 调研示例提案（含新建节点、追加笔记与复习卡），体验画布 Diff 审阅。'}
                </p>
                {!hosted && (
                  <button type="button" className="btn pri sm" onClick={onInjectDemoProposals}>
                    <Sparkles size={13} /> 注入示例 AI 调研提案
                  </button>
                )}
              </div>
            ) : (
              items.map((p) => {
                const isSelected = active?.id === p.id;
                const badgeColor =
                  p.status === 'pending'
                    ? 'var(--amber)'
                    : p.status === 'accepted'
                      ? 'var(--diff-add)'
                      : 'var(--ink-3)';
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onSelectProposal(p.id)}
                    style={{
                      textAlign: 'left',
                      padding: '10px 12px',
                      borderRadius: 9,
                      border: `1.5px solid ${isSelected ? 'var(--accent)' : 'var(--line)'}`,
                      background: isSelected ? 'var(--accent-soft)' : 'var(--surface)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <span className="mm-kind-pill">
                        {PROPOSAL_KIND_LABELS[p.kind] || p.kind}
                      </span>
                      <span style={{ fontSize: 11, fontWeight: 600, color: badgeColor }}>
                        {p.status === 'pending' ? '待审' : p.status === 'accepted' ? '已入库' : '已驳回'}
                      </span>
                    </div>
                    <div style={{ fontWeight: 600, fontSize: 13.5, marginTop: 5 }}>
                      {getTitle(p)}
                    </div>
                    <div
                      style={{
                        fontSize: 12,
                        color: 'var(--ink-2)',
                        marginTop: 2,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {p.rationale}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right detail */}
        <div className="split-right">
          {!active ? (
            <div style={{ color: 'var(--ink-3)', textAlign: 'center', marginTop: 60 }}>
              选择左侧一条提案查看详情与渲染预览
            </div>
          ) : (
            <div style={{ maxWidth: 740, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div
                style={{
                  background: 'var(--surface)',
                  border: '1px solid var(--line)',
                  borderRadius: 12,
                  padding: '18px 20px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="sec-num">{PROPOSAL_KIND_LABELS[active.kind] || active.kind}</span>
                    <h2 style={{ margin: 0, fontSize: 18 }}>{getTitle(active)}</h2>
                  </div>

                  {plannedLanding?.targetNodeId && (
                    <button
                      type="button"
                      className="btn xs"
                      onClick={() =>
                        onJumpToLanding({ tab: 'map', nodeId: plannedLanding.targetNodeId })
                      }
                    >
                      查看当前目标节点
                    </button>
                  )}
                </div>

                {/* Plan B: Planned landing preview before approval */}
                {plannedLanding && (
                  <div className="planned-landing-bar">
                    <div className="planned-landing-head">
                      <MapPin size={13} />
                      <span>{plannedLanding.headline}</span>
                    </div>
                    <div className="planned-landing-path">{plannedLanding.path}</div>
                    {plannedLanding.detail && (
                      <div className="planned-landing-detail">{plannedLanding.detail}</div>
                    )}
                  </div>
                )}

                {/* Plan A: Applied landing trace for accepted proposals */}
                {appliedLanding && (
                  <div className="applied-landing-bar">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 13 }}>
                      <CheckCircle2 size={15} style={{ color: 'var(--diff-add)', flex: 'none' }} />
                      <span>
                        <strong>{appliedLanding.summary}</strong>
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn pri xs"
                      onClick={() => onJumpToLanding(appliedLanding.target, appliedLanding.badgeText)}
                    >
                      <span>{appliedLanding.actionLabel}</span>
                      <ArrowRight size={12} />
                    </button>
                  </div>
                )}

                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: 'var(--surface-2)',
                    border: '1px solid var(--line)',
                    fontSize: 13,
                  }}
                >
                  <div>
                    <strong>AI 提案理由：</strong>
                    {active.rationale}
                  </div>
                  {active.sourceExcerpt && (
                    <div style={{ marginTop: 6, color: 'var(--ink-2)', display: 'flex', alignItems: 'center', gap: 5 }}>
                      <FileText size={13} />
                      <span>溯源出处：{active.sourceExcerpt}</span>
                    </div>
                  )}
                </div>

                <div>
                  {editing ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <input
                        className="field-in"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        placeholder="修改标题"
                      />
                      <textarea
                        className="field-in"
                        rows={8}
                        value={editBody}
                        onChange={(e) => setEditBody(e.target.value)}
                      />
                    </div>
                  ) : (
                    <div
                      style={{
                        padding: 14,
                        borderRadius: 9,
                        border: '1px solid var(--line)',
                        background: 'var(--surface-2)',
                      }}
                    >
                      <ProposalPreviewBody
                        doc={doc}
                        proposal={active}
                        contextNodeId={plannedLanding?.targetNodeId ?? appliedLanding?.target.nodeId}
                      />
                    </div>
                  )}
                </div>

                {active.status === 'pending' && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                    }}
                  >
                    {['append_note_block', 'upsert_node', 'promote_block'].includes(active.kind) ? (
                      <button
                        type="button"
                        className="btn sm"
                        onClick={() => setEditing((v) => !v)}
                      >
                        {editing ? '取消修改' : '入库前微调'}
                      </button>
                    ) : (
                      <span />
                    )}

                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className="btn danger sm"
                        onClick={() => onRejectProposal(active.id)}
                      >
                        <X size={13} /> 驳回
                      </button>
                      <button
                        type="button"
                        className="btn pri sm"
                        onClick={() => onAcceptProposal(active.id, buildEdits(active))}
                      >
                        <Check size={13} /> 确认入库
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
