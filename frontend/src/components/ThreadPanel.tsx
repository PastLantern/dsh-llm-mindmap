import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Copy,
  Lock,
  MessageSquare,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { AnchoredThread, MindMapDoc } from '../types';
import { api } from '../lib/api';
import { MarkdownContent } from './MarkdownContent';

interface ThreadPanelProps {
  doc: MindMapDoc;
  thread: AnchoredThread;
  hosted: boolean;
  isNarrow: boolean;
  onClose: () => void;
  onSelectThread: (threadId: string) => void;
  onSendMessage: (threadId: string, text: string) => Promise<void>;
  onResetThread: (threadId: string) => Promise<string | null>;
  onDeleteThreadGroup: (threadId: string) => Promise<void>;
  onSaveToMindmap: (nodeId: string, text: string) => void;
  onJumpToNode: (nodeId: string, blockId?: string | null) => void;
  onNotify: (msg: string, error?: boolean) => void;
}

const QUICK_PROMPTS = [
  '用通俗类比讲一遍',
  '有哪些常见坑点/反例？',
  '展开公式与原理推导',
  '出一道追问测测我',
];

export const ThreadPanel: React.FC<ThreadPanelProps> = ({
  doc,
  thread,
  hosted,
  isNarrow,
  onClose,
  onSelectThread,
  onSendMessage,
  onResetThread,
  onDeleteThreadGroup,
  onSaveToMindmap,
  onJumpToNode,
  onNotify,
}) => {
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [optimisticText, setOptimisticText] = useState<string | null>(null);
  const [boundaryOpen, setBoundaryOpen] = useState(true);
  const [historyRounds, setHistoryRounds] = useState<AnchoredThread[]>([]);
  const msgsRef = useRef<HTMLDivElement>(null);

  const node = useMemo(() => doc.nodes.find((n) => n.id === thread.nodeId), [doc.nodes, thread.nodeId]);
  const block = useMemo(
    () =>
      thread.blockId && thread.blockId !== 'overview'
        ? node?.note.blocks.find((b) => b.id === thread.blockId)
        : null,
    [node, thread.blockId]
  );
  const problem = useMemo(
    () => (thread.problemId ? doc.problems.find((p) => p.id === thread.problemId) : null),
    [doc.problems, thread.problemId]
  );

  // Compute same-anchor rounds (including archived) directly from doc + confirm with API
  const rounds = useMemo(() => {
    const local = doc.anchoredThreads.filter((t) =>
      thread.quote
        ? t.quote?.id === thread.quote.id
        : !t.quote &&
          t.scope === thread.scope &&
          t.nodeId === thread.nodeId &&
          t.blockId === thread.blockId &&
          t.problemId === thread.problemId
    );
    return historyRounds.length >= local.length ? historyRounds : local;
  }, [doc.anchoredThreads, historyRounds, thread]);

  useEffect(() => {
    let alive = true;
    void api
      .get<{ threads: AnchoredThread[] }>('threads/history', {
        scope: thread.scope,
        nodeId: thread.nodeId,
        ...(thread.blockId ? { blockId: thread.blockId } : {}),
        ...(thread.problemId ? { problemId: thread.problemId } : {}),
        ...(thread.quote?.id ? { quoteId: thread.quote.id } : {}),
      })
      .then((res) => {
        if (alive && Array.isArray(res.threads)) setHistoryRounds(res.threads);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [thread.id, thread.scope, thread.nodeId, thread.blockId, thread.problemId, thread.quote?.id, doc.revision]);

  useEffect(() => {
    const el = msgsRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thread.id, thread.messages.length, optimisticText]);

  const contextTokensApprox = useMemo(() => {
    let chars = (node?.title.length ?? 0) + (node?.summary.length ?? 0);
    if (thread.quote) chars += thread.quote.text.length + 180;
    else if (problem) chars += problem.canonicalQuestion.length + problem.canonicalAnswer.length;
    else if (block && block.kind !== 'subnode_ref') chars += block.content.length;
    else chars += node?.note.overview.length ?? 0;
    return Math.max(80, Math.round(chars * 0.75));
  }, [node, block, problem, thread.quote]);

  const scopeLabel =
    thread.quote
      ? '划词原句隔离'
      : thread.scope === 'problem'
        ? '母题考问隔离'
        : thread.scope === 'block'
          ? '小节批注隔离'
          : '节点深挖隔离';

  const anchorTargetLabel = thread.quote
    ? `${node?.title ?? ''} · ${thread.blockId === 'overview' ? '核心框架' : block && block.kind !== 'subnode_ref' ? block.title : '正文'}`
    : problem
      ? `${node?.title ?? ''} · ${problem.title}`
      : block && block.kind !== 'subnode_ref'
        ? `${node?.title ?? ''} · ${block.title}`
        : `${node?.title ?? ''}${thread.blockId === 'overview' ? ' · 核心框架' : ''}`;

  const submit = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || sending || thread.archived) return;
    if (!textOverride) setInput('');
    setSending(true);
    setOptimisticText(text);
    try {
      await onSendMessage(thread.id, text);
    } finally {
      setSending(false);
      setOptimisticText(null);
    }
  };

  return (
    <aside
      className={`thread-panel ${isNarrow ? 'narrow' : ''}`}
      aria-label="隔离追问工作台"
    >
      {/* Header */}
      <div className="thread-head">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
            <button type="button" className="btn xs" onClick={onClose}>
              <ArrowLeft size={12} /> 返回笔记
            </button>
            <span className="mm-kind-pill" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
              <Lock size={10} /> {scopeLabel}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            {!thread.archived && (
              <button
                type="button"
                className="btn xs"
                title="归档本轮讨论，开启一轮不带本轮历史的新讨论"
                onClick={async () => {
                  const nextId = await onResetThread(thread.id);
                  if (nextId) onSelectThread(nextId);
                }}
              >
                <RotateCcw size={11} /> 归档并重开
              </button>
            )}
            <button
              type="button"
              className="icon-btn sm"
              title="删除该位置全部讨论（可撤销）"
              onClick={async () => {
                await onDeleteThreadGroup(thread.id);
                onClose();
              }}
            >
              <Trash2 size={13} />
            </button>
            <button type="button" className="icon-btn sm" onClick={onClose} title="关闭对话面板">
              <X size={14} />
            </button>
          </div>
        </div>

        <div style={{ marginTop: 6 }}>
          <div style={{ fontWeight: 700, fontSize: 14, lineHeight: 1.35 }}>{thread.title}</div>
          <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 2 }}>
            锚点：{anchorTargetLabel}
          </div>
        </div>

        {/* Multi-round switcher */}
        {rounds.length > 1 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 8 }}>
            {rounds.map((r, idx) => {
              const active = r.id === thread.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  className={`btn xs ${active ? 'pri' : ''}`}
                  onClick={() => onSelectThread(r.id)}
                >
                  {r.archived ? <Archive size={10} /> : <MessageSquare size={10} />}
                  <span>
                    第 {idx + 1} 轮{r.archived ? ' (已归档)' : ' (当前)'}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Context Boundary Card */}
      <div className="thread-boundary">
        <button
          type="button"
          className="thread-boundary-toggle"
          onClick={() => setBoundaryOpen((v) => !v)}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <ShieldCheck size={14} style={{ color: 'var(--accent)' }} />
            <strong>上下文隔离边界</strong>
            <span className="tag-chip" style={{ background: 'var(--surface)', border: '1px solid var(--line)' }}>
              ~{contextTokensApprox} tokens
            </span>
            <span
              className="tag-chip"
              style={{
                background: hosted ? 'var(--accent-soft)' : 'var(--amber-soft)',
                color: hosted ? 'var(--accent)' : 'var(--amber)',
              }}
            >
              {hosted ? 'Harness 实时引擎' : 'Mock 离线模拟'}
            </span>
          </span>
          {boundaryOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>

        {boundaryOpen && (
          <div className="thread-boundary-body">
            <div>
              <strong style={{ color: 'var(--diff-add)' }}>✓ 仅注入：</strong>
              <span>{anchorTargetLabel}</span>
              {thread.quote && <span> + 原句前后文</span>}
            </div>
            <div>
              <strong style={{ color: 'var(--ink-3)' }}>✕ 已屏蔽：</strong>
              <span>主会话聊天历史 · 其他无关知识节点</span>
            </div>
            {thread.quote && (
              <blockquote className="thread-quote-box">
                “{thread.quote.text}”
              </blockquote>
            )}
          </div>
        )}
      </div>

      {/* Messages Stream */}
      <div className="thread-msgs" ref={msgsRef}>
        {thread.messages.length === 0 && !optimisticText && (
          <div style={{ textAlign: 'center', padding: '26px 14px', color: 'var(--ink-3)', fontSize: 13 }}>
            这是一个全新的纯净隔离讨论。在下方输入你的问题，或直接点一个快捷追问试试。
          </div>
        )}

        {thread.messages.map((m) => (
          <div key={m.id} className={`thread-msg ${m.role}`}>
            <div className="thread-msg-role">
              <span>{m.role === 'user' ? '你（隔离追问）' : m.isIntro ? '初始语境' : 'AI 伴学'}</span>
            </div>
            <MarkdownContent
              source={m.text}
              doc={doc}
              contextNodeId={thread.nodeId}
              onRefClick={(resolved) => onJumpToNode(resolved.targetNodeId, resolved.targetBlockId)}
            />
            {m.role === 'assistant' && !m.isIntro && (
              <div className="thread-msg-actions">
                <button
                  type="button"
                  className="btn xs"
                  onClick={() => onSaveToMindmap(thread.nodeId, m.text)}
                >
                  <Sparkles size={11} style={{ color: 'var(--accent)' }} /> 存到导图
                </button>
                <button
                  type="button"
                  className="btn xs ghost"
                  onClick={() => {
                    void navigator.clipboard?.writeText(m.text);
                    onNotify('已复制该条回答');
                  }}
                >
                  <Copy size={11} /> 复制
                </button>
              </div>
            )}
          </div>
        ))}

        {optimisticText && (
          <>
            <div className="thread-msg user">
              <div className="thread-msg-role">你（隔离追问）</div>
              <div>{optimisticText}</div>
            </div>
            <div className="thread-msg assistant">
              <div className="thread-msg-role">AI 伴学</div>
              <div style={{ color: 'var(--ink-2)', fontSize: 13 }}>
                正在基于当前锚点生成隔离回答…
              </div>
            </div>
          </>
        )}
      </div>

      {/* Footer Composer */}
      {thread.archived ? (
        <div className="thread-archived-bar">
          <span>此轮讨论已归档（只读历史）</span>
          {rounds.some((r) => !r.archived) && (
            <button
              type="button"
              className="btn pri xs"
              onClick={() => {
                const active = rounds.find((r) => !r.archived);
                if (active) onSelectThread(active.id);
              }}
            >
              切回当前轮
            </button>
          )}
        </div>
      ) : (
        <div className="thread-composer">
          <div className="thread-quick-chips">
            {QUICK_PROMPTS.map((qp) => (
              <button
                key={qp}
                type="button"
                className="toc-chip"
                disabled={sending}
                onClick={() => void submit(qp)}
              >
                {qp}
              </button>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end' }}>
            <textarea
              className="field-in"
              rows={2}
              style={{ flex: 1, minHeight: 42, maxHeight: 120 }}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="围绕该锚点继续追问… (Enter 发送，Shift+Enter 换行)"
              disabled={sending}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void submit();
                }
              }}
            />
            <button
              type="button"
              className="btn pri"
              style={{ height: 42, padding: '0 14px' }}
              disabled={sending || !input.trim()}
              onClick={() => void submit()}
              title="发送追问"
            >
              <Send size={14} />
            </button>
          </div>
        </div>
      )}
    </aside>
  );
};
