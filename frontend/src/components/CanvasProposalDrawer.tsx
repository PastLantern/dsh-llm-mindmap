import React, { useEffect, useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, ExternalLink, FileText, MapPin, Sparkles, X } from 'lucide-react';
import type { MindMapDoc, Proposal } from '../types';
import { PROPOSAL_KIND_LABELS } from '../lib/markdown';
import { describePlannedLanding } from '../lib/proposalLanding';
import { ProposalPreviewBody } from './ProposalPreviewBody';

interface CanvasProposalDrawerProps {
  doc: MindMapDoc;
  proposal: Proposal;
  isNarrow: boolean;
  onClose: () => void;
  onSelectProposal: (id: string) => void;
  onAccept: (id: string, edits?: Record<string, unknown>) => Promise<void>;
  onReject: (id: string) => Promise<void>;
  onOpenFullProposals: (id: string) => void;
}

export const CanvasProposalDrawer: React.FC<CanvasProposalDrawerProps> = ({
  doc,
  proposal,
  isNarrow,
  onClose,
  onSelectProposal,
  onAccept,
  onReject,
  onOpenFullProposals,
}) => {
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editBody, setEditBody] = useState('');
  const [busy, setBusy] = useState(false);

  const pendingList = useMemo(
    () => doc.proposals.filter((p) => p.status === 'pending'),
    [doc.proposals]
  );
  const curIdx = pendingList.findIndex((p) => p.id === proposal.id);
  const planned = useMemo(() => describePlannedLanding(doc, proposal), [doc, proposal]);

  useEffect(() => {
    setEditing(false);
    const pl = proposal.payload as Record<string, string | undefined>;
    setEditTitle(pl.blockTitle || pl.title || pl.targetTitle || pl.variantTitle || '');
    setEditBody(pl.content || pl.summary || pl.targetSummary || '');
  }, [proposal.id]);

  const pl = proposal.payload as Record<string, string | undefined>;
  const title = pl.blockTitle || pl.title || pl.targetTitle || pl.variantTitle || proposal.id;
  const editable = ['append_note_block', 'upsert_node', 'promote_block'].includes(proposal.kind);

  const buildEdits = (): Record<string, unknown> => {
    if (!editing) return {};
    if (proposal.kind === 'append_note_block') return { blockTitle: editTitle.trim(), content: editBody };
    if (proposal.kind === 'upsert_node') return { title: editTitle.trim(), summary: editBody };
    if (proposal.kind === 'promote_block') return { targetTitle: editTitle.trim(), targetSummary: editBody };
    return {};
  };

  return (
    <aside
      className={`canvas-review-drawer ${isNarrow ? 'narrow' : ''}`}
      aria-label="画布原地审阅"
    >
      <div className="canvas-review-head">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Sparkles size={14} style={{ color: 'var(--accent)' }} />
            <strong style={{ fontSize: 13.5 }}>画布原地审阅</strong>
            {pendingList.length > 1 && curIdx >= 0 && (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2, marginLeft: 4 }}>
                <button
                  type="button"
                  className="icon-btn sm"
                  disabled={curIdx <= 0}
                  onClick={() => onSelectProposal(pendingList[curIdx - 1].id)}
                  title="上一条待审"
                >
                  <ChevronLeft size={13} />
                </button>
                <span style={{ fontSize: 11.5, fontFamily: 'var(--font-mono)', color: 'var(--ink-3)' }}>
                  {curIdx + 1}/{pendingList.length}
                </span>
                <button
                  type="button"
                  className="icon-btn sm"
                  disabled={curIdx >= pendingList.length - 1}
                  onClick={() => onSelectProposal(pendingList[curIdx + 1].id)}
                  title="下一条待审"
                >
                  <ChevronRight size={13} />
                </button>
              </div>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <button
              type="button"
              className="btn xs ghost"
              onClick={() => onOpenFullProposals(proposal.id)}
              title="在完整待审工作台打开"
            >
              <ExternalLink size={12} /> 完整工作台
            </button>
            <button type="button" className="icon-btn sm" onClick={onClose} title="关闭审阅面板">
              <X size={15} />
            </button>
          </div>
        </div>

        <div style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
          <span className="sec-num">{PROPOSAL_KIND_LABELS[proposal.kind] || proposal.kind}</span>
          <strong style={{ fontSize: 15, lineHeight: 1.35 }}>{title}</strong>
        </div>
      </div>

      <div className="canvas-review-body">
        {/* Planned Landing Banner (Plan B) */}
        <div className="planned-landing-bar">
          <div className="planned-landing-head">
            <MapPin size={13} />
            <span>{planned.headline}</span>
          </div>
          <div className="planned-landing-path">{planned.path}</div>
          {planned.detail && <div className="planned-landing-detail">{planned.detail}</div>}
        </div>

        {/* Rationale & Source */}
        <div
          style={{
            padding: '10px 12px',
            borderRadius: 9,
            background: 'var(--surface-2)',
            border: '1px solid var(--line)',
            fontSize: 12.5,
          }}
        >
          <div>
            <strong>AI 提案理由：</strong>
            {proposal.rationale}
          </div>
          {proposal.sourceExcerpt && (
            <div style={{ marginTop: 5, color: 'var(--ink-2)', display: 'flex', alignItems: 'center', gap: 5 }}>
              <FileText size={12} />
              <span>出处：{proposal.sourceExcerpt}</span>
            </div>
          )}
        </div>

        {/* Content Preview / Edit */}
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
              padding: 12,
              borderRadius: 9,
              border: '1px solid var(--line)',
              background: 'var(--surface-2)',
            }}
          >
            <ProposalPreviewBody
              doc={doc}
              proposal={proposal}
              contextNodeId={planned.targetNodeId}
            />
          </div>
        )}
      </div>

      <div className="canvas-review-foot">
        {editable ? (
          <button type="button" className="btn sm" onClick={() => setEditing((v) => !v)}>
            {editing ? '取消微调' : '入库前微调'}
          </button>
        ) : (
          <span />
        )}
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            className="btn danger sm"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onReject(proposal.id);
              } finally {
                setBusy(false);
              }
            }}
          >
            <X size={13} /> 驳回
          </button>
          <button
            type="button"
            className="btn pri sm"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onAccept(proposal.id, buildEdits());
              } finally {
                setBusy(false);
              }
            }}
          >
            <Check size={13} /> {busy ? '入库中...' : '确认入库'}
          </button>
        </div>
      </div>
    </aside>
  );
};
