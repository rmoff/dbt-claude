// ── Export utilities ──

/**
 * Collapse a string to a single line (join all lines with spaces).
 * Preserves full content but prevents AsciiDoc paragraph splits.
 */
function singleLine(s) {
  if (!s) return '';
  return s.replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim();
}


/**
 * Export run data to AsciiDoc log-style format for blog snippets.
 * Emits a flat stream of [.ev-*] paragraphs that mirror the dashboard's
 * compact log view. Full text is preserved — CSS handles truncation visually.
 * Tool detail (file contents, diffs) is included in collapsible blocks.
 *
 * @param {Object} run - Run object
 * @param {Object} metrics - Metrics object with feedItems
 * @param {Object} summary - Summary object (optional)
 */
export function exportToAsciiDoc(run, metrics, summary) {
  const lines = [];

  // Render events as a continuous stream
  for (const item of metrics.feedItems) {
    if (item.type === 'user') {
      lines.push('[.ev-user]');
      lines.push(singleLine(item.fullText || item.brief || ''));
      lines.push('');

    } else if (item.type === 'text') {
      lines.push('[.ev-text]');
      lines.push(singleLine(item.fullText || item.brief || ''));
      lines.push('');

    } else if (item.type === 'thinking') {
      lines.push('[.ev-thinking]');
      lines.push(singleLine(item.fullText || item.brief || ''));
      lines.push('');

    } else if (item.type === 'tool') {
      const name = item.name || 'Tool';
      const brief = item.brief || '';
      lines.push('[.ev-tool]');
      lines.push(brief ? `**${name}** ${brief}` : `**${name}**`);
      lines.push('');

      // Write file content as dark collapsible
      if (name === 'Write' && item.detail) {
        lines.push('[.ev-detail]');
        lines.push('[%collapsible]');
        lines.push('.file content');
        lines.push('====');
        lines.push('[source]');
        lines.push('----');
        lines.push(item.detail);
        lines.push('----');
        lines.push('====');
        lines.push('');
      }

      // Edit diffs as dark collapsible
      if (item.editOld != null && item.editNew != null) {
        lines.push('[.ev-detail]');
        lines.push('[%collapsible]');
        lines.push('.diff');
        lines.push('====');
        lines.push('.old');
        lines.push('[source]');
        lines.push('----');
        lines.push(item.editOld);
        lines.push('----');
        lines.push('.new');
        lines.push('[source]');
        lines.push('----');
        lines.push(item.editNew);
        lines.push('----');
        lines.push('====');
        lines.push('');
      }

    } else if (item.type === 'agent') {
      const brief = item.brief || item.name || 'subagent';
      lines.push('[.ev-tool]');
      lines.push(`**Agent** ${brief}`);
      lines.push('');

    } else if (item.type === 'result') {
      if (item.isError) {
        lines.push('[.ev-error]');
        lines.push(`x ${singleLine(item.brief || item.detail || '')}`);
        lines.push('');
      } else {
        lines.push('[.ev-result]');
        lines.push(`← ${singleLine(item.brief || item.detail || '')}`);
        lines.push('');
      }

    } else if (item.type === 'system') {
      lines.push('[.ev-system]');
      lines.push(`! ${singleLine(item.brief || '')}`);
      lines.push('');
    }
  }

  // Inline script for click-to-expand on truncated rows
  lines.push('++++');
  lines.push('<script>');
  lines.push(`document.querySelectorAll('.paragraph[class*="ev-"]').forEach(el => {`);
  lines.push('  const p = el.querySelector("p");');
  lines.push('  if (!p) return;');
  lines.push('  // Measure natural width by temporarily removing overflow clipping');
  lines.push('  el.style.overflow = "visible";');
  lines.push('  const natural = p.scrollWidth;');
  lines.push('  el.style.overflow = "";');
  lines.push('  if (natural > el.clientWidth) {');
  lines.push('    el.style.cursor = "pointer";');
  lines.push('    el.addEventListener("click", () => {');
  lines.push('      const expanded = el.style.whiteSpace === "normal";');
  lines.push('      el.style.whiteSpace = expanded ? "nowrap" : "normal";');
  lines.push('      el.style.overflow = expanded ? "" : "visible";');
  lines.push('      el.style.textOverflow = expanded ? "" : "unset";');
  lines.push('    });');
  lines.push('  }');
  lines.push('});');
  lines.push('</script>');
  lines.push('++++');
  lines.push('');

  return lines.join('\n');
}

/**
 * Build Hugo front matter for a blog post
 * @param {Object} run - Run object with id and dimensions
 * @returns {string} YAML front matter block
 */
function buildFrontMatter(run) {
  const now = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const title = run.id.replace(/[-_]/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  const lines = [
    '---',
    `title: '${title}'`,
    `date: "${now}"`,
    'draft: true',
    'categories:',
    '- dbt',
    '- Claude',
    '- AI',
    '---',
    '',
  ];
  return lines.join('\n');
}

/**
 * Save content to a file using the File System Access API (showSaveFilePicker).
 * Falls back to a regular download if the API is not available.
 *
 * @param {string} content - File content
 * @param {string} filename - Suggested filename
 */
export async function downloadFile(content, filename) {
  if (window.showSaveFilePicker) {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: filename,
        types: [{
          description: 'AsciiDoc files',
          accept: { 'text/plain': ['.adoc'] },
        }],
      });
      const writable = await handle.createWritable();
      await writable.write(content);
      await writable.close();
      return;
    } catch (err) {
      if (err.name === 'AbortError') return; // user cancelled
      // fall through to legacy download
    }
  }
  // Fallback: trigger browser download
  const blob = new Blob([content], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Export run to AsciiDoc with Hugo front matter and save via file picker.
 * @param {Object} run - Run object
 * @param {Object} metrics - Metrics object with feedItems
 * @param {Object} summary - Summary object (optional)
 */
export async function exportAndSave(run, metrics, summary) {
  const frontMatter = buildFrontMatter(run);
  const adocContent = exportToAsciiDoc(run, metrics, summary);
  const fullContent = frontMatter + adocContent;
  const filename = `${run.id}.adoc`;
  await downloadFile(fullContent, filename);
}
