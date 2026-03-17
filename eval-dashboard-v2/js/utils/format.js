// ── Formatting utilities ──

export function fmtTokens(n) {
  if (n == null) return '-';
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(0) + 'k';
  return String(n);
}

export function fmtDuration(ms) {
  if (ms == null) return '-';
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m === 0) return s + 's';
  return m + 'm' + (rem ? String(rem).padStart(2, '0') + 's' : '');
}

export function fmtTimestamp(ms) {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return String(m).padStart(2, '0') + ':' + String(rem).padStart(2, '0');
}

export function fmtCost(usd) {
  if (usd == null) return '-';
  return '$' + usd.toFixed(2);
}

export function esc(s) {
  if (!s) return '';
  const d = document.createElement('div');
  d.textContent = s;
  return d.innerHTML;
}

/** Short model name: claude-opus-4-6 → opus-4-6 */
export function shortModel(model) {
  if (!model) return '?';
  return model.replace(/^claude-/, '');
}
