function clip(text, max = 140) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max) + '…' : s;
}

function firstSentence(text) {
  const clean = String(text ?? '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/\$\$[\s\S]*?\$\$/g, '')
    .replace(/[#>*`]/g, '')
    .trim();
  const line = clean.split(/\r?\n/).find(l => l.trim().length > 8) || clean;
  return clip(line, 120);
}

export async function buildMockReply(doc, thread, question) {
  await new Promise(resolve => setTimeout(resolve, 420));

  const node = doc.nodes.find(n => n.id === thread.nodeId);
  const block = thread.blockId && thread.blockId !== 'overview'
    ? node?.note.blocks.find(b => b.id === thread.blockId)
    : null;
  const problem = thread.problemId
    ? doc.problems.find(p => p.id === thread.problemId)
    : null;

  const q = String(question ?? '').trim();
  const qLower = q.toLowerCase();
  const userTurns = thread.messages.filter(m => m.role === 'user').length;
  const nodeTitle = node?.title ?? '当前知识点';
  const secTitle = thread.blockId === 'overview' ? '核心框架' : block?.title ?? problem?.title ?? nodeTitle;
  const quoteText = thread.quote?.text;
  const formulaLine = node?.keyFormula ? `\n\n结合核心公式：$$${node.keyFormula}$$\n` : '';

  const contextLead = quoteText
    ? `针对你在「**${nodeTitle} · ${secTitle}**」选中的原句：\n> “${clip(quoteText, 160)}”\n\n`
    : problem
      ? `围绕复习卡「**${problem.title}**」（所属节点：**${nodeTitle}**）：\n\n`
      : `仅围绕「**${nodeTitle} · ${secTitle}**」的隔离上下文：\n\n`;

  let body = '';

  if (/类比|通俗|白话|直观|直觉|怎么理解|啥意思/.test(q)) {
    body = [
      `### 用直觉类比来理解「${quoteText ? clip(quoteText, 24) : secTitle}」`,
      `可以把 **${nodeTitle}** 想象成一个带有“结构化约束”的流水线：`,
      `- **为什么不能省掉这一步**：如果用最朴素的全局做法，代价会随规模二次暴涨；这里的机制相当于提前把不变的部分抽出来做局部化或压缩。`,
      quoteText
        ? `- **回到你划的那句话**：*“${clip(quoteText, 70)}”* 本质上就是在划定**性能收益与信息保真度之间的临界边界**。`
        : `- **核心抓手**：${node?.summary || firstSentence(block?.content || node?.note.overview || '')}`,
      '',
      `如果把这段精炼成笔记，可以记一句：**先保住核心不变量（${node?.summary || secTitle}），再通过局部近似换取工程吞吐。**`,
    ].join('\n');
  } else if (/坑|反例|边界|失效|报错|bug|陷阱|误区|注意/.test(q)) {
    body = [
      `### 工程落地与边界坑点排查`,
      `在「${nodeTitle}」的实际实现或面试追问里，最容易踩的 3 个坑是：`,
      `1. **维度/布局隐式假设不一致**：理论推导数学等价，但落到张量内存排布或权重转换时，如果配对顺序/stride 错位就会直接输出乱码或精度崩塌。`,
      `2. **忽略极端尺度的退化**：在小上下文或小 batch 下看不出差异，一旦拉长序列或进入 Decode 阶段，原本被掩盖的开销或分布偏移会被成倍放大。`,
      `3. **评估/约束没有结构性隔离**：${problem?.triggerCues?.[0] ? `重点留意题眼「${problem.triggerCues[0]}」` : '不能靠口头提示代替硬约束，必须在机制层面切断串扰通道'}。`,
    ].join('\n');
  } else if (/推导|公式|证明|数学|原理|为什么|why|how/.test(qLower)) {
    const excerpt = block?.content ? firstSentence(block.content) : firstSentence(node?.note.overview || '');
    body = [
      `### 原理拆解与关键推导线索`,
      excerpt ? `这一节的核心前置条件是：*${excerpt}*` : '',
      formulaLine.trim(),
      `- **第一步（对齐不变性）**：先把位置/尺度相关的变量从主计算流里分离出来，保证内积或归一化只依赖目标相对关系。`,
      `- **第二步（复杂度消元）**：利用矩阵结合律或稀疏分块结构，把原本 $O(d^2)$ 或 $O(S^2)$ 的算子改写成 $O(d)$ 逐元素或复用 Cache 的形式。`,
      quoteText ? `- **呼应原句**：这就是为什么原句强调「${clip(quoteText, 60)}」。` : '',
    ].filter(Boolean).join('\n');
  } else if (/代码|实现|pytorch|python|kernel|伪代码/.test(qLower)) {
    body = [
      `### 最小可验证实现骨架（参考）`,
      `\`\`\`python`,
      `def verify_isolated_step(q, k, cos, sin):`,
      `    # 仅保留关键张量变换形状注释，避免在无关上下文里展开冗余模板`,
      `    # q, k: [batch, heads, seq_len, head_dim]`,
      `    q_half = torch.cat((-q[..., q.shape[-1]//2:], q[..., :q.shape[-1]//2]), dim=-1)`,
      `    return (q * cos) + (q_half * sin)`,
      `\`\`\``,
      `注意核对最后两维的广播形状（head 维与 seq_len 维）是否与 KV Cache 写入阶段一致。`,
    ].join('\n');
  } else if (/考我|出题|测测|变式|面试|quiz/.test(qLower)) {
    body = [
      `### 给你的随堂追问（检验是否真理解）`,
      `**问题**：假设我们在「${secTitle}」的基础上把规模扩大 8 倍，但显存/步数预算不变，原本方案最先崩溃的是哪一环？你会优先改哪个参数或结构？`,
      '',
      `> 💡 试着先自己口头答一遍：1）指出瓶颈项；2）给出修改代价最小的补救方案；发给我我来帮你核对。`,
    ].join('\n');
  } else if (/总结|归纳|提炼|笔记|卡片/.test(q)) {
    body = [
      `### 可直接收进导图的精华结论`,
      `- **一句话骨架**：${node?.summary || secTitle}。`,
      quoteText ? `- **关键依据**：${clip(quoteText, 100)}。` : '',
      `- **适用边界**：仅在满足前提假设时成立；跨阶段切换时需显式校准超参。`,
      '',
      `你可以直接点这条回答下方的 **「✨ 存到导图」**，把它变成待审小节卡片。`,
    ].filter(Boolean).join('\n');
  } else {
    const contextSnippet = problem?.canonicalAnswer
      ? firstSentence(problem.canonicalAnswer)
      : firstSentence(block?.content || node?.note.overview || '');
    body = [
      `关于你的追问「**${clip(q, 50)}**」（第 ${userTurns} 轮独立讨论）：`,
      '',
      contextSnippet ? `结合当前锚点材料中的关键点（*${contextSnippet}*）：` : '',
      formulaLine.trim(),
      `- **直接回答**：这里的决定性因素在于**是否打破了原有计算路径的局部平衡**。在隔离上下文里只看「${secTitle}」这一层，优先抓住输入/状态之间的依赖方向，就能判断改动会不会引发下游连锁退化。`,
      `- **继续深挖建议**：你可以追问「用通俗类比讲一遍」「有哪些常见坑点」「给我出一道面试追问」，或者点下方 **「✨ 存到导图」** 把刚才理清的结论沉淀下来。`,
    ].filter(Boolean).join('\n');
  }

  const footer = `\n\n---\n> 🧪 *本地 Mock 隔离回复（当前仅注入「${nodeTitle} · ${secTitle}」锚点上下文，完全隔离主会话历史；接入 DeepSeek Harness 后自动切换为真实模型回答）*`;
  return contextLead + body + footer;
}
