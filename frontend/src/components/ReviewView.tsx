import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, CheckCircle2, ChevronDown, ChevronRight, MessageSquare, RotateCcw, Sparkles } from 'lucide-react';
import type { MindMapDoc, ProblemCard } from '../types';
import { dueDays, MASTERY_LABELS, PROBLEM_TYPE_LABELS } from '../lib/markdown';
import { MarkdownContent } from './MarkdownContent';

interface ReviewViewProps {
  doc: MindMapDoc;
  initialProblemId: string | null;
  justLandedProblemId?: string | null;
  onRateProblem: (problemId: string, rating: 'again' | 'hard' | 'good') => Promise<void>;
  onJumpToNode: (nodeId: string) => void;
  onAskProblem: (problem: ProblemCard) => void;
}

export const ReviewView: React.FC<ReviewViewProps> = ({
  doc,
  initialProblemId,
  justLandedProblemId,
  onRateProblem,
  onJumpToNode,
  onAskProblem,
}) => {
  const [scope, setScope] = useState<'due' | 'all'>('due');
  const [activeId, setActiveId] = useState<string | null>(initialProblemId);
  const [revealed, setRevealed] = useState(false);
  const [showVariants, setShowVariants] = useState(false);

  useEffect(() => {
    if (initialProblemId) {
      setScope('all');
      setActiveId(initialProblemId);
      setRevealed(false);
    }
  }, [initialProblemId]);

  const stats = useMemo(() => {
    const total = doc.problems.length;
    const due = doc.problems.filter((p) => dueDays(p) <= 0).length;
    const mastered = doc.problems.filter((p) => p.mastery === 'mastered').length;
    const weak = doc.problems.filter((p) => p.mastery === 'weak').length;
    return { total, due, mastered, weak };
  }, [doc.problems]);

  const queue = useMemo(() => {
    const sorted = [...doc.problems].sort((a, b) => dueDays(a) - dueDays(b));
    return scope === 'due' ? sorted.filter((p) => dueDays(p) <= 0) : sorted;
  }, [doc.problems, scope]);

  const current: ProblemCard | undefined = useMemo(
    () => queue.find((p) => p.id === activeId) ?? queue[0],
    [queue, activeId]
  );

  const parentNode = current ? doc.nodes.find((n) => n.id === current.nodeId) : undefined;

  const rate = async (rating: 'again' | 'hard' | 'good') => {
    if (!current) return;
    const curIdx = queue.findIndex((p) => p.id === current.id);
    const nextCandidate = queue[curIdx + 1]?.id ?? queue[0]?.id ?? null;
    await onRateProblem(current.id, rating);
    setRevealed(false);
    setShowVariants(false);
    setActiveId(nextCandidate === current.id ? null : nextCandidate);
  };

  return (
    <div className="review-stage">
      {/* Top Progress Strip */}
      <div
        style={{
          width: '100%',
          maxWidth: 720,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <BookOpen size={17} style={{ color: 'var(--accent)' }} />
          <div>
            <strong style={{ fontSize: 15 }}>
              {doc.template.cardName || '复习卡'}主动回忆
            </strong>
            <div style={{ fontSize: 12, color: 'var(--ink-2)' }}>
              今日到期 {stats.due} 张 · 已掌握 {stats.mastered}/{stats.total} · 待攻克 {stats.weak}
            </div>
          </div>
        </div>

        <div className="seg-group">
          <button
            type="button"
            className={`seg-btn ${scope === 'due' ? 'active' : ''}`}
            onClick={() => {
              setScope('due');
              setRevealed(false);
            }}
          >
            今日到期 ({stats.due})
          </button>
          <button
            type="button"
            className={`seg-btn ${scope === 'all' ? 'active' : ''}`}
            onClick={() => {
              setScope('all');
              setRevealed(false);
            }}
          >
            全部卡片 ({stats.total})
          </button>
        </div>
      </div>

      {/* Main Flashcard */}
      {!current ? (
        <div className="review-card" style={{ textAlign: 'center', padding: '44px 28px' }}>
          <CheckCircle2 size={38} style={{ color: 'var(--m-mastered)', margin: '0 auto 10px' }} />
          <h3 style={{ margin: '0 0 6px' }}>今日到期卡片已全部复习完毕</h3>
          <p style={{ color: 'var(--ink-2)', fontSize: 13.5, margin: '0 0 16px' }}>
            可以切换到「全部卡片」巩固其他知识点，或者回到导图继续阅读笔记。
          </p>
          <button type="button" className="btn pri" onClick={() => setScope('all')}>
            浏览全部卡片 ({stats.total})
          </button>
        </div>
      ) : (
        <div className="review-card">
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              marginBottom: 12,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className={`mm-mastery-dot ${current.mastery}`} />
              <span className="mm-kind-pill">
                {PROBLEM_TYPE_LABELS[current.problemType] || current.problemType}
              </span>
              {justLandedProblemId === current.id && (
                <span className="landing-inline-pill">
                  <Sparkles size={10} /> 刚入库
                </span>
              )}
              <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>
                {MASTERY_LABELS[current.mastery]}
                {current.due ? ` · 下次 ${current.due}` : ''}
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="btn xs"
                onClick={() => onAskProblem(current)}
                title="针对这道题卡开启隔离考问对话"
              >
                <MessageSquare size={12} style={{ color: 'var(--amber)' }} />
                <span>隔离追问此题</span>
              </button>
              {parentNode && (
                <button
                  type="button"
                  className="btn xs"
                  onClick={() => onJumpToNode(parentNode.id)}
                >
                  所属节点：{parentNode.title}
                </button>
              )}
            </div>
          </div>

          <h2 style={{ margin: '0 0 12px', fontSize: 18 }}>{current.title}</h2>

          {current.triggerCues.length > 0 && (
            <div
              style={{
                padding: '10px 14px',
                borderRadius: 10,
                background: 'var(--surface-2)',
                border: '1px solid var(--line)',
                marginBottom: 14,
              }}
            >
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-2)', marginBottom: 4 }}>
                题眼 / 触发条件
              </div>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13.5 }}>
                {current.triggerCues.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </div>
          )}

          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-2)', marginBottom: 6 }}>
              典型考问
            </div>
            <MarkdownContent source={current.canonicalQuestion} doc={doc} contextNodeId={current.nodeId} />
          </div>

          {!revealed ? (
            <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 10 }}>
              <button
                type="button"
                className="btn pri"
                style={{ height: 38, padding: '0 22px', fontSize: 14 }}
                onClick={() => setRevealed(true)}
              >
                先回忆一遍，再点击核对答案
              </button>
            </div>
          ) : (
            <div style={{ borderTop: '1px solid var(--line)', paddingTop: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
              {current.solutionSteps.length > 0 && (
                <div>
                  <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent)', marginBottom: 6 }}>
                    破题步骤 / 核心公式
                  </div>
                  <ol style={{ margin: 0, paddingLeft: 20, fontSize: 13.5 }}>
                    {current.solutionSteps.map((st, i) => (
                      <li key={i} style={{ marginBottom: 4 }}>
                        {st}
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: 10,
                  background: 'var(--surface-2)',
                  border: '1px solid var(--line)',
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-2)', marginBottom: 6 }}>
                  参考回答
                </div>
                <MarkdownContent source={current.canonicalAnswer} doc={doc} contextNodeId={current.nodeId} />
              </div>

              {Object.entries(current.customFields || {}).map(([k, val]) => {
                const dim = doc.template.cardDimensions.find((d) => d.key === k);
                const content = Array.isArray(val) ? val.map((x) => `- ${x}`).join('\n') : String(val);
                if (!content.trim()) return null;
                return (
                  <div key={k}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-2)', marginBottom: 4 }}>
                      {dim ? `${dim.icon} ${dim.title}` : k}
                    </div>
                    <MarkdownContent source={content} doc={doc} contextNodeId={current.nodeId} />
                  </div>
                );
              })}

              {current.variants.length > 0 && (
                <div>
                  <button
                    type="button"
                    className="btn xs"
                    onClick={() => setShowVariants((v) => !v)}
                  >
                    {showVariants ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    <span>变式与连环追问（{current.variants.length}）</span>
                  </button>
                  {showVariants && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
                      {current.variants.map((v) => (
                        <div
                          key={v.id}
                          style={{
                            padding: '10px 12px',
                            borderRadius: 8,
                            border: '1px solid var(--line)',
                            background: 'var(--surface-2)',
                            fontSize: 13,
                          }}
                        >
                          <strong>{v.title}</strong>
                          <div style={{ marginTop: 4 }}>{v.prompt}</div>
                          <div style={{ marginTop: 4, color: 'var(--ink-2)', fontSize: 12.5 }}>
                            <strong>关键变化：</strong>
                            {v.keyDiff}
                          </div>
                          <div style={{ marginTop: 2, color: 'var(--ink-2)', fontSize: 12.5 }}>
                            <strong>解析：</strong>
                            {v.answerNotes}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Rating Buttons */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, paddingTop: 6 }}>
                <button
                  type="button"
                  className="btn danger"
                  style={{ height: 38 }}
                  onClick={() => void rate('again')}
                >
                  <RotateCcw size={13} /> 1 · 没想起（明天）
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ height: 38, borderColor: 'var(--amber-line)', color: 'var(--amber)' }}
                  onClick={() => void rate('hard')}
                >
                  2 · 需提示（3天后）
                </button>
                <button
                  type="button"
                  className="btn pri"
                  style={{ height: 38 }}
                  onClick={() => void rate('good')}
                >
                  3 · 稳过（7天后）
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
