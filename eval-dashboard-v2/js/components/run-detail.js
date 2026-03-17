// ── Screen 2: Run Detail ──
import { state, subscribe, notify, savePrefs } from '../state.js';
import { loadJsonl, loadSummary, getRunMetrics } from '../data.js';
import { fmtTokens, fmtDuration, fmtCost, esc, shortModel } from '../utils/format.js';
import { navigate } from '../router.js';
import { renderEvents, buildTurnOutline } from './event-renderer.js';
import { renderEventToggles } from './topbar.js';
import { showJudgeDetail } from './judge-panel.js';
import { showEvalDetail } from './eval-panel.js';
import { exportAndSave } from '../utils/export.js';

let _vimPending = null;
let _vimSearch = null;
let _keyHandler = null;
let _searchInput = null;

export async function renderRunDetail(container, runId) {
  container.innerHTML = '<div class="loading">Loading run data...</div>';

  const run = state.runs.find(r => r.id === runId);
  if (!run) {
    container.innerHTML = '<div class="empty-state">Run not found: ' + esc(runId) + '</div>';
    return;
  }

  // Load JSONL data
  const data = await loadJsonl(run);
  if (!data || !data.metrics) {
    container.innerHTML = '<div class="empty-state">Could not load run data</div>';
    return;
  }

  const metrics = data.metrics;
  const runMetrics = getRunMetrics(run);
  const summary = state.summaryCache.get(run.id);

  container.innerHTML = '';

  // ── Header bar ──
  const header = document.createElement('div');
  header.className = 'run-header';

  const backBtn = document.createElement('button');
  backBtn.className = 'topbar-btn';
  backBtn.innerHTML = '&larr; Back to results';
  backBtn.addEventListener('click', () => navigate('/'));
  header.appendChild(backBtn);

  const sep = document.createElement('span');
  sep.className = 'run-header-sep';
  sep.textContent = '|';
  header.appendChild(sep);

  const titleEl = document.createElement('span');
  titleEl.className = 'run-header-title';
  titleEl.textContent = run.id;
  header.appendChild(titleEl);

  // Timeline viewer link
  if (run.path) {
    const tlLink = document.createElement('a');
    tlLink.className = 'topbar-btn tl-viewer-link';
    tlLink.href = `../claude-code-timeline.html?url=${encodeURIComponent(run.path)}`;
    tlLink.target = '_blank';
    tlLink.textContent = 'Open in Timeline';
    header.appendChild(tlLink);
  }

  // Dimension pills
  const dims = run.dimensions || {};
  for (const [k, v] of Object.entries(dims)) {
    if (k === 'source' || k === 'run') continue;
    const pill = document.createElement('span');
    pill.className = 'run-dim-pill';
    pill.textContent = `${k}:${v}`;
    header.appendChild(pill);
  }

  // Key metrics in header
  const metricsSpan = document.createElement('span');
  metricsSpan.className = 'run-header-metrics';
  const parts = [];
  if (runMetrics.judgeTotal != null) parts.push(`${Math.round(runMetrics.judgeTotal)}/${runMetrics.judgeMax || 27}`);
  if (summary?.num_turns) parts.push(`${summary.num_turns}t`);
  if (summary?.cost_usd != null) parts.push(fmtCost(summary.cost_usd));
  metricsSpan.textContent = parts.join(' ');
  header.appendChild(metricsSpan);

  // Event toggles
  const togglesEl = document.createElement('div');
  togglesEl.className = 'run-header-toggles';
  renderEventToggles(togglesEl);
  header.appendChild(togglesEl);

  // Export buttons
  const exportBtn = document.createElement('button');
  exportBtn.className = 'topbar-btn export-btn';
  exportBtn.textContent = 'Copy export cmd';
  exportBtn.title = 'Copy jsonl-to-adoc.py command to clipboard';
  exportBtn.addEventListener('click', () => {
    const cmd = `python3 jsonl-to-adoc.py runs/${run.id}/`;
    navigator.clipboard.writeText(cmd).then(() => {
      exportBtn.textContent = 'Copied!';
      setTimeout(() => { exportBtn.textContent = 'Copy export cmd'; }, 1500);
    });
  });
  header.appendChild(exportBtn);

  const exportDirectBtn = document.createElement('button');
  exportDirectBtn.className = 'topbar-btn export-btn';
  exportDirectBtn.textContent = 'Export preview';
  exportDirectBtn.title = 'Export AsciiDoc from dashboard (may have truncated content)';
  exportDirectBtn.addEventListener('click', () => {
    exportAndSave(run, metrics, summary);
  });
  header.appendChild(exportDirectBtn);

  container.appendChild(header);

  // ── Main layout: sidebar + event stream ──
  const layout = document.createElement('div');
  layout.className = 'run-layout';

  // Sidebar
  const sidebar = document.createElement('div');
  sidebar.className = 'run-sidebar';

  // Turn outline
  const turnsSection = document.createElement('div');
  turnsSection.className = 'sidebar-section';
  const turnsHeader = document.createElement('div');
  turnsHeader.className = 'sidebar-header';
  turnsHeader.textContent = 'TURNS';
  turnsSection.appendChild(turnsHeader);

  const outline = buildTurnOutline(metrics.feedItems);
  const turnList = document.createElement('div');
  turnList.className = 'turn-list';

  for (const turn of outline) {
    const item = document.createElement('div');
    item.className = 'turn-item';
    item.dataset.turn = turn.turn;

    const num = document.createElement('span');
    num.className = 'turn-num';
    num.textContent = 'T' + turn.turn;

    const label = document.createElement('span');
    label.className = 'turn-label';
    label.textContent = turn.label;

    item.appendChild(num);
    item.appendChild(label);
    item.addEventListener('click', () => {
      const target = feed.querySelector(`[data-turn="${turn.turn}"]`);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    turnList.appendChild(item);
  }
  turnsSection.appendChild(turnList);
  sidebar.appendChild(turnsSection);

  // Judge summary in sidebar
  if (runMetrics.judgeTotal != null) {
    const judgeSection = document.createElement('div');
    judgeSection.className = 'sidebar-section';
    const judgeHeader = document.createElement('div');
    judgeHeader.className = 'sidebar-header';
    judgeHeader.textContent = 'JUDGE';
    judgeSection.appendChild(judgeHeader);

    const judgeInfo = document.createElement('div');
    judgeInfo.className = 'sidebar-judge';
    const total = Math.round(runMetrics.judgeTotal);
    const max = runMetrics.judgeMax || 27;
    const pct = total / max;
    judgeInfo.innerHTML = `<span class="sidebar-judge-score" style="color:${pct >= 0.6 ? 'var(--green)' : pct >= 0.35 ? 'var(--amber)' : 'var(--red)'}">${total}/${max}</span>`;
    if (runMetrics.foundationTotal != null) {
      judgeInfo.innerHTML += `<div class="sidebar-judge-tier">F: ${runMetrics.foundationTotal}/15</div>`;
      judgeInfo.innerHTML += `<div class="sidebar-judge-tier">A: ${runMetrics.advancedTotal}/12</div>`;
    }
    judgeInfo.style.cursor = 'pointer';
    judgeInfo.addEventListener('click', () => showJudgeDetail(run));
    judgeSection.appendChild(judgeInfo);
    sidebar.appendChild(judgeSection);
  }

  // Eval summary in sidebar
  const v = run.validation || {};
  if (v.pass || v.fail || v.warn) {
    const evalSection = document.createElement('div');
    evalSection.className = 'sidebar-section';
    const evalHeader = document.createElement('div');
    evalHeader.className = 'sidebar-header';
    evalHeader.textContent = 'EVAL';
    evalSection.appendChild(evalHeader);

    const evalInfo = document.createElement('div');
    evalInfo.className = 'sidebar-eval';
    const evalParts = [];
    if (v.pass) evalParts.push(`<span style="color:var(--green)">PASS:${v.pass}</span>`);
    if (v.fail) evalParts.push(`<span style="color:var(--red)">FAIL:${v.fail}</span>`);
    if (v.warn) evalParts.push(`<span style="color:var(--amber)">WARN:${v.warn}</span>`);
    evalInfo.innerHTML = evalParts.join(' ');
    evalInfo.style.cursor = 'pointer';
    evalInfo.addEventListener('click', () => showEvalDetail(run));
    evalSection.appendChild(evalInfo);
    sidebar.appendChild(evalSection);
  }

  layout.appendChild(sidebar);

  // Event stream
  const feed = document.createElement('div');
  feed.className = 'run-feed';
  renderEvents(feed, metrics.feedItems, run.id);
  layout.appendChild(feed);

  container.appendChild(layout);

  // ── Search bar ──
  const searchBar = document.createElement('div');
  searchBar.className = 'search-bar';
  searchBar.style.display = 'none';

  const searchLabel = document.createElement('span');
  searchLabel.className = 'search-label';
  searchLabel.textContent = '/';

  _searchInput = document.createElement('input');
  _searchInput.type = 'text';
  _searchInput.className = 'search-input';

  const searchStatus = document.createElement('span');
  searchStatus.className = 'search-status';

  searchBar.appendChild(searchLabel);
  searchBar.appendChild(_searchInput);
  searchBar.appendChild(searchStatus);
  container.appendChild(searchBar);

  // ── Intersection observer for turn highlighting ──
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        const turn = entry.target.dataset.turn;
        if (turn != null) {
          turnList.querySelectorAll('.turn-item').forEach(ti => {
            ti.classList.toggle('active', ti.dataset.turn === turn);
          });
        }
      }
    }
  }, { root: feed, threshold: 0.1 });

  feed.querySelectorAll('.event[data-turn]').forEach(ev => observer.observe(ev));

  // ── Vim keybindings ──
  setupVimNavigation(feed, searchBar, _searchInput, searchStatus);

  // Listen for toggle changes to re-render events
  const unsub = subscribe(() => {
    renderEvents(feed, metrics.feedItems, run.id);
    feed.querySelectorAll('.event[data-turn]').forEach(ev => observer.observe(ev));
  });

  // Store cleanup function
  container._cleanup = () => {
    unsub();
    observer.disconnect();
    teardownVimNavigation();
  };
}

function setupVimNavigation(feed, searchBar, searchInput, searchStatus) {
  function openSearch() {
    _vimSearch = { active: true, query: '', matches: [], current: -1 };
    searchBar.style.display = 'flex';
    searchInput.value = '';
    searchStatus.textContent = '';
    searchInput.focus();
  }

  function closeSearch() {
    searchBar.style.display = 'none';
    feed.querySelectorAll('.ev-search-hit').forEach(el => el.classList.remove('ev-search-hit'));
    feed.querySelectorAll('.ev-search-active').forEach(el => el.classList.remove('ev-search-active'));
    _vimSearch = null;
    searchInput.blur();
  }

  function runSearch(query) {
    if (!query) { searchStatus.textContent = ''; return; }
    feed.querySelectorAll('.ev-search-hit').forEach(el => el.classList.remove('ev-search-hit'));
    const events = feed.querySelectorAll('.event, .event-sys');
    const matches = [];
    const q = query.toLowerCase();
    events.forEach(ev => {
      if (ev.textContent.toLowerCase().includes(q)) {
        matches.push(ev);
        ev.classList.add('ev-search-hit');
      }
    });
    _vimSearch.matches = matches;
    _vimSearch.current = matches.length > 0 ? 0 : -1;
    searchStatus.textContent = matches.length > 0 ? `1/${matches.length}` : 'no matches';
    if (matches.length > 0) scrollToMatch(0);
  }

  function scrollToMatch(idx) {
    if (!_vimSearch || _vimSearch.matches.length === 0) return;
    _vimSearch.matches.forEach(el => el.classList.remove('ev-search-active'));
    const el = _vimSearch.matches[idx];
    el.classList.add('ev-search-active');
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    _vimSearch.current = idx;
    searchStatus.textContent = `${idx + 1}/${_vimSearch.matches.length}`;
  }

  function searchNext() {
    if (!_vimSearch || _vimSearch.matches.length === 0) return;
    scrollToMatch((_vimSearch.current + 1) % _vimSearch.matches.length);
  }

  function searchPrev() {
    if (!_vimSearch || _vimSearch.matches.length === 0) return;
    scrollToMatch((_vimSearch.current - 1 + _vimSearch.matches.length) % _vimSearch.matches.length);
  }

  searchInput.addEventListener('input', () => runSearch(searchInput.value));
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeSearch(); e.preventDefault(); }
    else if (e.key === 'Enter' && !e.shiftKey) { searchNext(); e.preventDefault(); }
    else if (e.key === 'Enter' && e.shiftKey) { searchPrev(); e.preventDefault(); }
  });

  _keyHandler = (e) => {
    if (document.querySelector('.modal-overlay')) return;
    if (e.target === searchInput) return;
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

    const pageH = feed.clientHeight;

    if (e.key === 'n' && !e.ctrlKey && !e.metaKey && _vimSearch?.matches?.length > 0) {
      e.preventDefault(); searchNext(); _vimPending = null; return;
    }
    if (e.key === 'N' && !e.ctrlKey && !e.metaKey && _vimSearch?.matches?.length > 0) {
      e.preventDefault(); searchPrev(); _vimPending = null; return;
    }

    if (e.key === '/' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault(); openSearch(); _vimPending = null;
    } else if (e.key === 'Escape' && _vimSearch) {
      e.preventDefault(); closeSearch(); _vimPending = null;
    } else if (e.key === 'j' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault(); feed.scrollBy(0, 60); _vimPending = null;
    } else if (e.key === 'k' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault(); feed.scrollBy(0, -60); _vimPending = null;
    } else if (e.key === 'G' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault(); feed.scrollTop = feed.scrollHeight; _vimPending = null;
    } else if (e.key === 'g' && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      if (_vimPending === 'g') {
        e.preventDefault(); feed.scrollTop = 0; _vimPending = null;
      } else {
        _vimPending = 'g';
        setTimeout(() => { _vimPending = null; }, 500);
      }
    } else if (e.key === 'd' && e.ctrlKey) {
      e.preventDefault(); feed.scrollBy(0, pageH / 2); _vimPending = null;
    } else if (e.key === 'u' && e.ctrlKey) {
      e.preventDefault(); feed.scrollBy(0, -pageH / 2); _vimPending = null;
    } else {
      _vimPending = null;
    }
  };
  document.addEventListener('keydown', _keyHandler);
}

function teardownVimNavigation() {
  if (_keyHandler) {
    document.removeEventListener('keydown', _keyHandler);
    _keyHandler = null;
  }
  _vimSearch = null;
  _vimPending = null;
}

/** Clean up when leaving run detail */
export function cleanupRunDetail(container) {
  if (container._cleanup) {
    container._cleanup();
    container._cleanup = null;
  }
  teardownVimNavigation();
}
