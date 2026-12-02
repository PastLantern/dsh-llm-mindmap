import seed from './seed-data.json' with { type: 'json' };

const SEED_TIME = '2026-11-21T09:00:00.000Z';
export const TEMPLATE_PRESETS = seed.presets;
export const EXAMPLE_NAMES = { llm: '大模型核心体系', algo: '算法面试刷题库' };

export function createInitialMindMapData(vaultId = 'default-llm', example = 'llm') {
  const data = structuredClone(seed[example]);
  for (const node of data.nodes) {
    node.nodeKind ??= 'concept';
    node.updatedAt = SEED_TIME;
  }
  for (const problem of data.problems) {
    problem.customFields ??= {};
    problem.updatedAt = SEED_TIME;
  }
  for (const proposal of data.proposals) proposal.createdAt = SEED_TIME;
  for (const thread of data.anchoredThreads) {
    thread.updatedAt = thread.createdAt;
    thread.messages = thread.messages.map((message, index) => ({
      ...message, id: thread.id + '-msg-' + (index + 1), createdAt: thread.createdAt,
    }));
    if (thread.quoteText) {
      const { quoteText } = thread;
      const note = data.nodes.find(node => node.id === thread.nodeId).note;
      const source = thread.blockId === 'overview' ? note.overview : note.blocks.find(block => block.id === thread.blockId).content;
      const start = source.indexOf(quoteText);
      if (start < 0) throw new Error('示例引文缺少原句：' + thread.id);
      thread.quote = { id: 'ref-' + thread.id, text: quoteText, start, before: '', after: '', occurrences: 1 };
      delete thread.quoteText;
    }
  }
  return {
    version: 2, vaultId, revision: 1, template: structuredClone(TEMPLATE_PRESETS[example]),
    dispatchTarget: 'isolated', ...data, assets: [],
  };
}
