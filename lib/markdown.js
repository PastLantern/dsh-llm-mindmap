import { nodeMastery, parseRef, REF_PATTERN } from './changes.js';

const label = value => value.replace(/[\[\]|#^\r\n]/g, ' ').replace(/\s+/g, ' ').trim();
const nodeLink = node => `[[nodes/${node.id}|${label(node.title)}]]`;
const problemLink = problem => `[[problems/${problem.id}|${label(problem.title)}]]`;
const list = values => values.length ? values.map(value => `- ${value}`).join('\n') : '（暂无）';
const MASTERY = { untested: '未测', weak: '待攻克', assisted: '熟悉', mastered: '已掌握' };
const KIND = { concept: '知识点', notes: '核心笔记', paper: '论文合集', repo: '开源项目', hub: '专题目录' };

function sources(doc, refs = []) {
  return refs.flatMap(ref => {
    const asset = doc.assets.find(value => value.id === ref.assetId);
    if (!asset) return [];
    const link = asset.kind === 'image' ? `![[../${asset.relativePath}]]`
      : `[[../${asset.relativePath}|${label(ref.caption ?? asset.filename)}]]`;
    return [ref.sourceRef ? `${link} · ${ref.sourceRef}` : link];
  });
}

/** 小标题自带的手写编号，导出时去掉，编号统一由「## N 节标题」给出。 */
const MANUAL_NUM = /^\s*(?:第\s*[0-9一二三四五六七八九十百]+\s*[章节部分步条点]\s*[、.．:：]?\s*|§\s*[0-9]+(?:\.[0-9]+)*\s*|[0-9]+(?:\.[0-9]+)+\s+|[0-9]+(?:\.[0-9]+)*\s*[.、．)）](?![0-9])\s*|[(（]\s*[0-9一二三四五六七八九十]+\s*[)）]\s*|[一二三四五六七八九十]+\s*[、.．]\s*)/;
export function stripNumber(text) {
  const value = String(text ?? '');
  const match = MANUAL_NUM.exec(value);
  if (!match) return value;
  const rest = value.slice(match[0].length);
  return rest.trim() ? rest : value;
}

/** 一篇笔记的各节：1 是核心框架，之后每个笔记块（含子节点引用）依次编号。 */
export function noteSections(doc, node) {
  const sections = [{ key: 'overview', num: '1', title: '核心框架', source: node.note.overview }];
  for (const block of node.note.blocks) {
    const num = String(sections.length + 1);
    if (block.kind === 'subnode_ref') {
      const child = doc.nodes.find(item => item.id === block.linkedNodeId);
      if (child) sections.push({ key: block.id, num, title: child.title, child, block });
    } else sections.push({ key: block.id, num, title: block.title, source: block.content, block });
  }
  return sections;
}

/** 一节正文里的小标题编号：最高一级是 N.1、N.2，下一级是 N.1.1。 */
export function sectionHeadings(source, num) {
  const lines = String(source ?? '').replace(/```[\s\S]*?```/g, '').split(/\r?\n/);
  const found = lines.map(line => /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)).filter(Boolean);
  if (!found.length) return [];
  const top = Math.min(...found.map(match => match[1].length));
  let first = 0;
  let second = 0;
  return found.map(match => {
    const depth = match[1].length - top;
    let number = '';
    if (depth === 0) { first++; second = 0; number = `${num}.${first}`; } else if (depth === 1) { second++; number = `${num}.${first || 1}.${second}`; }
    return { depth, number, text: stripNumber(match[2]), raw: match[2] };
  });
}

function sectionHeading(section) {
  return `${section.num} ${label(section.title)}${section.block?.tag && !section.child ? ' · ' + label(section.block.tag) : ''}`;
}

function resolveRefs(doc, text, contextId) {
  return String(text ?? '').replace(REF_PATTERN, (match, spec) => {
    const ref = parseRef(spec, contextId);
    const target = doc.nodes.find(node => node.id === ref.nodeId);
    if (!ref.blockId) return target ? nodeLink(target) : match;
    if (!target) return '（失效引用）';
    const section = noteSections(doc, target).find(item => item.key === ref.blockId);
    if (!section) return '（失效引用）';
    if (section.child && !ref.heading) return `[[nodes/${section.child.id}|§${section.num} ${label(section.child.title)}]]`;
    if (ref.heading) {
      const heading = sectionHeadings(section.source, section.num).find(item => item.text.trim() === ref.heading || item.raw.trim() === ref.heading);
      if (!heading) return '（失效引用）';
      return `[[nodes/${target.id}#${label(heading.text)}|§${heading.number || section.num} ${label(heading.text)}]]`;
    }
    return `[[nodes/${target.id}#${sectionHeading(section)}|§${section.num} ${label(section.title)}]]`;
  });
}

/** 正文里的小标题降两级，放在「## N 节标题」下面。 */
function demote(text) {
  let fenced = false;
  return String(text ?? '').split('\n').map(line => {
    if (/^\s{0,3}(```|~~~)/.test(line)) fenced = !fenced;
    if (fenced) return line;
    const head = /^(#{1,4})\s+(.*)$/.exec(line);
    return head ? `##${head[1]} ${stripNumber(head[2])}` : line;
  }).join('\n');
}

export function markdownFiles(doc, vaultName) {
  const files = {};
  const cardName = doc.template.cardName || '复习卡';
  const graph = ['```mermaid', 'mindmap'];
  const outline = [];
  const nodes = new Map(doc.nodes.map(node => [node.id, node]));
  const walk = (parentId, depth) => {
    for (const node of doc.nodes.filter(value => value.parentId === parentId)) {
      graph.push(`${'  '.repeat(depth + 1)}${node.id.replace(/-/g, '_')}["${node.title.replace(/["<>\r\n]/g, ' ')}"]`);
      const links = doc.problems.filter(problem => problem.nodeId === node.id).map(problemLink);
      outline.push(`${'  '.repeat(depth)}- ${nodeLink(node)} — ${node.summary}${links.length ? ' ｜ ' + links.join(' · ') : ''}`);
      walk(node.id, depth + 1);
    }
  };
  walk(null, 0);
  files['INDEX.md'] = [`# ${vaultName}`, `模板：${doc.template.name}`, [...graph, '```'].join('\n'), outline.join('\n')].join('\n\n') + '\n';
  for (const node of doc.nodes) {
    const threads = doc.anchoredThreads.filter(thread => thread.nodeId === node.id);
    const parts = [`# ${node.title}`];
    if (node.parentId) parts.push(`上级：${nodeLink(nodes.get(node.parentId))}`);
    parts.push(`掌握度：${MASTERY[nodeMastery(doc, node)]} · 形态：${KIND[node.nodeKind] ?? node.nodeKind}`);
    if (node.summary) parts.push(`> ${node.summary}`);
    if (node.keyFormula) parts.push(`$$${node.keyFormula}$$`);
    if (threads.length) parts.push(`> 附 ${threads.length} 条隔离讨论（未混入正文）`);
    for (const section of noteSections(doc, node)) {
      parts.push(`## ${sectionHeading(section)}`);
      if (section.child) parts.push(`子节点：${nodeLink(section.child)} — ${section.child.summary}`);
      else {
        parts.push(demote(resolveRefs(doc, section.source, node.id)) || '（空）');
        parts.push(...sources(doc, section.key === 'overview' ? node.note.assetRefs : section.block.assetRefs));
      }
    }
    const referenced = new Set(node.note.blocks.filter(block => block.kind === 'subnode_ref').map(block => block.linkedNodeId));
    const others = doc.nodes.filter(item => item.parentId === node.id && !referenced.has(item.id));
    if (others.length) parts.push('## 下级笔记', list(others.map(child => `${nodeLink(child)}${child.summary ? ' — ' + child.summary : ''}`)));
    const links = doc.problems.filter(problem => problem.nodeId === node.id).map(problemLink);
    if (links.length) parts.push(`## ${cardName}`, list(links));
    files[`nodes/${node.id}.md`] = parts.filter(Boolean).join('\n\n') + '\n';
  }
  for (const problem of doc.problems) {
    const parts = [`# ${problem.title}`, nodeLink(nodes.get(problem.nodeId)), `掌握度：${MASTERY[problem.mastery]}${problem.due ? ` · 下次复习：${problem.due}` : ''}`];
    for (const dimension of doc.template.cardDimensions) {
      parts.push(`## ${dimension.title}`);
      if (dimension.key === 'canonical') {
        parts.push(problem.canonicalQuestion, problem.canonicalAnswer);
      } else if (dimension.key === 'variants') {
        parts.push(...problem.variants.map(variant => [
          `### ${variant.title}`, `- 追问：${variant.prompt}`, `- 关键变化：${variant.keyDiff}`, `- 解析：${variant.answerNotes}`,
        ].join('\n')));
        if (!problem.variants.length) parts.push('（暂无）');
      } else {
        const value = ['triggerCues', 'solutionSteps'].includes(dimension.key) ? problem[dimension.key] : problem.customFields[dimension.key];
        parts.push(Array.isArray(value) ? list(value) : value || '（暂无）');
      }
    }
    parts.push(...sources(doc, problem.assetRefs));
    files[`problems/${problem.id}.md`] = parts.filter(Boolean).join('\n\n') + '\n';
  }
  return files;
}
