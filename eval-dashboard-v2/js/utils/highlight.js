// ── Syntax highlighting via Prism ──

export function detectLang(text, filePath) {
  if (filePath) {
    const ext = filePath.split('.').pop().toLowerCase();
    const map = {
      json: 'json', yml: 'yaml', yaml: 'yaml', sql: 'sql',
      sh: 'bash', bash: 'bash', py: 'python', md: 'markdown',
      js: 'javascript', ts: 'typescript', toml: 'toml',
    };
    if (map[ext]) return map[ext];
  }
  const trimmed = (text || '').trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return 'json';
  if (/\b(SELECT|INSERT|CREATE|ALTER|DROP|WITH)\b/i.test(trimmed.slice(0, 200))) return 'sql';
  if (/^[\w_]+\s*:(\s|$)/m.test(trimmed.slice(0, 200))) return 'yaml';
  if (/^(#!\/|import |def |class |from )/m.test(trimmed.slice(0, 200))) return 'python';
  if (/^#!\/bin\/(ba)?sh|^#!\/usr\/bin\/env bash/m.test(trimmed.slice(0, 100))) return 'bash';
  return null;
}

export function highlightCode(text, filePath) {
  const lang = detectLang(text, filePath);
  if (!lang || typeof Prism === 'undefined' || !Prism.languages[lang]) return null;
  try {
    return Prism.highlight(text, Prism.languages[lang], lang);
  } catch (_) { return null; }
}

/** Highlight all <pre><code> blocks inside a DOM node using Prism */
export function highlightCodeBlocks(container) {
  if (typeof Prism === 'undefined') return;
  container.querySelectorAll('pre code').forEach(block => {
    const cls = Array.from(block.classList).find(c => c.startsWith('language-'));
    const lang = cls ? cls.replace('language-', '') : null;
    if (lang && Prism.languages[lang]) {
      block.innerHTML = Prism.highlight(block.textContent, Prism.languages[lang], lang);
    }
  });
}
