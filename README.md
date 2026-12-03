# DeepSeek Harness 伴学导图 (`dsh-llm-mindmap`)

面向 **DeepSeek Harness (`@deepseek-ai/dsh`)** 的双端知识导图与学习沉淀插件。它把**思维导图 / 大纲视图**、**按节编号的演进式活笔记**、**AI 提案审核队列**、**到期复习卡**和 **Obsidian 双链 Markdown 同步**整合在本地工作区，并附带一份可直接在线阅读的大模型知识库。

- **最新预览版（Pre-release）**：[`v0.2.0-beta.1`](https://github.com/PastLantern/dsh-llm-mindmap/releases/tag/v0.2.0-beta.1) · [下载插件包 (`dsh-llm-mindmap-0.2.0-beta.1.tgz`)](https://github.com/PastLantern/dsh-llm-mindmap/releases/download/v0.2.0-beta.1/dsh-llm-mindmap-0.2.0-beta.1.tgz)（React Flow 轻量化界面、提案落点可视化、Obsidian 原生打开、公式与代码高亮、防覆盖 Markdown 同步）
- **当前稳定版（Latest）**：[`v0.1.1`](https://github.com/PastLantern/dsh-llm-mindmap/releases/tag/v0.1.1) · [macOS 安装包](https://github.com/PastLantern/dsh-llm-mindmap/releases/download/v0.1.1/dsh-llm-mindmap-0.1.1.tgz) · [Windows 安装包](https://github.com/PastLantern/dsh-llm-mindmap/releases/download/v0.1.1/dsh-llm-mindmap-0.1.1-win.1.tgz)
- **延伸文档**：[架构设计 (`DESIGN.md`)](./DESIGN.md) · [大模型知识库 (`knowledge-base/`)](./knowledge-base/README.md)

---

## 核心功能

### 1. 导图画布与大纲双视图
- **水平交互导图**：基于 React Flow 构建，支持平滑缩放、子树折叠、小地图、按掌握度筛选与跨节点双链引用连线开关，并可一键切换为「大纲」视图。
- **聚焦与编辑**：支持行内重命名、「仅看当前」（收起同级兄弟节点聚焦当前分支）、直属子节点显隐管理与服务端快照撤销。
- **常用操作**：单击选中节点，双击打开右侧活笔记抽屉；画布下 `Shift+Enter` 新建子节点、`Enter` 新建同级节点、`F2` 重命名、`Delete`/`Backspace` 删除（可撤销），全局 `Ctrl+K`（macOS `Cmd+K`）快速搜索，`Esc` 关闭弹窗或退出笔记全屏。

### 2. 按节编号的活笔记与 Obsidian 原生联动
- **稳定骨架 + 演进小节**：每篇笔记固定以 `§1` 为核心框架，后续演进块自动按位置编号为 `§2, §3...`，块内小标题自动编排为 `N.1` / `N.1.1`，无需手写编号。
- **动态引用与一键升格**：支持 `[[节点ID#笔记块ID>小标题]]` 跨节引用，重排或升格后编号自动同步更新；当某一小节长成独立专题时，可一键**升格为子节点**，原位置保留单源同步引用卡片。
- **公式与代码高亮**：内置本地打包的 KaTeX（支持 `$$...$$`、`\[...\]`、`$...$`、`\(...\)` 四种写法）和 18 种常用语言的代码高亮与一键复制，离线可用。
- **Obsidian 直达**：自动同步导出到工作区的 Obsidian 双链 Markdown 目录，笔记抽屉支持通过 `obsidian://open` 一键在 Obsidian 中打开当前节点或总索引 `INDEX.md`。

### 3. AI 提案审核与落点可视化
- **先审后入库**：Agent 通过 `llm_mindmap_propose_*` 工具提议的新建/更新节点、追加笔记块、升格节点、新增复习卡与追加变式，统一进入「AI 待审」队列，不静默修改权威笔记。
- **落点预演与入库定位**：审阅前在画布 Diff 提示和预览抽屉中清晰展示目标父路径、目标 `§N` 节位与升格关系，支持行内微调后再采纳；采纳后记录精确落点并高亮跳转定位。
- **AI 调研成图与对话收纳**：顶栏提供「AI 调研成图」入口，在 Harness 主会话中也可点击回答下方的「存到导图」进入草稿或待审队列。

> **关于 `v0.2.0-beta.1` 轻量化改版的说明**：当前 `v0.2.0-beta.1` 优先重构了导图画布、活笔记与提案落点体验；划词独立追问的后端会话隔离能力仍完整保留，前端独立追问入口将在后续版本中重新整合。若现在需要划词独立追问交互，可先安装稳定版 `v0.1.1`。

### 4. 复习卡与资料库
- **主动回忆复习卡**：按到期日排期（先回忆后揭晓答案），三档打分自动计算下次复习时间（1 / 3 / 7 天后）；含复习卡的节点掌握度自动由卡片汇总。
- **PDF 论文本地切片**：上传 PDF 后在本地提取目录骨架与分节文本（需安装可选依赖 `pdfjs-dist`），按需读取单节内容或发起整篇提案拆解，减少主会话 Token 消耗。
- **多知识库与自定义学科模板**：支持多 Vault 独立管理，内置「大模型 / CS 工程」「理工科 / 数学物理」「算法竞赛 / LeetCode」「通识概念辨析」4 套学科模板，可自由定制笔记标签与卡片维度，并支持 `.xmind` / `.md` 导图导入。

---

## 安装与使用

需要 **Node.js 22+**；如需作为插件挂载到 DeepSeek Harness，还需安装 `dsh` 命令行工具。所有预构建 `.tgz` 安装包统一托管在 [GitHub Releases](https://github.com/PastLantern/dsh-llm-mindmap/releases)。

### 方式一：下载预构建包安装到 DeepSeek Harness

#### 安装 `v0.2.0-beta.1` 预览版

从 [v0.2.0-beta.1 Release](https://github.com/PastLantern/dsh-llm-mindmap/releases/tag/v0.2.0-beta.1) 下载 `dsh-llm-mindmap-0.2.0-beta.1.tgz` 到 `Downloads` 后执行：

- **Windows (PowerShell)**：
  ```powershell
  $bundle = Join-Path $HOME 'Downloads/dsh-llm-mindmap-0.2.0-beta.1.tgz'
  dsh.cmd plugin --profile web add ($bundle -replace '\\', '/')
  dsh.cmd --profile web --no-open
  ```
- **macOS / Linux**：
  ```sh
  dsh plugin --profile web add "$HOME/Downloads/dsh-llm-mindmap-0.2.0-beta.1.tgz"
  dsh --profile web --no-open
  ```

#### 安装 `v0.1.1` 稳定版

从 [v0.1.1 Release](https://github.com/PastLantern/dsh-llm-mindmap/releases/tag/v0.1.1) 下载对应系统安装包（macOS：`dsh-llm-mindmap-0.1.1.tgz`，Windows：`dsh-llm-mindmap-0.1.1-win.1.tgz`）到 `Downloads` 后执行：

- **macOS**：
  ```sh
  dsh plugin --profile web add "$HOME/Downloads/dsh-llm-mindmap-0.1.1.tgz"
  dsh --profile web --no-open
  ```
- **Windows (PowerShell)**：
  ```powershell
  $bundle = Join-Path $HOME 'Downloads/dsh-llm-mindmap-0.1.1-win.1.tgz'
  dsh.cmd plugin --profile web add ($bundle -replace '\\', '/')
  dsh.cmd --profile web --no-open
  ```

> 若 Windows 下命令为 `dsh.exe`，将上述 `dsh.cmd` 替换为 `dsh.exe`。也可以在 Harness 的「插件 → 添加插件」中直接粘贴 `.tgz` 的绝对路径，启用后按提示重启当前 profile。打开 Harness 后，从会话顶栏的导图图标或右侧栏「+ → 伴学导图」进入；首次在空白工作区启动会自动载入「大模型知识库」和「算法面试刷题库」两个示例。

### 方式二：从 `main` 源码自行构建打包

```sh
git clone https://github.com/PastLantern/dsh-llm-mindmap.git
cd dsh-llm-mindmap
npm install
npm --prefix frontend install
npm run pack:win
```

`npm run pack:win` 会先编译最新前端界面到 `lib/ui/`，生成 `dsh-llm-mindmap-0.2.0-beta.1.tgz` 并自动校验包内静态资源与配置清单。

### 方式三：本地独立预览（无需安装 Harness）

只想体验导图、活笔记、提案审核、复习卡与资料库，可直接从源码启动本地服务：

```sh
npm install
npm start
```

或解压 `.tgz` 安装包后在 `package/` 目录执行 `npm install --omit=dev && npm start`。启动后访问 [http://127.0.0.1:3090/llm-mindmap](http://127.0.0.1:3090/llm-mindmap)（可通过环境变量 `MINDMAP_PORT` 指定端口）。AI 对话、工具调用与宿主会话联动需在 DeepSeek Harness 中使用。

---

## 大模型知识库

仓库 [`knowledge-base/`](./knowledge-base/README.md) 目录收录了 **15 篇节点笔记**和 **11 张配套题卡**，可直接在 GitHub 浏览，从[总览](./knowledge-base/nodes/llm-root.md)进入或按主题查阅：

| 主题 | 节点笔记 | 配套题卡 |
| --- | --- | --- |
| [模型架构](./knowledge-base/nodes/cat-arch.md) | [GQA](./knowledge-base/nodes/node-gqa.md)、[RoPE](./knowledge-base/nodes/node-rope.md)、[RMSNorm 与 SwiGLU](./knowledge-base/nodes/node-norm.md) | [实现 GQA](./knowledge-base/problems/prob-gqa-code.md)、[推导 KV 开销](./knowledge-base/problems/prob-kv-comp.md)、[推导 RoPE](./knowledge-base/problems/prob-rope-math.md)、[计算 SwiGLU 参数量](./knowledge-base/problems/prob-norm-swiglu.md) |
| [后训练](./knowledge-base/nodes/cat-post.md) | [SFT 与 LoRA](./knowledge-base/nodes/node-sft.md)、[PPO、DPO 与 GRPO](./knowledge-base/nodes/node-grpo.md) | [SFT 与 LoRA 排查](./knowledge-base/problems/prob-sft-lora.md)、[比较对齐算法](./knowledge-base/problems/prob-rl-grpo.md) |
| [推理系统](./knowledge-base/nodes/cat-sys.md) | [KV Cache 与 vLLM](./knowledge-base/nodes/node-vllm.md) | [估算显存与吞吐](./knowledge-base/problems/prob-kv-roofline.md)、[判断前缀缓存命中](./knowledge-base/problems/prob-prefix-caching.md) |
| [Agent 与 Harness](./knowledge-base/nodes/cat-agent.md) | [递归自我改进](./knowledge-base/nodes/node-rsi.md)、[闭环与护栏](./knowledge-base/nodes/node-rsi-notes.md)、[论文导读](./knowledge-base/nodes/node-rsi-papers.md)、[长会话缓存与隔离](./knowledge-base/nodes/node-harness.md) | [长会话缓存设计](./knowledge-base/problems/prob-harness-cache.md)、[设计自我改进评估](./knowledge-base/problems/prob-rsi-guard.md)、[推导 STaR](./knowledge-base/problems/prob-rsi-star.md) |

---

## 本地数据与安全同步

所有学习数据保存在当前工作区的 `.llm-mindmap/` 目录下：

- `.llm-mindmap/vaults.json`：多知识库注册表与当前激活 Vault。
- `.llm-mindmap/vaults/<id>/mindmap.v2.json`：导图节点、活笔记、复习卡、待审提案与附件元数据。
- `.llm-mindmap/vaults/<id>/markdown/`：同步生成的 Obsidian 兼容目录（含 `INDEX.md`、`nodes/` 与 `problems/`）。

导出同步基于文件内容 SHA-256 哈希比对（见 `lib/markdown-sync.js`）：**如果在 Obsidian 或其他编辑器中手工改动了导出的 Markdown 文件，插件不会静默覆盖你的外部修改**，发生异常中断或双端冲突时也会安全保留文件副本。

---

## 仓库结构与开发命令

```text
.
├── frontend/                  # React 19 + TypeScript + Vite + React Flow 前端源码
├── lib/                       # Node.js 后端服务、Harness 工具/会话集成、存储与同步
│   └── ui/                    # 构建产出的前端静态资源（供插件与独立预览加载）
├── skills/mindmap-architect/  # Agent 伴学导图组织 Skill 规范
├── scripts/pack-dsh.mjs       # 前端构建、.tgz 插件打包与自检脚本
├── tests/plugin.test.js       # 后端 API、事务、同步与撤销自动化测试
├── knowledge-base/            # 内置大模型知识库静态 Markdown（nodes/ & problems/）
├── cordis.patch.yml           # DeepSeek Harness Cordis 插件挂载配置
├── DESIGN.md                  # V2 架构设计文档
└── README.md                  # 项目说明与安装指南
```

常用开发命令：

| 命令 | 说明 |
| --- | --- |
| `npm run dev:ui` | 启动 Vite 前端开发服务器 |
| `npm run build:ui` | 执行 TypeScript 校验并构建前端至 `lib/ui/` |
| `npm start` | 启动本地独立预览服务（默认 `http://127.0.0.1:3090/llm-mindmap`） |
| `npm test` | 运行 `node --test tests/plugin.test.js` 后端自动化测试 |
| `npm run pack:win` | 构建前端并生成经过自检的 DeepSeek Harness `.tgz` 插件包 |

---

## 许可

- 仓库内置的知识库笔记与题卡文字（`knowledge-base/`）采用 [CC BY 4.0](./LICENSE)。
- 插件源码与安装包在 `package.json` 中声明采用 **MIT** 许可；随包分发的第三方组件遵循其各自许可。
