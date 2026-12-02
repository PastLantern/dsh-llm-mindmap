import React from 'react';
import type { MindMapDoc, Proposal } from '../types';
import { MarkdownContent } from './MarkdownContent';

interface ProposalPreviewBodyProps {
  doc: MindMapDoc;
  proposal: Proposal;
  contextNodeId?: string;
}

export const ProposalPreviewBody: React.FC<ProposalPreviewBodyProps> = ({
  doc,
  proposal,
  contextNodeId,
}) => {
  const pl = proposal.payload as Record<string, unknown>;

  if (proposal.kind === 'append_variant') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent)', marginBottom: 4 }}>
            追问变式
          </div>
          <MarkdownContent source={String(pl.prompt ?? '')} doc={doc} contextNodeId={contextNodeId} />
        </div>
        {typeof pl.keyDiff === 'string' && pl.keyDiff && (
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-2)', marginBottom: 4 }}>
              关键变化
            </div>
            <MarkdownContent source={pl.keyDiff} doc={doc} contextNodeId={contextNodeId} />
          </div>
        )}
        {typeof pl.answerNotes === 'string' && pl.answerNotes && (
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-2)', marginBottom: 4 }}>
              参考解析
            </div>
            <MarkdownContent source={pl.answerNotes} doc={doc} contextNodeId={contextNodeId} />
          </div>
        )}
      </div>
    );
  }

  if (proposal.kind === 'attach_problem') {
    const cues = Array.isArray(pl.triggerCues) ? (pl.triggerCues as string[]) : [];
    const steps = Array.isArray(pl.solutionSteps) ? (pl.solutionSteps as string[]) : [];
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {cues.length > 0 && (
          <div>
            <strong style={{ fontSize: 12.5 }}>题眼 / 触发条件：</strong>
            <ul style={{ margin: '4px 0 0', paddingLeft: 18, fontSize: 13 }}>
              {cues.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          </div>
        )}
        {typeof pl.canonicalQuestion === 'string' && (
          <div>
            <strong style={{ fontSize: 12.5 }}>典型考问：</strong>
            <MarkdownContent source={pl.canonicalQuestion} doc={doc} contextNodeId={contextNodeId} />
          </div>
        )}
        {steps.length > 0 && (
          <div>
            <strong style={{ fontSize: 12.5 }}>破题步骤：</strong>
            <ol style={{ margin: '4px 0 0', paddingLeft: 18, fontSize: 13 }}>
              {steps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
          </div>
        )}
        {typeof pl.canonicalAnswer === 'string' && (
          <div>
            <strong style={{ fontSize: 12.5 }}>参考回答：</strong>
            <MarkdownContent source={pl.canonicalAnswer} doc={doc} contextNodeId={contextNodeId} />
          </div>
        )}
      </div>
    );
  }

  const previewText =
    (pl.content as string) ||
    (pl.summary as string) ||
    (pl.targetSummary as string) ||
    '';

  return (
    <>
      {typeof pl.keyFormula === 'string' && pl.keyFormula && (
        <div style={{ marginBottom: 8 }}>
          <strong style={{ fontSize: 12.5 }}>核心公式：</strong>
          <MarkdownContent source={`$$${pl.keyFormula}$$`} doc={doc} contextNodeId={contextNodeId} />
        </div>
      )}
      <MarkdownContent source={previewText} doc={doc} contextNodeId={contextNodeId} />
    </>
  );
};
