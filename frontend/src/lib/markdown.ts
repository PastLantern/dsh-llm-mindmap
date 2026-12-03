import { Marked, type TokenizerAndRendererExtension } from 'marked';
import DOMPurify from 'dompurify';
import katex from 'katex';
import { highlightCode } from './highlight';
import type {
  Mastery,
  MindMapDoc,
  MindMapNode,
  NoteBlock,
  ProblemCard,
} from '../types';

export const MASTERY_LABELS: Record<Mastery, string> = {
  untested: '未测',
  weak: '待攻克',
  assisted: '熟悉',
  mastered: '已掌握',
};

export const NODE_KIND_LABELS: Record<MindMapNode['nodeKind'], string> = {
  concept: '知识点',
  notes: '核心笔记',
  paper: '论文合集',
  repo: '开源项目',
  hub: '专题目录',
};

export const PROBLEM_TYPE_LABELS: Record<ProblemCard['problemType'], string> = {
  code: '代码',
  math: '推导',
  diagnosis: '排障',
  tradeoff: '取舍',
  general: '综合',
};

export const PROPOSAL_KIND_LABELS: Record<string, string> = {
  upsert_node: '新建/更新节点',
  append_note_block: '追加笔记小节',
  promote_block: '升格为子节点',
  attach_problem: '新增复习卡',
  append_variant: '追加变式追问',
};

const MASTERY_RANK: Record<'weak' | 'assisted' | 'mastered', number> = {
  weak: 0,
  assisted: 1,
  mastered: 2,
};

export function computeNodeMastery(doc: MindMapDoc, node: MindMapNode): Mastery {
  const cards = doc.problems.filter((p) => p.nodeId === node.id);
  if (!cards.length) return node.mastery;
  const tested = cards.filter((p) => p.mastery !== 'untested');
  if (!tested.length) return 'untested';
  let result = tested.reduce<'weak' | 'assisted' | 'mastered'>(
    (low, card) => {
      const m = card.mastery as 'weak' | 'assisted' | 'mastered';
      return MASTERY_RANK[m] < MASTERY_RANK[low] ? m : low;
    },
    'mastered'
  );
  if (result === 'mastered' && tested.length < cards.length) {
    result = 'assisted';
  }
  return result;
}

export function masteryExplanation(doc: MindMapDoc, node: MindMapNode): string {
  const cards = doc.problems.filter((p) => p.nodeId === node.id);
  if (!cards.length) return '无复习卡，由用户手动设置掌握度';
  const tested = cards.filter((p) => p.mastery !== 'untested');
  if (!tested.length) return `关联 ${cards.length} 张卡片，均未测试`;
  return `由 ${cards.length} 张卡片汇总（已测 ${tested.length} 张，取最弱一档）`;
}

function localDateStr(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function dayNumber(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return Math.round(new Date(y, m - 1, d).getTime() / 864e5);
}

export function dueDays(p: ProblemCard): number {
  const today = dayNumber(localDateStr(new Date()));
  if (p.due) return dayNumber(p.due) - today;
  if (p.mastery === 'weak' || p.mastery === 'untested') return 0;
  const base = p.updatedAt ? dayNumber(localDateStr(new Date(p.updatedAt))) : today;
  return base + (p.mastery === 'assisted' ? 2 : 6) - today;
}

export interface SectionInfo {
  key: string;
  num: number;
  title: string;
  tag: string;
  kind: 'overview' | 'note' | 'subnode_ref';
  content?: string;
  childNode?: MindMapNode;
  block?: NoteBlock;
}

export function getNodeSections(doc: MindMapDoc, node: MindMapNode): SectionInfo[] {
  const out: SectionInfo[] = [
    {
      key: 'overview',
      num: 1,
      title: '核心框架',
      tag: '基础骨架',
      kind: 'overview',
      content: node.note.overview || '',
    },
  ];
  let idx = 2;
  for (const blk of node.note.blocks) {
    if (blk.kind === 'subnode_ref') {
      const child = doc.nodes.find((n) => n.id === blk.linkedNodeId);
      if (child) {
        out.push({
          key: blk.id,
          num: idx++,
          title: child.title,
          tag: blk.tag || '专题引用',
          kind: 'subnode_ref',
          childNode: child,
        });
      }
    } else {
      out.push({
        key: blk.id,
        num: idx++,
        title: blk.title,
        tag: blk.tag || '笔记',
        kind: 'note',
        content: blk.content || '',
        block: blk,
      });
    }
  }
  return out;
}

const MANUAL_NUM =
  /^\s*(?:第\s*[0-9一二三四五六七八九十百]+\s*[章节部分步条点]\s*[、.．:：]?\s*|§\s*[0-9]+(?:\.[0-9]+)*\s*|[0-9]+(?:\.[0-9]+)+\s+|[0-9]+(?:\.[0-9]+)*\s*[.、．)）](?![0-9])\s*|[(（]\s*[0-9一二三四五六七八九十]+\s*[)）]\s*|[一二三四五六七八九十]+\s*[、.．]\s*)/;

function stripManualNumber(text: string): string {
  const m = MANUAL_NUM.exec(text);
  if (!m) return text;
  const rest = text.slice(m[0].length);
  return rest.trim() ? rest : text;
}

export interface HeadingMeta {
  id: string;
  label: string;
  text: string;
  depth: number;
}

export function extractHeadings(markdownText: string, sectionNum?: number): HeadingMeta[] {
  const lines = String(markdownText || '').split(/\r?\n/);
  const raw: Array<{ level: number; text: string }> = [];
  let inCode = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    const m = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (m) {
      raw.push({ level: m[1].length, text: stripManualNumber(m[2]).trim() });
    }
  }
  if (!raw.length) return [];
  const top = Math.min(...raw.map((r) => r.level));
  let first = 0;
  let second = 0;
  return raw.map((r, i) => {
    const depth = r.level - top;
    let label = '';
    if (sectionNum) {
      if (depth === 0) {
        first += 1;
        second = 0;
        label = `${sectionNum}.${first}`;
      } else if (depth === 1) {
        second += 1;
        label = `${sectionNum}.${first || 1}.${second}`;
      }
    }
    return {
      id: `h-${sectionNum ?? 'x'}-${i}`,
      label,
      text: r.text,
      depth,
    };
  });
}

export interface ParsedRef {
  nodeId: string;
  blockId: string | null;
  heading: string | null;
}

export function parseRefSpec(spec: string, contextNodeId: string): ParsedRef {
  const hash = spec.indexOf('#');
  if (hash < 0) return { nodeId: spec.trim() || contextNodeId, blockId: null, heading: null };
  const nid = spec.slice(0, hash).trim() || contextNodeId;
  const rest = spec.slice(hash + 1);
  const arrow = rest.indexOf('>');
  if (arrow < 0) return { nodeId: nid, blockId: rest.trim() || null, heading: null };
  return {
    nodeId: nid,
    blockId: rest.slice(0, arrow).trim() || null,
    heading: rest.slice(arrow + 1).trim() || null,
  };
}

export interface ResolvedRefDisplay {
  valid: boolean;
  label: string;
  targetNodeId: string;
  targetBlockId: string | null;
  heading: string | null;
}

export function resolveRefDisplay(
  doc: MindMapDoc,
  spec: string,
  contextNodeId: string
): ResolvedRefDisplay {
  const parsed = parseRefSpec(spec, contextNodeId);
  const targetNode = doc.nodes.find((n) => n.id === parsed.nodeId);
  if (!targetNode) {
    return {
      valid: false,
      label: `[[${spec}]]`,
      targetNodeId: parsed.nodeId,
      targetBlockId: parsed.blockId,
      heading: parsed.heading,
    };
  }
  const sections = getNodeSections(doc, targetNode);
  const sec = parsed.blockId ? sections.find((s) => s.key === parsed.blockId) : sections[0];
  if (!sec) {
    return {
      valid: true,
      label: targetNode.title,
      targetNodeId: targetNode.id,
      targetBlockId: null,
      heading: null,
    };
  }
  let secLabel = `§${sec.num}`;
  if (parsed.heading && sec.content) {
    const hs = extractHeadings(sec.content, sec.num);
    const match = hs.find(
      (h) => h.text === parsed.heading || h.text.includes(parsed.heading!)
    );
    if (match?.label) {
      secLabel = `§${match.label}`;
    }
  }
  const prefix = targetNode.id === contextNodeId ? '' : `${targetNode.title} · `;
  const suffix = parsed.heading ? ` ${parsed.heading}` : ` ${sec.title}`;
  return {
    valid: true,
    label: `${prefix}${secLabel}${suffix}`,
    targetNodeId: targetNode.id,
    targetBlockId: sec.key,
    heading: parsed.heading,
  };
}

const escapeAttr = (value: string) =>
  String(value).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!)
  );

const KATEX_MACROS: Record<string, string> = {
  '\\R': '\\mathbb{R}',
  '\\E': '\\mathbb{E}',
  '\\N': '\\mathbb{N}',
  '\\Z': '\\mathbb{Z}',
  '\\argmax': '\\operatorname*{argmax}',
  '\\argmin': '\\operatorname*{argmin}',
};

const KATEX_BASE_OPTIONS = {
  throwOnError: false,
  strict: 'ignore' as const,
  trust: false,
  maxExpand: 300,
  maxSize: 20,
  macros: KATEX_MACROS,
};

function findUnescapedMarker(source: string, marker: string): number | undefined {
  let from = 0;
  while (from < source.length) {
    const idx = source.indexOf(marker, from);
    if (idx < 0) return undefined;
    let slashCount = 0;
    for (let i = idx - 1; i >= 0 && source[i] === '\\'; i--) {
      slashCount += 1;
    }
    if (slashCount % 2 === 0) return idx;
    from = idx + marker.length;
  }
  return undefined;
}

const mathExtension = (
  name: string,
  level: 'block' | 'inline',
  pattern: RegExp,
  marker: string,
  options: {
    displayMode?: boolean;
    validate?: (match: RegExpExecArray) => boolean;
  } = {}
): TokenizerAndRendererExtension => {
  const displayMode = options.displayMode ?? level === 'block';
  return {
    name,
    level,
    start(source: string) {
      return findUnescapedMarker(source, marker);
    },
    tokenizer(source: string) {
      const match = pattern.exec(source);
      if (match && (!options.validate || options.validate(match))) {
        return { type: name, raw: match[0], latex: match[1].trim() };
      }
      return undefined;
    },
    renderer(token) {
      const tag = displayMode ? 'div' : 'span';
      const latex = (token as { latex?: string }).latex ?? '';
      return `<${tag} data-md-math="${escapeAttr(latex)}"></${tag}>`;
    },
  };
};

const refExtension: TokenizerAndRendererExtension = {
  name: 'mdRef',
  level: 'inline',
  start(source: string) {
    const idx = source.indexOf('[[');
    return idx < 0 ? undefined : idx;
  },
  tokenizer(source: string) {
    const match = /^\[\[([^\]\n]{1,300})\]\]/.exec(source);
    if (match) {
      return { type: 'mdRef', raw: match[0], spec: match[1] };
    }
    return undefined;
  },
  renderer(token) {
    const spec = (token as { spec?: string }).spec ?? '';
    return `<span data-md-ref="${escapeAttr(spec)}"></span>`;
  },
};

const parser = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html(token) {
      return escapeAttr(token.text);
    },
  },
  extensions: [
    mathExtension('blockFormula', 'block', /^[ \t]{0,6}\$\$([\s\S]+?)\$\$[ \t]*(?:\r?\n|$)/, '$$', {
      displayMode: true,
      validate: (m) => m[1].trim().length > 0,
    }),
    mathExtension('bracketBlockFormula', 'block', /^[ \t]{0,6}\\\[([\s\S]+?)\\\][ \t]*(?:\r?\n|$)/, '\\[', {
      displayMode: true,
      validate: (m) => m[1].trim().length > 0,
    }),
    mathExtension('inlineBlockFormula', 'inline', /^\$\$([^\r\n]+?)\$\$/, '$$', {
      displayMode: true,
      validate: (m) => m[1].trim().length > 0,
    }),
    mathExtension('parenInlineFormula', 'inline', /^\\\(([\s\S]{1,2000}?)\\\)/, '\\(', {
      displayMode: false,
      validate: (m) => !m[1].includes('\n\n') && m[1].trim().length > 0,
    }),
    mathExtension('inlineFormula', 'inline', /^\$(?!\$)([^\r\n$]{1,2000}?)\$(?!\$|\d)/, '$', {
      displayMode: false,
      validate: (m) => m[1].trim().length > 0,
    }),
    refExtension,
  ],
});

const PURIFY_CONFIG = {
  ALLOWED_TAGS: [
    'a', 'p', 'br', 'b', 'strong', 'i', 'em', 'del', 'pre', 'code', 'blockquote',
    'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'td', 'th',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'span', 'div',
  ],
  ALLOWED_ATTR: ['href', 'title', 'class', 'align', 'start', 'data-md-math', 'data-md-ref'],
  ALLOW_DATA_ATTR: false,
};

export function renderMarkdownToElement(
  el: HTMLElement,
  source: string,
  options: {
    doc?: MindMapDoc;
    contextNodeId?: string;
    sectionNum?: number;
    idPrefix?: string;
    onRefClick?: (resolved: ResolvedRefDisplay) => void;
    highlights?: Array<{ threadId: string; text: string }>;
    onHighlightClick?: (threadId: string) => void;
  } = {}
) {
  const rawHtml = parser.parse(String(source ?? '')) as string;
  el.innerHTML = DOMPurify.sanitize(rawHtml, PURIFY_CONFIG);

  // Render KaTeX formulas (supports $$...$$, \[...\], $...$, \(...\))
  for (const node of el.querySelectorAll<HTMLElement>('[data-md-math]')) {
    const latex = node.getAttribute('data-md-math') || '';
    node.setAttribute('aria-label', latex);
    if (latex.length > 3000) {
      node.textContent = latex;
      continue;
    }
    try {
      katex.render(latex, node, {
        ...KATEX_BASE_OPTIONS,
        displayMode: node.tagName === 'DIV',
      });
      if (node.tagName === 'DIV') node.classList.add('mathd');
    } catch {
      node.textContent = latex;
    }
  }

  // Render syntax-highlighted code blocks with language badge and copy button
  for (const codeEl of el.querySelectorAll<HTMLElement>('pre > code')) {
    const pre = codeEl.parentElement;
    if (!pre || pre.parentElement?.classList.contains('md-code-block')) continue;
    const rawCode = codeEl.textContent ?? '';
    const langMatch = /(?:^|\s)language-([a-zA-Z0-9_+-]+)/.exec(codeEl.className);
    const { html, language } = highlightCode(rawCode, langMatch?.[1]);
    codeEl.innerHTML = html;
    codeEl.classList.add('hljs');

    const wrap = document.createElement('div');
    wrap.className = 'md-code-block';

    const head = document.createElement('div');
    head.className = 'md-code-head';

    const langBadge = document.createElement('span');
    langBadge.className = 'md-code-lang';
    langBadge.textContent = language;

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'md-code-copy';
    copyBtn.textContent = '复制';
    copyBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      void navigator.clipboard
        ?.writeText(rawCode)
        .then(() => {
          copyBtn.textContent = '已复制';
          setTimeout(() => {
            copyBtn.textContent = '复制';
          }, 1500);
        })
        .catch(() => {});
    });

    head.appendChild(langBadge);
    head.appendChild(copyBtn);
    pre.replaceWith(wrap);
    wrap.appendChild(head);
    wrap.appendChild(pre);
  }

  // Render [[...]] section references
  for (const holder of el.querySelectorAll<HTMLElement>('[data-md-ref]')) {
    const spec = holder.getAttribute('data-md-ref') || '';
    if (options.doc && options.contextNodeId) {
      const resolved = resolveRefDisplay(options.doc, spec, options.contextNodeId);
      if (resolved.valid) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ref-chip';
        btn.textContent = resolved.label;
        btn.title = `跳转到 ${resolved.label}`;
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          options.onRefClick?.(resolved);
        });
        holder.replaceWith(btn);
        continue;
      }
    }
    holder.replaceWith(document.createTextNode(`[[${spec}]]`));
  }

  // Strip manual numbers and add dynamic section numbering (N.1, N.1.1)
  const heads = [...el.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')].filter(
    (h) => !h.closest('blockquote,li,td,th')
  );
  if (heads.length) {
    const top = Math.min(...heads.map((h) => Number(h.tagName[1])));
    let first = 0;
    let second = 0;
    heads.forEach((head, idx) => {
      const depth = Number(head.tagName[1]) - top;
      const walker = document.createTreeWalker(head, NodeFilter.SHOW_TEXT);
      for (let t = walker.nextNode() as Text | null; t; t = walker.nextNode() as Text | null) {
        if (!t.data.trim()) continue;
        const stripped = stripManualNumber(t.data);
        if (stripped !== t.data) t.data = stripped.replace(/^\s+/, '');
        break;
      }
      let label = '';
      if (options.sectionNum) {
        if (depth === 0) {
          first += 1;
          second = 0;
          label = `${options.sectionNum}.${first}`;
        } else if (depth === 1) {
          second += 1;
          label = `${options.sectionNum}.${first || 1}.${second}`;
        }
      }
      const next = document.createElement(depth === 0 ? 'h4' : depth === 1 ? 'h5' : 'h6');
      next.className = 'mh';
      if (options.idPrefix) next.id = `${options.idPrefix}-${idx}`;
      if (label) {
        const badge = document.createElement('span');
        badge.className = 'mh-num';
        badge.setAttribute('data-noselect', '1');
        badge.textContent = label;
        next.appendChild(badge);
      }
      while (head.firstChild) next.appendChild(head.firstChild);
      head.replaceWith(next);
    });
  }

  // Highlight anchored quote excerpts in plain text nodes
  if (options.highlights?.length) {
    for (const hl of options.highlights) {
      const needle = hl.text.trim();
      if (needle.length < 2) continue;
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const parent = node.parentElement;
          if (!parent) return NodeFilter.FILTER_REJECT;
          if (parent.closest('code,pre,.katex,.mh-num,.ref-chip,mark')) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      });
      const textNodes: Text[] = [];
      for (let t = walker.nextNode() as Text | null; t; t = walker.nextNode() as Text | null) {
        textNodes.push(t);
      }
      for (const tNode of textNodes) {
        const idx = tNode.data.indexOf(needle);
        if (idx < 0) continue;
        const after = tNode.splitText(idx);
        after.splitText(needle.length);
        const mark = document.createElement('mark');
        mark.className = 'quote-mark';
        mark.title = '点击打开该句子的隔离讨论';
        mark.textContent = after.data;
        mark.addEventListener('click', (e) => {
          e.stopPropagation();
          options.onHighlightClick?.(hl.threadId);
        });
        after.replaceWith(mark);
        break;
      }
    }
  }
}

export function renderInlineFormulaHtml(formula: string): string {
  try {
    return katex.renderToString(formula, {
      ...KATEX_BASE_OPTIONS,
      displayMode: false,
    });
  } catch {
    return escapeAttr(formula);
  }
}

export interface CrossReferenceEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
}

const REF_REGEX = /\[\[([^\]\n]{1,300})\]\]/g;

export function extractCrossReferences(doc: MindMapDoc): CrossReferenceEdge[] {
  const seen = new Set<string>();
  const edges: CrossReferenceEdge[] = [];
  const nodeIds = new Set(doc.nodes.map((n) => n.id));

  for (const node of doc.nodes) {
    const texts: string[] = [node.note.overview];
    for (const blk of node.note.blocks) {
      if (blk.kind !== 'subnode_ref') {
        texts.push(blk.content);
      }
    }
    for (const txt of texts) {
      let match: RegExpExecArray | null;
      REF_REGEX.lastIndex = 0;
      while ((match = REF_REGEX.exec(txt)) !== null) {
        const parsed = parseRefSpec(match[1], node.id);
        if (parsed.nodeId !== node.id && nodeIds.has(parsed.nodeId)) {
          const key = `${node.id}->${parsed.nodeId}`;
          if (!seen.has(key)) {
            seen.add(key);
            edges.push({
              id: `xref-${key}`,
              source: node.id,
              target: parsed.nodeId,
              label: parsed.heading || undefined,
            });
          }
        }
      }
    }
  }
  return edges;
}
