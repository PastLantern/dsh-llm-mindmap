# 大模型知识库（静态 Markdown 版）

本目录收录了 `dsh-llm-mindmap` 内置大模型知识库的静态 Markdown 导出版本，包含 **15 篇节点笔记**（[`nodes/`](./nodes/)）与 **11 张配套题卡**（[`problems/`](./problems/)），可直接在 GitHub 浏览或作为 Obsidian 知识库参考。

> 返回项目主页与插件安装说明：[`../README.md`](../README.md) · 从总览节点开始阅读：[`nodes/llm-root.md`](./nodes/llm-root.md)

## 知识库目录

| 主题 | 节点笔记 | 配套题卡 |
| --- | --- | --- |
| [模型架构](./nodes/cat-arch.md) | [GQA](./nodes/node-gqa.md)、[RoPE](./nodes/node-rope.md)、[RMSNorm 与 SwiGLU](./nodes/node-norm.md) | [实现 GQA](./problems/prob-gqa-code.md)、[推导 KV 开销](./problems/prob-kv-comp.md)、[推导 RoPE](./problems/prob-rope-math.md)、[计算 SwiGLU 参数量](./problems/prob-norm-swiglu.md) |
| [后训练](./nodes/cat-post.md) | [SFT 与 LoRA](./nodes/node-sft.md)、[PPO、DPO 与 GRPO](./nodes/node-grpo.md) | [SFT 与 LoRA 排查](./problems/prob-sft-lora.md)、[比较对齐算法](./problems/prob-rl-grpo.md) |
| [推理系统](./nodes/cat-sys.md) | [KV Cache 与 vLLM](./nodes/node-vllm.md) | [估算显存与吞吐](./problems/prob-kv-roofline.md)、[判断前缀缓存命中](./problems/prob-prefix-caching.md) |
| [Agent 与 Harness](./nodes/cat-agent.md) | [递归自我改进](./nodes/node-rsi.md)、[闭环与护栏](./nodes/node-rsi-notes.md)、[论文导读](./nodes/node-rsi-papers.md)、[长会话缓存与隔离](./nodes/node-harness.md) | [长会话缓存设计](./problems/prob-harness-cache.md)、[设计自我改进评估](./problems/prob-rsi-guard.md)、[推导 STaR](./problems/prob-rsi-star.md) |

## 许可

本目录下的知识库文字与题卡内容采用 [CC BY 4.0](../LICENSE) 许可。
