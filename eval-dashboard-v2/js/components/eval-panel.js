// ── Eval (validation.log) detail modal ──
import { loadValidationLog } from '../data.js';
import { esc } from '../utils/format.js';

/** Show eval detail for a single run */
export async function showEvalDetail(run) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';

  const panel = document.createElement('div');
  panel.className = 'judge-detail';

  const closeBtn = document.createElement('button');
  closeBtn.className = 'jd-close';
  closeBtn.textContent = '[x]';
  closeBtn.addEventListener('click', () => overlay.remove());
  panel.appendChild(closeBtn);

  const title = document.createElement('h3');
  title.textContent = '-- EVAL: ' + run.id + ' --';
  panel.appendChild(title);

  const v = run.validation || {};
  const summary = document.createElement('div');
  summary.className = 'jd-total';
  const parts = [];
  if (v.pass) parts.push('PASS:' + v.pass);
  if (v.fail) parts.push('FAIL:' + v.fail);
  if (v.warn) parts.push('WARN:' + v.warn);
  summary.textContent = parts.join('  |  ') || 'No validation data';
  panel.appendChild(summary);

  const logPre = document.createElement('pre');
  logPre.className = 'eval-log';
  logPre.textContent = 'Loading...';
  panel.appendChild(logPre);

  overlay.appendChild(panel);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
  document.body.appendChild(overlay);

  const escHandler = (e) => {
    if (e.key === 'Escape') { overlay.remove(); document.removeEventListener('keydown', escHandler); }
  };
  document.addEventListener('keydown', escHandler);

  // Load and render the log
  const text = await loadValidationLog(run);
  if (!text) {
    logPre.textContent = 'Could not load validation.log';
    logPre.style.color = 'var(--text-dim)';
    return;
  }

  logPre.innerHTML = '';
  for (const line of text.split('\n')) {
    const span = document.createElement('span');
    span.textContent = line + '\n';
    if (/^PASS\b/.test(line)) span.style.color = 'var(--green)';
    else if (/^FAIL\b/.test(line)) span.style.color = 'var(--red)';
    else if (/^WARN\b/.test(line)) span.style.color = 'var(--amber)';
    else if (/^INFO\b/.test(line)) span.style.color = 'var(--text-dim)';
    else if (/^---/.test(line) || /^===/.test(line)) span.style.color = 'var(--cyan)';
    else if (/\bPASS\b/.test(line)) span.style.color = 'var(--green)';
    else if (/\bFAIL\b|\bERROR\b/.test(line)) span.style.color = 'var(--red)';
    else if (/\bWARN\b/.test(line)) span.style.color = 'var(--amber)';
    logPre.appendChild(span);
  }
}

/** Show multi-run eval detail */
export async function showMultiEvalDetail(runs) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';

  const panel = document.createElement('div');
  panel.className = 'judge-detail';

  const closeBtn = document.createElement('button');
  closeBtn.className = 'jd-close';
  closeBtn.textContent = '[x]';
  closeBtn.addEventListener('click', () => overlay.remove());
  panel.appendChild(closeBtn);

  const baseDims = runs[0].dimensions || {};
  const displayName = `${baseDims.model || '?'} / ${baseDims.prompt || '?'} / ${baseDims.skills || '?'}`;
  const title = document.createElement('h3');
  title.textContent = '-- EVAL RESULTS: ' + displayName + ' --';
  panel.appendChild(title);

  for (const run of runs) {
    const runLabel = document.createElement('h4');
    runLabel.className = 'eval-run-label';
    runLabel.textContent = 'Run ' + (run.dimensions?.run || '?');
    panel.appendChild(runLabel);

    const v = run.validation || {};
    const summary = document.createElement('div');
    summary.className = 'eval-run-summary';
    const parts = [];
    if (v.pass) parts.push('PASS:' + v.pass);
    if (v.fail) parts.push('FAIL:' + v.fail);
    if (v.warn) parts.push('WARN:' + v.warn);
    summary.textContent = parts.join(' | ') || 'No data';
    panel.appendChild(summary);

    const viewBtn = document.createElement('button');
    viewBtn.className = 'eval-view-btn';
    viewBtn.textContent = 'View full log';
    viewBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      overlay.remove();
      showEvalDetail(run);
    });
    panel.appendChild(viewBtn);
  }

  overlay.appendChild(panel);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
  document.body.appendChild(overlay);

  const escHandler = (e) => {
    if (e.key === 'Escape') { overlay.remove(); document.removeEventListener('keydown', escHandler); }
  };
  document.addEventListener('keydown', escHandler);
}
