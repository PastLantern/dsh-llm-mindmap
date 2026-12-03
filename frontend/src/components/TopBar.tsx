import React, { useState, useRef, useEffect } from 'react';
import {
  BookOpen,
  ChevronDown,
  FolderGit2,
  GitBranch,
  Inbox,
  Layers,
  Moon,
  Plus,
  Search,
  Sparkles,
  Sun,
  Monitor,
  Check,
  Trash2,
} from 'lucide-react';
import type { MainTab, MindMapDoc, ThemeMode, VaultRegistry } from '../types';

interface TopBarProps {
  doc: MindMapDoc;
  registry: VaultRegistry | null;
  activeTab: MainTab;
  onTabChange: (tab: MainTab) => void;
  pendingCount: number;
  dueCount: number;
  hosted: boolean;
  theme: ThemeMode;
  onThemeChange: (next: ThemeMode) => void;
  onOpenSearch: () => void;
  onOpenAiResearch: () => void;
  onSwitchVault: (vaultId: string) => void;
  onCreateVault: (name: string, templateId: string) => void;
  onCreateExampleVault: (example: 'llm' | 'algo') => void;
  onDeleteVault: (vaultId: string) => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  doc,
  registry,
  activeTab,
  onTabChange,
  pendingCount,
  dueCount,
  hosted,
  theme,
  onThemeChange,
  onOpenSearch,
  onOpenAiResearch,
  onSwitchVault,
  onCreateVault,
  onCreateExampleVault,
  onDeleteVault,
}) => {
  const [vaultMenuOpen, setVaultMenuOpen] = useState(false);
  const [creatingVault, setCreatingVault] = useState(false);
  const [newVaultName, setNewVaultName] = useState('');
  const [newVaultTpl, setNewVaultTpl] = useState('llm');
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setVaultMenuOpen(false);
        setCreatingVault(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const currentVault = registry?.vaults.find((v) => v.id === doc.vaultId);
  const cardName = doc.template.cardName || '复习卡';

  const cycleTheme = () => {
    const order: ThemeMode[] = ['light', 'dark', 'system'];
    const idx = order.indexOf(theme);
    onThemeChange(order[(idx + 1) % order.length]);
  };

  const ThemeIcon = theme === 'dark' ? Moon : theme === 'light' ? Sun : Monitor;

  return (
    <header className="topbar">
      <div className="brand-mark">
        <span className="brand-icon" aria-hidden="true">
          <GitBranch size={15} />
        </span>
        <span className="brand-text">伴学导图</span>
      </div>

      <div className="vault-picker-wrap" ref={menuRef}>
        <button
          type="button"
          className="vault-btn"
          onClick={() => setVaultMenuOpen((v) => !v)}
          title="切换或管理知识库"
        >
          <span className="vault-btn-name">{currentVault?.name ?? '知识库'}</span>
          <span className="vault-btn-tpl">· {doc.template.name}</span>
          <ChevronDown size={13} />
        </button>

        {vaultMenuOpen && (
          <div
            style={{
              position: 'absolute',
              top: 'calc(100% + 6px)',
              left: 0,
              width: 300,
              background: 'var(--surface)',
              border: '1px solid var(--line)',
              borderRadius: 11,
              boxShadow: 'var(--shadow-lg)',
              padding: 8,
              zIndex: 50,
            }}
          >
            <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--ink-3)', padding: '4px 8px' }}>
              知识库 Vaults
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 220, overflowY: 'auto' }}>
              {(registry?.vaults ?? []).map((v) => {
                const active = v.id === doc.vaultId;
                return (
                  <div
                    key={v.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '6px 8px',
                      borderRadius: 7,
                      background: active ? 'var(--accent-soft)' : 'transparent',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSwitchVault(v.id);
                        setVaultMenuOpen(false);
                      }}
                      style={{
                        flex: 1,
                        border: 0,
                        background: 'transparent',
                        textAlign: 'left',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        minWidth: 0,
                      }}
                    >
                      <span style={{ width: 14, color: 'var(--accent)', flex: 'none' }}>
                        {active ? <Check size={13} /> : null}
                      </span>
                      <span style={{ fontWeight: active ? 600 : 500, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {v.name}
                      </span>
                    </button>
                    {(registry?.vaults.length ?? 0) > 1 && (
                      <button
                        type="button"
                        className="icon-btn sm"
                        title="删除此知识库"
                        onClick={() => onDeleteVault(v.id)}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <div style={{ borderTop: '1px solid var(--line)', marginTop: 6, paddingTop: 6 }}>
              {!creatingVault ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <button
                    type="button"
                    className="btn ghost sm"
                    style={{ justifyContent: 'flex-start' }}
                    onClick={() => setCreatingVault(true)}
                  >
                    <Plus size={13} /> 新建空白知识库
                  </button>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      type="button"
                      className="btn sm"
                      style={{ flex: 1 }}
                      onClick={() => {
                        onCreateExampleVault('llm');
                        setVaultMenuOpen(false);
                      }}
                    >
                      + 大模型示例库
                    </button>
                    <button
                      type="button"
                      className="btn sm"
                      style={{ flex: 1 }}
                      onClick={() => {
                        onCreateExampleVault('algo');
                        setVaultMenuOpen(false);
                      }}
                    >
                      + 算法刷题示例
                    </button>
                  </div>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 4 }}>
                  <input
                    className="field-in"
                    placeholder="输入知识库名称..."
                    value={newVaultName}
                    onChange={(e) => setNewVaultName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const name = newVaultName.trim();
                        if (!name) return;
                        onCreateVault(name, newVaultTpl);
                        setNewVaultName('');
                        setCreatingVault(false);
                        setVaultMenuOpen(false);
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        setCreatingVault(false);
                      }
                    }}
                    autoFocus
                  />
                  <select
                    className="field-in"
                    value={newVaultTpl}
                    onChange={(e) => setNewVaultTpl(e.target.value)}
                  >
                    <option value="llm">大模型 / CS 工程</option>
                    <option value="stem">理工科 / 数学物理</option>
                    <option value="algo">算法竞赛 / LeetCode</option>
                    <option value="general">通识 / 概念辨析</option>
                  </select>
                  <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                    <button type="button" className="btn sm" onClick={() => setCreatingVault(false)}>
                      取消
                    </button>
                    <button
                      type="button"
                      className="btn pri sm"
                      onClick={() => {
                        const name = newVaultName.trim();
                        if (!name) return;
                        onCreateVault(name, newVaultTpl);
                        setNewVaultName('');
                        setCreatingVault(false);
                        setVaultMenuOpen(false);
                      }}
                    >
                      创建
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <nav className="nav-tabs" aria-label="主导航">
        <button
          type="button"
          className={`nav-tab ${activeTab === 'map' ? 'active' : ''}`}
          onClick={() => onTabChange('map')}
        >
          <Layers size={14} />
          <span>导图画布</span>
        </button>

        <button
          type="button"
          className={`nav-tab ${activeTab === 'proposals' ? 'active' : ''}`}
          onClick={() => onTabChange('proposals')}
        >
          <Inbox size={14} />
          <span>AI 待审</span>
          {pendingCount > 0 && <span className="badge-pill amber">{pendingCount}</span>}
        </button>

        <button
          type="button"
          className={`nav-tab ${activeTab === 'review' ? 'active' : ''}`}
          onClick={() => onTabChange('review')}
        >
          <BookOpen size={14} />
          <span>{cardName}复习</span>
          {dueCount > 0 && <span className="badge-pill">{dueCount}</span>}
        </button>

        <button
          type="button"
          className={`nav-tab ${activeTab === 'library' ? 'active' : ''}`}
          onClick={() => onTabChange('library')}
        >
          <FolderGit2 size={14} />
          <span>资料库</span>
        </button>
      </nav>

      <div className="topbar-right">
        <button type="button" className="search-trigger" onClick={onOpenSearch} title="全局搜索 (Ctrl+K)">
          <Search size={13} />
          <span>搜节点 / 公式 / 卡片...</span>
          <kbd>⌘K</kbd>
        </button>

        <button
          type="button"
          className="btn pri sm"
          onClick={onOpenAiResearch}
          title="让 AI 搜集资料、撰写活笔记并绘制导图"
        >
          <Sparkles size={13} />
          <span>AI 调研成图</span>
        </button>

        <button
          type="button"
          className="icon-btn"
          onClick={cycleTheme}
          title={`切换主题（当前：${theme === 'dark' ? '深色' : theme === 'light' ? '浅色' : '跟随系统'}）`}
        >
          <ThemeIcon size={15} />
        </button>

        <div
          className={`host-pill ${hosted ? 'connected' : ''}`}
          title={
            hosted
              ? '已连接 DeepSeek Harness 主会话，支持直接派发调研与划词隔离追问'
              : '独立本地预览模式（完整支持导图编辑、Diff 审阅、复习卡与资料管理）'
          }
        >
          <span className="host-dot" />
          <span className="host-pill-label">{hosted ? '已连接 Harness' : '独立预览'}</span>
        </div>
      </div>
    </header>
  );
};
