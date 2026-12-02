import React, { useEffect, useState } from 'react';
import {
  Copy,
  FileCode2,
  FileText,
  FolderUp,
  Settings,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { MindMapDoc, PdfToc, VaultTemplate } from '../types';
import { api } from '../lib/api';

interface LibraryViewProps {
  doc: MindMapDoc;
  hosted: boolean;
  onDocUpdated: (doc: MindMapDoc) => void;
  onNotify: (msg: string, error?: boolean) => void;
}

type SubTab = 'pdfs' | 'markdown' | 'template' | 'import';

export const LibraryView: React.FC<LibraryViewProps> = ({
  doc,
  hosted,
  onDocUpdated,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<SubTab>('pdfs');
  const [uploading, setUploading] = useState(false);
  const [activePdfId, setActivePdfId] = useState<string | null>(null);
  const [toc, setToc] = useState<PdfToc | null>(null);
  const [sectionText, setSectionText] = useState<string>('');
  const [markdownFiles, setMarkdownFiles] = useState<Record<string, string> | null>(null);
  const [activeMdPath, setActiveMdPath] = useState<string>('INDEX.md');
  const [tagsDraft, setTagsDraft] = useState<string>(doc.template.noteTags.join('、'));
  const [cardNameDraft, setCardNameDraft] = useState<string>(doc.template.cardName || '复习卡');
  const [importText, setImportText] = useState('');
  const [importPreview, setImportPreview] = useState<{
    title?: string;
    nodes?: Array<{ title: string; depth?: number }>;
    raw?: unknown;
  } | null>(null);

  useEffect(() => {
    setTagsDraft(doc.template.noteTags.join('、'));
    setCardNameDraft(doc.template.cardName || '复习卡');
  }, [doc.vaultId, doc.template]);

  const pdfAssets = doc.assets.filter((a) => a.kind === 'pdf');

  useEffect(() => {
    if (subTab === 'markdown' && !markdownFiles) {
      void api
        .get<{ files: Record<string, string> }>('markdown')
        .then((res) => {
          setMarkdownFiles(res.files);
          if (!res.files[activeMdPath]) {
            const first = Object.keys(res.files)[0];
            if (first) setActiveMdPath(first);
          }
        })
        .catch((err) => onNotify(err.message, true));
    }
  }, [subTab, markdownFiles, activeMdPath, onNotify]);

  const loadPdfToc = async (docId: string) => {
    setActivePdfId(docId);
    setSectionText('');
    try {
      const res = await api.get<PdfToc>(`pdfs/${encodeURIComponent(docId)}/toc`);
      setToc(res);
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  };

  const loadPdfSection = async (docId: string, secId: string) => {
    try {
      const res = await api.get<{ text?: string; content?: string }>(
        `pdfs/${encodeURIComponent(docId)}/sections/${encodeURIComponent(secId)}`
      );
      setSectionText(res.text || res.content || '');
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  };

  const handleUploadPdf = async (file: File) => {
    setUploading(true);
    try {
      const res = await api.uploadFile<MindMapDoc & { pdf?: PdfToc }>('assets/upload', file, {
        parseNow: 'true',
      });
      if (res.nodes) onDocUpdated(res);
      if (res.pdf) {
        setActivePdfId(res.pdf.docId);
        setToc(res.pdf);
      }
      onNotify(`已上传并切片：${file.name}`);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setUploading(false);
    }
  };

  const extractPdfProposals = async (docId: string) => {
    try {
      const res = await api.write<MindMapDoc>(`POST`, `pdfs/${encodeURIComponent(docId)}/extract-proposals`, {
        nodeId: doc.nodes[0]?.id,
      });
      onDocUpdated(res);
      onNotify('已完成整篇论文拆解并生成待审提案');
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  };

  const applyPreset = async (templateId: string) => {
    try {
      const updated = await api.write<MindMapDoc>('POST', 'template/preset', { templateId });
      onDocUpdated(updated);
      onNotify('已切换学科模板');
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  };

  const saveCustomTemplate = async () => {
    const tags = tagsDraft
      .split(/[、,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!tags.length) {
      onNotify('请至少保留一个笔记标签', true);
      return;
    }
    const nextTpl: VaultTemplate = {
      ...doc.template,
      cardName: cardNameDraft.trim() || '复习卡',
      noteTags: Array.from(new Set(tags)),
    };
    try {
      const updated = await api.write<MindMapDoc>('PUT', 'template', { template: nextTpl });
      onDocUpdated(updated);
      onNotify('已保存模板配置');
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  };

  const previewMarkdownImport = async () => {
    if (!importText.trim()) return;
    try {
      const file = new File([importText], 'outline.md', { type: 'text/markdown' });
      const res = await api.uploadFile<{ title?: string; nodes?: Array<{ title: string }> }>(
        'import/preview',
        file
      );
      setImportPreview({ ...res, raw: res });
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  };

  return (
    <div className="page-container">
      <div
        style={{
          padding: '10px 18px',
          borderBottom: '1px solid var(--line)',
          background: 'var(--surface)',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <div className="seg-group">
          <button
            type="button"
            className={`seg-btn ${subTab === 'pdfs' ? 'active' : ''}`}
            onClick={() => setSubTab('pdfs')}
          >
            <FileText size={13} /> PDF 论文切片 ({pdfAssets.length})
          </button>
          <button
            type="button"
            className={`seg-btn ${subTab === 'markdown' ? 'active' : ''}`}
            onClick={() => {
              setMarkdownFiles(null);
              setSubTab('markdown');
            }}
          >
            <FileCode2 size={13} /> Obsidian 双链导出
          </button>
          <button
            type="button"
            className={`seg-btn ${subTab === 'template' ? 'active' : ''}`}
            onClick={() => setSubTab('template')}
          >
            <Settings size={13} /> 学科模板
          </button>
          <button
            type="button"
            className={`seg-btn ${subTab === 'import' ? 'active' : ''}`}
            onClick={() => setSubTab('import')}
          >
            <FolderUp size={13} /> 导图导入
          </button>
        </div>
      </div>

      {/* PDFs */}
      {subTab === 'pdfs' && (
        <div className="split-view">
          <div className="split-left">
            <label className="btn pri sm" style={{ cursor: 'pointer' }}>
              <Upload size={13} />
              <span>{uploading ? '正在本地解析切片...' : '上传 PDF（零 Token 切片）'}</span>
              <input
                type="file"
                accept=".pdf,application/pdf"
                style={{ display: 'none' }}
                disabled={uploading}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleUploadPdf(f);
                  e.target.value = '';
                }}
              />
            </label>

            <div style={{ fontSize: 12, color: 'var(--ink-2)' }}>
              PDF 上传后先在本地提取目录骨架（~500-800 Token）与按节文本，伴读时按需读取，不污染主会话。
            </div>

            {pdfAssets.length === 0 ? (
              <div style={{ fontSize: 12.5, color: 'var(--ink-3)', padding: '20px 6px' }}>
                当前知识库还没有上传 PDF 论文。
              </div>
            ) : (
              pdfAssets.map((a) => {
                const docId = a.pdfDocId || a.id;
                const active = activePdfId === docId;
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => void loadPdfToc(docId)}
                    style={{
                      textAlign: 'left',
                      padding: '10px 12px',
                      borderRadius: 9,
                      border: `1px solid ${active ? 'var(--accent)' : 'var(--line)'}`,
                      background: active ? 'var(--accent-soft)' : 'var(--surface)',
                    }}
                  >
                    <div style={{ fontWeight: 600, fontSize: 13 }}>{a.filename}</div>
                    <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 2 }}>
                      {(a.bytes / 1024).toFixed(1)} KB
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <div className="split-right">
            {!toc ? (
              <div style={{ color: 'var(--ink-3)', textAlign: 'center', marginTop: 60 }}>
                上传或选择左侧 PDF 查看目录骨架与章节正文
              </div>
            ) : (
              <div style={{ maxWidth: 760, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div
                  style={{
                    background: 'var(--surface)',
                    border: '1px solid var(--line)',
                    borderRadius: 12,
                    padding: 18,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                    <div>
                      <h2 style={{ margin: 0, fontSize: 18 }}>{toc.title || toc.filename}</h2>
                      <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 3 }}>
                        {toc.author ? `${toc.author} · ` : ''}共 {toc.pages} 页 · {toc.sections.length} 节
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn pri sm"
                      disabled={!hosted}
                      title={hosted ? '由隔离 Subagent 自动拆解论文生成待审导图提案' : '需连接 DeepSeek Harness 后启用'}
                      onClick={() => void extractPdfProposals(toc.docId)}
                    >
                      <Sparkles size={13} /> 整篇拆解为导图提案
                    </button>
                  </div>
                  {toc.abstract && (
                    <p style={{ fontSize: 13, color: 'var(--ink-2)', marginTop: 10 }}>{toc.abstract}</p>
                  )}
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {toc.sections.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className="toc-chip"
                      onClick={() => void loadPdfSection(toc.docId, s.id)}
                    >
                      <span>{s.title}</span>
                      <span style={{ color: 'var(--ink-3)', fontSize: 11 }}>p.{s.startPage}</span>
                    </button>
                  ))}
                </div>

                {sectionText && (
                  <pre
                    style={{
                      whiteSpace: 'pre-wrap',
                      fontFamily: 'var(--font-sans)',
                      fontSize: 13.5,
                      lineHeight: 1.65,
                      background: 'var(--surface)',
                      border: '1px solid var(--line)',
                      borderRadius: 12,
                      padding: 18,
                    }}
                  >
                    {sectionText}
                  </pre>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Markdown Export */}
      {subTab === 'markdown' && (
        <div className="split-view">
          <div className="split-left">
            <div style={{ fontSize: 12, color: 'var(--ink-2)' }}>
              已同步至工作区 <code>.llm-mindmap/vaults/{doc.vaultId}/markdown/</code>，可直接用 Obsidian 打开。
            </div>
            {Object.keys(markdownFiles ?? {}).map((filePath) => (
              <button
                key={filePath}
                type="button"
                onClick={() => setActiveMdPath(filePath)}
                style={{
                  textAlign: 'left',
                  padding: '8px 10px',
                  borderRadius: 7,
                  border: `1px solid ${activeMdPath === filePath ? 'var(--accent)' : 'var(--line)'}`,
                  background: activeMdPath === filePath ? 'var(--accent-soft)' : 'var(--surface)',
                  fontFamily: 'var(--font-mono)',
                  fontSize: 12,
                }}
              >
                {filePath}
              </button>
            ))}
          </div>
          <div className="split-right">
            {markdownFiles && markdownFiles[activeMdPath] && (
              <div style={{ maxWidth: 780, margin: '0 auto' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                  <code style={{ fontSize: 13 }}>{activeMdPath}</code>
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => {
                      void navigator.clipboard?.writeText(markdownFiles[activeMdPath]);
                      onNotify(`已复制 ${activeMdPath}`);
                    }}
                  >
                    <Copy size={13} /> 复制 Markdown
                  </button>
                </div>
                <pre
                  style={{
                    whiteSpace: 'pre-wrap',
                    fontFamily: 'var(--font-mono)',
                    fontSize: 12.5,
                    lineHeight: 1.6,
                    background: 'var(--surface)',
                    border: '1px solid var(--line)',
                    borderRadius: 12,
                    padding: 18,
                  }}
                >
                  {markdownFiles[activeMdPath]}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Template Config */}
      {subTab === 'template' && (
        <div style={{ padding: 24, overflowY: 'auto', flex: 1 }}>
          <div
            style={{
              maxWidth: 680,
              margin: '0 auto',
              background: 'var(--surface)',
              border: '1px solid var(--line)',
              borderRadius: 12,
              padding: 20,
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
            }}
          >
            <div>
              <h3 style={{ margin: '0 0 6px' }}>学科预设切换</h3>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {[
                  ['llm', '大模型 / CS 工程'],
                  ['stem', '理工科 / 数学物理'],
                  ['algo', '算法竞赛 / LeetCode'],
                  ['general', '通识 / 概念辨析'],
                ].map(([tid, label]) => (
                  <button
                    key={tid}
                    type="button"
                    className={`btn sm ${doc.template.id === tid ? 'pri' : ''}`}
                    onClick={() => void applyPreset(tid)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ borderTop: '1px solid var(--line)', paddingTop: 14 }}>
              <label style={{ display: 'block', fontSize: 12.5, fontWeight: 600, marginBottom: 4 }}>
                卡片称呼
              </label>
              <input
                className="field-in"
                value={cardNameDraft}
                onChange={(e) => setCardNameDraft(e.target.value)}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12.5, fontWeight: 600, marginBottom: 4 }}>
                笔记演进标签（用顿号或逗号分隔）
              </label>
              <input
                className="field-in"
                value={tagsDraft}
                onChange={(e) => setTagsDraft(e.target.value)}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" className="btn pri" onClick={() => void saveCustomTemplate()}>
                保存当前模板配置
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Markdown / XMind Import */}
      {subTab === 'import' && (
        <div style={{ padding: 24, overflowY: 'auto', flex: 1 }}>
          <div
            style={{
              maxWidth: 680,
              margin: '0 auto',
              background: 'var(--surface)',
              border: '1px solid var(--line)',
              borderRadius: 12,
              padding: 20,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <h3 style={{ margin: 0 }}>粘贴 Markdown 标题树导入导图</h3>
            <textarea
              className="field-in"
              rows={8}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder={'# 新专题\n## 子方向 A\n### 知识点 1\n## 子方向 B'}
            />
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn" onClick={() => void previewMarkdownImport()}>
                解析预览结构
              </button>
              {importPreview?.raw != null && (
                <button
                  type="button"
                  className="btn pri"
                  onClick={async () => {
                    const updated = await api.write<MindMapDoc>(
                      'POST',
                      'import/commit',
                      importPreview.raw as Record<string, unknown>
                    );
                    onDocUpdated(updated);
                    setImportPreview(null);
                    setImportText('');
                    onNotify('已导入导图结构');
                  }}
                >
                  确认导入当前知识库
                </button>
              )}
            </div>
            {importPreview?.nodes && (
              <div style={{ fontSize: 13, color: 'var(--ink-2)' }}>
                解析到 {importPreview.nodes.length} 个节点：
                {importPreview.nodes.slice(0, 12).map((n, i) => (
                  <div key={i}>• {n.title}</div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
