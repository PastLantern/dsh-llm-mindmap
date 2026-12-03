# `dsh-llm-mindmap` 架构设计文档 (V2 / `v0.2.0-beta.1`)

> 本文档说明 `dsh-llm-mindmap` 的产品定位、核心机制、前后端模块划分与安全一致性设计。安装与使用说明见 [`README.md`](./README.md)，Agent 组织规范见 [`skills/mindmap-architect/SKILL.md`](./skills/mindmap-architect/SKILL.md)。

---

## 1. 核心定位与解决的问题

在学习大模型（架构、后训练对齐、推理系统、Agent Harness）及跨学科刷题过程中，传统工具往往存在三层断层：

1. **只画思维导图**：节点过于凝练，缺少典型例题、边界推导与主动回忆机制，复习时容易产生“名词熟悉感错觉”。
2. **笔记越记越长**：基础骨架、初学类比、踩坑记录和论文新进展混在同一篇长文里，复习抓不住重点；某个子概念已长成独立体系，却仍挤在父节点正文里。
3. **长对话相互串味**：在同一条长会话里反复切题或深挖局部细节，历史噪声污染上下文，既消耗 Token 又降低模型回答准确度。

`dsh-llm-mindmap` 将思维导图、演进活笔记、复习卡、提案审核队列与 Harness 工具/会话能力封装为原生 **DeepSeek Harness (`@deepseek-ai/dsh`)** 双端插件，提供统一、可演进、本地优先的知识长期记忆层。

---

## 2. 核心设计机制

### 2.1 凝练导图 + 大纲双视图 + 演进活笔记（`overview` + `blocks[]`）
- **节点轻量化展示**：导图节点仅呈现轻量形态标记（`nodeKind`：`concept` 知识点 / `notes` 核心笔记 / `paper` 论文合集 / `repo` 开源项目 / `hub` 专题目录）、小节与卡片计数、掌握度圆点、标题、精粹摘要与核心公式，支持画布与大纲双视图切换及同级聚焦。
- **一个子节点就是一篇按节编号的活笔记**：`§1` 固定沉淀稳定核心框架（`overview`），下方按顺序追加带演进标签的笔记块（`blocks[]`），块内小标题自动换算为 `N.1`、`N.1.1`。
- **动态小节引用**：正文支持 `[[节点ID#笔记块ID>小标题]]`（同节点可省节点 ID），渲染时按当前位置实时换算编号，导出 Obsidian Markdown 时自动转换为双链标题链接。

### 2.2 单源引用子节点与一键升格（`subnode_ref` & `promote_block`）
- 当父笔记中的某一小节成长为独立专题时，可一键升格为子节点：
  - 新子节点以原小节内容初始化核心框架；
  - 父笔记原位置保留单源实时同步引用卡片（`kind: 'subnode_ref'`），点击直接跳转聚焦；
  - 指向原小节的跨节引用与挂接讨论随事务自动迁移至新子节点，避免复制粘贴造成内容分叉。
- 未显式嵌入正文的子节点会在父笔记末尾以「下级笔记」自动列出（不占小节编号）。

### 2.3 提案审核队列与 A+B+C 落点可视化
- Agent 不静默修改权威数据，所有结构化写入（`upsert_node`、`append_note_block`、`promote_block`、`attach_problem`、`append_variant`）统一生成待审提案进入审核队列。
- **审核前预演**：前端通过 `proposalLanding.ts` 计算精确落点（目标父路径、目标 `§N` 节位、升格映射），同时在导图画布上叠加 Diff Banner 并支持通过 `CanvasProposalDrawer` 原地审阅与行内编辑。
- **采纳后精准定位**：后端采纳提案时在提案对象中记录 `appliedTarget`（精确到 `nodeId` / `blockId` / `problemId`），前端自动高亮新入库位置并提供一键跳转。

### 2.4 Schema 驱动的自定义学科模板与主动回忆复习
- 每个 Vault 绑定独立的 `template`（内置 `llm`、`stem`、`algo`、`general` 四套预设），动态定义卡片称呼（`cardName`）、笔记演进标签（`noteTags`）与卡片栏目（`cardDimensions`，额外栏目落盘在 `customFields`）。
- 复习卡带 `due` 到期日，按 `again` / `hard` / `good` 三档打分自动排期（1 / 3 / 7 天后）。
- **掌握度统一汇总**：有复习卡的节点由卡片自动汇总掌握度（取已测卡片最弱一档，若仍有未测卡片则最高封顶“熟悉”）；无复习卡的节点才允许手动设置。

### 2.5 多知识库、导图导入与零 Token PDF 本地切片
- `.llm-mindmap/` 下支持多个独立 Vault，互不干扰。
- 支持 `.xmind` 与 Markdown 大纲导入为新 Vault 或合并为现有节点的子树。
- PDF 上传后本地落盘并通过可选依赖 `pdfjs-dist` 生成目录骨架（`toc.json`）与分节文本，Agent 通过 `llm_mindmap_read_source_section` 按需读取单个小节，避免整篇 PDF 塞爆主会话上下文。

### 2.6 Harness 共享长期记忆与隔离追问会话
- 主会话通过 `systemPrompt.context` 注入导图索引 `<llm-mindmap-index>`；用户在侧栏打开某篇笔记停留 1.5 秒后，动态注入 `<llm-mindmap-focus>`（仅含标题与各节目录，正文按需调用 `llm_mindmap_read` 获取）。
- 后端 `lib/harness-sessions.js` 完整支持锚点/划词隔离会话（创建隔离会话、注入 `<llm-mindmap-anchor>`、仅开放只读工具白名单 `READONLY_TOOLS`、记录 `originSessionId` 与撤销删库后的会话退役）。
- *当前 Beta 状态注记*：`v0.2.0-beta.1` 前端已完成导图画布与活笔记的轻量化改版，前端侧的划词独立追问入口暂未重新挂载（后端接口保持兼容），计划在后续版本中回归整合。

---

## 3. 系统架构与模块划分

### 3.1 后端与宿主集成（`lib/`，Node.js ≥ 22 ESM + Cordis）

| 模块 | 职责 |
| --- | --- |
| `lib/index.js` | Cordis 插件入口（`MindMapHost` / `MindMapService`），注册工具、System Prompt 上下文、Web 路由与 RPC（`writeOverview`、`review`） |
| `lib/tools.js` | 注册 9 个 `llm_mindmap_*` Harness 工具与 JSON Schema 校验 |
| `lib/store.js` | 多 Vault 持久化、事务串行化、乐观锁校验、`undoToken` 快照栈与自动导出触发 |
| `lib/changes.js` | 领域变更纯逻辑（节点/笔记块/升格/卡片/提案/讨论的增删改与 `appliedTarget` 记录） |
| `lib/schema.js` | Zod 数据契约与 Schema v2 校验 |
| `lib/markdown.js` | 章节编号计算、`[[...]]` 引用解析与 Obsidian 双链 Markdown 生成 |
| `lib/markdown-sync.js` | 基于 SHA-256 哈希追踪的非破坏性 Markdown 同步器，保护外部编辑不被覆盖 |
| `lib/web-ui.js` | REST API 路由、`lib/ui/` 静态资源白名单分发、本机 Owner 鉴权与 CSP 响应头 |
| `lib/harness-sessions.js` / `lib/thread-messages.js` | Harness 隔离会话管理、只读工具限制、主会话提问与消息同步 |
| `lib/client.js` | DeepSeek Harness Web 端侧栏挂载、顶栏入口、iframe 生命周期与 `BroadcastChannel` 联动 |
| `lib/attachments.js` / `lib/pdf.js` / `lib/import-map.js` | 附件上传、PDF 本地解析切片与 `.xmind`/`.md` 导入 |
| `lib/standalone.js` | 脱离 Harness 运行的本地独立预览 HTTP 服务（默认 `127.0.0.1:3090`） |

### 3.2 前端（`frontend/` → 编译输出至 `lib/ui/`）

前端采用 **React 19 + TypeScript + Vite + `@xyflow/react`** 构建，编译后静态产物与本地 KaTeX 字体统一输出到 `lib/ui/`，由后端静态资源白名单直接托管（无外部 CDN 依赖）：

- **主壳与路由状态**：`main.tsx`（含 `ErrorBoundary`）、`App.tsx`（全局状态、Revision 冲突处理、快捷键、`BroadcastChannel` 监听）、`TopBar.tsx`（多 Vault 切换、四主视图导航、搜索与 AI 调研入口）。
- **导图与大纲**：`MindMapCanvas.tsx`、`MindMapNode.tsx`、`lib/layout.ts`（React Flow 树形布局、跨节点引用边、待审 Diff 叠加、大纲列表、聚焦与折叠）。
- **活笔记与渲染**：`NoteDrawer.tsx`（分节读写、升格弹窗、`obsidian://open` 联动）、`MarkdownContent.tsx`、`lib/markdown.ts`（Marked 扩展 + DOMPurify 白名单消毒 + KaTeX 公式 + 动态小节编号）、`lib/highlight.ts`（highlight.js 按需语言注册）。
- **审阅、复习与资料库**：`CanvasProposalDrawer.tsx`、`ProposalsView.tsx`、`ProposalPreviewBody.tsx`、`lib/proposalLanding.ts`、`ReviewView.tsx`、`LibraryView.tsx`、`Modals.tsx`。

### 3.3 打包与测试
- `scripts/pack-dsh.mjs`：自动运行 `npm run build:ui`，组装插件包、将 `@deepseek-ai/cordis` 规范写入发布 `package.json`，生成 `.tgz` 并对压缩包内所有必需文件与 `allowedUiFile` 白名单匹配做完整性自检。
- `tests/plugin.test.js`：基于 Node.js 内置 `node:test` 覆盖示例库加载、节点移动/撤销/防环、小节插排与升格引用迁移、复习排期、提案编辑采纳、`appliedTarget` 落点与非破坏性 Markdown 同步。

---

## 4. 数据一致性与安全边界

1. **乐观并发控制**：写接口携带 `expectedRevision`；多会话并发修改同一 Vault 时服务端返回 `409`，前端刷新最新状态并提示重试，防止静默覆盖。
2. **可撤销事务**：删除节点/小节/讨论与节点移动等破坏性操作在服务端保存操作前快照并签发 `undoToken`，在无后续新改动前提下支持一键回滚。
3. **非破坏性 Markdown 导出同步**：`lib/markdown-sync.js` 为每个已导出文件记录上一次导出的 SHA-256 哈希；若目标文件在磁盘上已被外部工具（如 Obsidian）修改，则跳过覆盖，中断恢复或双端并发写时保留 `.conflict-*.md` 副本。
4. **权限与内容安全**：
   - 独立 HTTP 模式下校验本机 loopback 与同源请求（拒绝跨站与代理转发头）；Harness 模式下复用 `ctx.connection` / RPC Principal 校验本机 Owner 身份。
   - 隔离追问会话通过 `agent.ctx.tools.restrict({ allow: READONLY_TOOLS })` 与工具执行前双重鉴权强制限制为只读。
   - 前端 Markdown 渲染经原始 HTML 转义 + `DOMPurify` 白名单过滤，HTTP 响应附带 `X-Content-Type-Options: nosniff`、`X-Frame-Options: SAMEORIGIN` 与 CSP 策略。
