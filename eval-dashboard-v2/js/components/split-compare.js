// ── Screen 3: Split Compare ──
import { state, subscribe, notify, savePrefs } from '../state.js';
import { loadJsonl, getRunMetrics } from '../data.js';
import { fmtTokens, fmtDuration, fmtCost, esc, shortModel } from '../utils/format.js';
import { navigate } from '../router.js';
import { renderEvents } from './event-renderer.js';
import { renderEventToggles } from './topbar.js';

export async function renderSplitCompare(container, runIds) {
  container.innerHTML = '<div class="loading">Loading runs for comparison...</div>';

  if (!runIds || runIds.length < 2) {
    container.innerHTML = '<div class="empty-state">Select 2-3 runs to compare</div>';
    return;
  }

  // Load all runs in parallel
  const runs = runIds.map(id => state.runs.find(r => r.id === id)).filter(Boolean);
  if (runs.length < 2) {
    container.innerHTML = '<div class="empty-state">Could not find selected runs</div>';
    return;
  }

  const dataPromises = runs.map(r => loadJsonl(r));
  const allData = await Promise.all(dataPromises);

  container.innerHTML = '';

  // Header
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

  const title = document.createElement('span');
  title.className = 'run-header-title';
  title.textContent = `Comparing ${runs.length} runs`;
  header.appendChild(title);

  // Sync scroll toggle
  let syncScroll = false;
  const syncBtn = document.createElement('button');
  syncBtn.className = 'topbar-btn';
  syncBtn.textContent = 'Sync scroll: OFF';
  syncBtn.addEventListener('click', () => {
    syncScroll = !syncScroll;
    syncBtn.textContent = 'Sync scroll: ' + (syncScroll ? 'ON' : 'OFF');
    syncBtn.classList.toggle('active', syncScroll);
  });
  header.appendChild(syncBtn);

  // Event toggles
  const togglesEl = document.createElement('div');
  togglesEl.className = 'run-header-toggles';
  renderEventToggles(togglesEl);
  header.appendChild(togglesEl);

  container.appendChild(header);

  // Panes layout
  const layout = document.createElement('div');
  layout.className = 'split-layout';
  layout.style.gridTemplateColumns = `repeat(${runs.length}, 1fr)`;

  const feeds = [];
  let _syncingScroll = false;

  for (let i = 0; i < runs.length; i++) {
    const run = runs[i];
    const data = allData[i];
    const runMetrics = getRunMetrics(run);

    const pane = document.createElement('div');
    pane.className = 'split-pane';

    // Pane header
    const paneHeader = document.createElement('div');
    paneHeader.className = 'split-pane-header';

    const paneTitle = document.createElement('div');
    paneTitle.className = 'split-pane-title';
    paneTitle.textContent = run.id;
    if (run.contaminated) {
      const badge = document.createElement('span');
      badge.className = 'contaminated-badge';
      badge.style.marginLeft = '8px';
      badge.textContent = 'CONTAMINATED';
      paneTitle.appendChild(badge);
    }
    paneHeader.appendChild(paneTitle);

    const paneMeta = document.createElement('div');
    paneMeta.className = 'split-pane-meta';
    const metaParts = [];
    const dims = run.dimensions || {};
    if (dims.prompt) metaParts.push(dims.prompt);
    if (dims.model) metaParts.push(shortModel(dims.model));
    if (dims.skills) metaParts.push(dims.skills);
    if (runMetrics.judgeTotal != null) {
      metaParts.push(`${Math.round(runMetrics.judgeTotal)}/${runMetrics.judgeMax || 27}`);
    }
    const summary = state.summaryCache.get(run.id);
    if (summary?.cost_usd != null) metaParts.push(fmtCost(summary.cost_usd));
    paneMeta.textContent = metaParts.join(' | ');
    paneHeader.appendChild(paneMeta);

    // Link to full run detail
    const viewBtn = document.createElement('button');
    viewBtn.className = 'split-view-btn';
    viewBtn.textContent = 'Full view';
    viewBtn.addEventListener('click', () => navigate('/run/' + encodeURIComponent(run.id)));
    paneHeader.appendChild(viewBtn);

    pane.appendChild(paneHeader);

    // Feed
    const feed = document.createElement('div');
    feed.className = 'run-feed';
    if (data && data.metrics) {
      renderEvents(feed, data.metrics.feedItems, run.id);
    } else {
      feed.innerHTML = '<div class="empty-state">Could not load data</div>';
    }

    // Sync scroll
    feed.addEventListener('scroll', () => {
      if (!syncScroll || _syncingScroll) return;
      _syncingScroll = true;
      requestAnimationFrame(() => {
        const frac = feed.scrollTop / Math.max(1, feed.scrollHeight - feed.clientHeight);
        for (const other of feeds) {
          if (other !== feed) {
            other.scrollTop = frac * (other.scrollHeight - other.clientHeight);
          }
        }
        _syncingScroll = false;
      });
    });

    feeds.push(feed);
    pane.appendChild(feed);
    layout.appendChild(pane);
  }

  container.appendChild(layout);

  // Listen for toggle changes
  const unsub = subscribe(() => {
    for (let i = 0; i < runs.length; i++) {
      const data = allData[i];
      if (data && data.metrics) {
        renderEvents(feeds[i], data.metrics.feedItems, runs[i].id);
      }
    }
  });

  container._cleanup = () => unsub();
}

export function cleanupSplitCompare(container) {
  if (container._cleanup) {
    container._cleanup();
    container._cleanup = null;
  }
}
