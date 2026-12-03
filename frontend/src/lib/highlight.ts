import hljs from 'highlight.js/lib/core';
import python from 'highlight.js/lib/languages/python';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import bash from 'highlight.js/lib/languages/bash';
import powershell from 'highlight.js/lib/languages/powershell';
import json from 'highlight.js/lib/languages/json';
import yaml from 'highlight.js/lib/languages/yaml';
import sql from 'highlight.js/lib/languages/sql';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import java from 'highlight.js/lib/languages/java';
import go from 'highlight.js/lib/languages/go';
import rust from 'highlight.js/lib/languages/rust';
import xml from 'highlight.js/lib/languages/xml';
import css from 'highlight.js/lib/languages/css';
import markdown from 'highlight.js/lib/languages/markdown';
import diff from 'highlight.js/lib/languages/diff';
import plaintext from 'highlight.js/lib/languages/plaintext';

hljs.registerLanguage('python', python);
hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('bash', bash);
hljs.registerLanguage('powershell', powershell);
hljs.registerLanguage('json', json);
hljs.registerLanguage('yaml', yaml);
hljs.registerLanguage('sql', sql);
hljs.registerLanguage('c', c);
hljs.registerLanguage('cpp', cpp);
hljs.registerLanguage('java', java);
hljs.registerLanguage('go', go);
hljs.registerLanguage('rust', rust);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('css', css);
hljs.registerLanguage('markdown', markdown);
hljs.registerLanguage('diff', diff);
hljs.registerLanguage('plaintext', plaintext);

hljs.registerAliases(['py'], { languageName: 'python' });
hljs.registerAliases(['js', 'jsx'], { languageName: 'javascript' });
hljs.registerAliases(['ts', 'tsx'], { languageName: 'typescript' });
hljs.registerAliases(['sh', 'shell', 'zsh'], { languageName: 'bash' });
hljs.registerAliases(['ps1'], { languageName: 'powershell' });
hljs.registerAliases(['yml'], { languageName: 'yaml' });
hljs.registerAliases(['html', 'svg'], { languageName: 'xml' });
hljs.registerAliases(['md'], { languageName: 'markdown' });
hljs.registerAliases(['txt', 'text'], { languageName: 'plaintext' });
hljs.registerAliases(['c++', 'cc', 'cxx', 'hpp'], { languageName: 'cpp' });

const AUTO_LANGS = [
  'python',
  'typescript',
  'javascript',
  'bash',
  'json',
  'yaml',
  'sql',
  'cpp',
  'css',
  'xml',
];

function escapeHtml(value: string): string {
  return String(value).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!)
  );
}

/**
 * Highlight source code offline with highlight.js (registered common languages).
 * Falls back cleanly to escaped plain text for unknown/low-confidence snippets.
 */
export function highlightCode(
  code: string,
  lang?: string
): { html: string; language: string } {
  const normalized = lang?.trim().toLowerCase() || '';
  if (normalized) {
    if (normalized === 'text' || normalized === 'plaintext' || normalized === 'txt') {
      return { html: escapeHtml(code), language: 'text' };
    }
    if (hljs.getLanguage(normalized)) {
      try {
        const res = hljs.highlight(code, { language: normalized, ignoreIllegals: true });
        return { html: res.value, language: normalized };
      } catch {
        return { html: escapeHtml(code), language: normalized };
      }
    }
    return { html: escapeHtml(code), language: normalized };
  }

  if (code.trim().length > 0) {
    try {
      const auto = hljs.highlightAuto(code, AUTO_LANGS);
      if (auto.language && auto.relevance >= 3) {
        return { html: auto.value, language: auto.language };
      }
    } catch {
      /* fallback to plaintext */
    }
  }

  return { html: escapeHtml(code), language: 'text' };
}
