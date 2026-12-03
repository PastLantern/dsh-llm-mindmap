import React, { useMemo, useState } from 'react';
import { BookOpen, Copy, Search, Sparkles, Undo2, X } from 'lucide-react';
import type { MindMapDoc, PendingDraftPayload } from '../types';
import { MASTERY_LABELS } from '../lib/markdown';

/* ---------- 1. Command Search Modal (Ctrl/Cmd + K) ---------- */
interface SearchModalProps {
  doc: MindMapDoc;
  onClose: () => void;
  onSelectNode: (nodeId: string) => void;
  onSelectProblem: (problemId: string) => void;
}

export const SearchModal: React.FC<SearchModalProps> = ({
  doc,
  onClose,
  onSelectNode,
  onSelectProblem,
}) => {
  const [query, setQuery] = useState('');

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matchedNodes = doc.nodes
      .filter((n) => {
        if (!q) return true;
        return (
          n.title.toLowerCase().includes(q) ||
          n.summary.toLowerCase().includes(q) ||
          (n.keyFormula ?? '').toLowerCase().includes(q) ||
          n.note.overview.toLowerCase().includes(q) ||
          n.note.blocks.some(
            (b) => b.kind !== 'subnode_ref' && (b.title.toLowerCase().includes(q) || b.content.toLowerCase().includes(q))
          )
        );
      })
      .slice(0, 12);

    const matchedProblems = doc.problems
      .filter((p) => {
        if (!q) return false;
        return (
          p.title.toLowerCase().includes(q) ||
          p.canonicalQuestion.toLowerCase().includes(q)
        );
      })
      .slice(0, 6);

    return { matchedNodes, matchedProblems };
  }, [doc, query]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div
          style={{
            padding: '12px 16px',
            borderBottom: '1px solid var(--line)',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <Search size={16} style={{ color: 'var(--ink-3)' }} />
          <input
            style={{
              flex: 1,
              border: 0,
              outline: 'none',
              background: 'transparent',
              fontSize: 14,
            }}
            placeholder="搜索导图节点、笔记小节、LaTeX 公式或复习卡..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
          />
          <kbd>ESC</kbd>
        </div>

        <div className="modal-body" style={{ maxHeight: 420 }}>
          {results.matchedNodes.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => {
                onSelectNode(n.id);
                onClose();
              }}
              style={{
                textAlign: 'left',
                padding: '9px 12px',
                borderRadius: 8,
                border: '1px solid var(--line)',
                background: 'var(--surface-2)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 13.5 }}>{n.title}</div>
                {n.summary && (
                  <div style={{ fontSize: 12, color: 'var(--ink-2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {n.summary}
                  </div>
                )}
              </div>
              <span style={{ fontSize: 11.5, color: 'var(--ink-3)', flex: 'none' }}>
                {MASTERY_LABELS[n.mastery]}
              </span>
            </button>
          ))}

          {results.matchedProblems.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                onSelectProblem(p.id);
                onClose();
              }}
              style={{
                textAlign: 'left',
                padding: '9px 12px',
                borderRadius: 8,
                border: '1px solid var(--accent-line)',
                background: 'var(--accent-soft)',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <BookOpen size={14} style={{ color: 'var(--accent)' }} />
              <span style={{ fontWeight: 600, fontSize: 13 }}>{p.title}</span>
            </button>
          ))}

          {results.matchedNodes.length === 0 && results.matchedProblems.length === 0 && (
            <div style={{ textAlign: 'center', color: 'var(--ink-3)', padding: 20 }}>
              没有找到匹配的知识节点或卡片
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/* ---------- 2. AI Research & Auto-Map Modal ---------- */
interface AiResearchModalProps {
  doc: MindMapDoc;
  targetNodeId: string | null;
  hosted: boolean;
  onClose: () => void;
  onDispatchToMain: (prompt: string) => Promise<void>;
  onInjectDemoProposals: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const AiResearchModal: React.FC<AiResearchModalProps> = ({
  doc,
  targetNodeId,
  hosted,
  onClose,
  onDispatchToMain,
  onInjectDemoProposals,
  onNotify,
}) => {
  const targetNode = doc.nodes.find((n) => n.id === targetNodeId) ?? doc.nodes[0];
  const [topic, setTopic] = useState(targetNode ? `深入调研并补充「${targetNode.title}」` : '');
  const [sources, setSources] = useState('');
  const [depth, setDepth] = useState<'quick' | 'deep'>('deep');
  const [busy, setBusy] = useState(false);

  const builtPrompt = useMemo(() => {
    const parentLabel = targetNode ? `${targetNode.title} (${targetNode.id})` : '根节点';
    const parts = [
      `请使用伴学导图工具（Vault ID: ${doc.vaultId}），围绕主题「${topic.trim()}」进行资料搜集与结构化笔记沉淀。`,
      `目标挂载节点：${parentLabel}。`,
      depth === 'deep'
        ? '要求：1) 先联网/读资料梳理核心框架与关键公式；2) 拆分至少 2~3 个知识点子节点或演进小节，保留原文/论文/仓库溯源；3) 补充 1 张可回忆复习卡；4) 全部通过 llm_mindmap_propose_* 提交待审提案。'
        : '要求：提炼精粹结论并作为演进小节追加到目标节点，保留关键出处，通过 llm_mindmap_propose_note_block 提交待审提案。',
    ];
    if (sources.trim()) {
      parts.push(`指定参考资料 / 链接：\n${sources.trim()}`);
    }
    return parts.join('\n\n');
  }, [doc.vaultId, targetNode, topic, sources, depth]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <Sparkles size={16} style={{ color: 'var(--accent)' }} />
            <strong>AI 自动调研 · 写笔记 · 画导图</strong>
          </div>
          <button type="button" className="icon-btn sm" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div className="modal-body">
          <div>
            <label style={{ display: 'block', fontSize: 12.5, fontWeight: 600, marginBottom: 4 }}>
              调研主题或问题
            </label>
            <input
              className="field-in"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="例如：DeepSeek-V3 Multi-head Latent Attention (MLA) 与 FP8 训练"
              autoFocus
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 12.5, fontWeight: 600, marginBottom: 4 }}>
              指定参考资料 / 论文链接 / GitHub 仓库（可选）
            </label>
            <textarea
              className="field-in"
              rows={3}
              value={sources}
              onChange={(e) => setSources(e.target.value)}
              placeholder="粘贴 URL、arXiv ID 或本地文件路径，AI 将优先读取并附加出处..."
            />
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className={`btn sm ${depth === 'quick' ? 'pri' : ''}`}
              onClick={() => setDepth('quick')}
            >
              快速补充小节
            </button>
            <button
              type="button"
              className={`btn sm ${depth === 'deep' ? 'pri' : ''}`}
              onClick={() => setDepth('deep')}
            >
              深度调研 + 建子树 + 制卡
            </button>
          </div>

          {!hosted && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 9,
                background: 'var(--amber-soft)',
                color: 'var(--amber)',
                fontSize: 12.5,
              }}
            >
              当前处于独立预览模式，未接入 DeepSeek Harness 对话流。你可以复制下方结构化指令发给 DSH/反重力/Codex，或者直接点击「演示 AI 成图提案」查看导图 Diff 效果。
            </div>
          )}

          <pre
            style={{
              margin: 0,
              padding: 10,
              borderRadius: 8,
              background: 'var(--surface-2)',
              border: '1px solid var(--line)',
              fontSize: 12,
              whiteSpace: 'pre-wrap',
              fontFamily: 'var(--font-sans)',
              color: 'var(--ink-2)',
            }}
          >
            {builtPrompt}
          </pre>
        </div>

        <div className="modal-foot" style={{ justifyContent: hosted ? 'flex-end' : 'space-between' }}>
          {!hosted && (
            <button
              type="button"
              className="btn sm"
              onClick={async () => {
                await onInjectDemoProposals();
                onClose();
              }}
            >
              <Sparkles size={13} /> 演示 AI 成图提案
            </button>
          )}

          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn sm"
              onClick={() => {
                void navigator.clipboard?.writeText(builtPrompt);
                onNotify('已复制结构化调研指令');
              }}
            >
              <Copy size={13} /> 复制指令
            </button>
            <button
              type="button"
              className="btn pri sm"
              disabled={!hosted || busy || !topic.trim()}
              onClick={async () => {
                setBusy(true);
                try {
                  await onDispatchToMain(builtPrompt);
                  onClose();
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? '派发中...' : '派发给 Harness 主会话'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

/* ---------- 3. Pending Draft Modal ("存到导图") ---------- */
interface DraftModalProps {
  doc: MindMapDoc;
  draft: PendingDraftPayload;
  defaultNodeId: string;
  onClose: () => void;
  onSubmitProposal: (input: {
    nodeId: string;
    blockTitle: string;
    tag: string;
    content: string;
    rationale: string;
  }) => Promise<void>;
}

export const DraftModal: React.FC<DraftModalProps> = ({
  doc,
  draft,
  defaultNodeId,
  onClose,
  onSubmitProposal,
}) => {
  const [nodeId, setNodeId] = useState(defaultNodeId);
  const [title, setTitle] = useState('会话精华整理');
  const [tag, setTag] = useState(doc.template.noteTags[0] || '笔记');
  const [content, setContent] = useState(draft.text);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <strong>存到导图 · 生成待审笔记提案</strong>
          <button type="button" className="icon-btn sm" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <div className="modal-body">
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 140px', gap: 8 }}>
            <select className="field-in" value={nodeId} onChange={(e) => setNodeId(e.target.value)}>
              {doc.nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.title}
                </option>
              ))}
            </select>
            <select className="field-in" value={tag} onChange={(e) => setTag(e.target.value)}>
              {doc.template.noteTags.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <input
            className="field-in"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="小节标题"
          />
          <textarea
            className="field-in"
            rows={7}
            value={content}
            onChange={(e) => setContent(e.target.value)}
          />
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="btn pri"
            onClick={async () => {
              await onSubmitProposal({
                nodeId,
                blockTitle: title.trim() || '会话整理',
                tag,
                content,
                rationale: '来自对话「存到导图」',
              });
              onClose();
            }}
          >
            提交到待审队列
          </button>
        </div>
      </div>
    </div>
  );
};

/* ---------- 4. Toast Stack ---------- */
export interface ToastItem {
  id: string;
  message: string;
  error?: boolean;
  undoToken?: string;
  action?: {
    label: string;
    onClick: () => void;
  };
}

export const ToastStack: React.FC<{
  toasts: ToastItem[];
  onUndo: (token: string, toastId: string) => void;
  onDismiss: (id: string) => void;
}> = ({ toasts, onUndo, onDismiss }) => {
  if (!toasts.length) return null;
  return (
    <div className="toast-stack">
      {toasts.map((t) => (
        <div key={t.id} className={`toast-item ${t.error ? 'error' : ''}`}>
          <span style={{ lineHeight: 1.4 }}>{t.message}</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 'none' }}>
            {t.action && (
              <button
                type="button"
                className="btn xs pri"
                onClick={() => {
                  t.action!.onClick();
                  onDismiss(t.id);
                }}
              >
                {t.action.label}
              </button>
            )}
            {t.undoToken && (
              <button
                type="button"
                className="btn xs"
                style={{ background: 'rgba(255,255,255,0.16)', color: '#fff', borderColor: 'transparent' }}
                onClick={() => onUndo(t.undoToken!, t.id)}
              >
                <Undo2 size={12} /> 撤销
              </button>
            )}
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              style={{ border: 0, background: 'transparent', color: '#fff', opacity: 0.7 }}
            >
              <X size={14} />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
};
