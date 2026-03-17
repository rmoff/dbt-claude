// ── Main entry point ──
import { state, loadPrefs, subscribe, notify } from './state.js';
import { loadManifest, loadAllSummaries } from './data.js';
import { registerRoutes, onNavigate, initRouter, getCurrentRoute } from './router.js';
import { renderTopbar, renderFilterBar } from './components/topbar.js';
import { renderCompareTable } from './components/compare-table.js';
import { renderRunDetail, cleanupRunDetail } from './components/run-detail.js';
import { renderSplitCompare, cleanupSplitCompare } from './components/split-compare.js';
import { renderSplitJudgeCompare, cleanupSplitJudgeCompare } from './components/split-judge-compare.js';

// Configure marked
if (typeof marked !== 'undefined') {
  marked.setOptions({ breaks: true, gfm: true });
}

// DOM references
const topbarEl = document.getElementById('topbar');
const filterBarEl = document.getElementById('filter-bar');
const mountEl = document.getElementById('mount');

let _currentScreen = null;

// ── Route definitions ──
registerRoutes([
  { name: 'compare', pattern: '/' },
  { name: 'run', pattern: '/run/:id' },
  { name: 'split', pattern: '/compare' },
  { name: 'split-judge', pattern: '/compare-judges' },
]);

// ── Screen management ──
function cleanupCurrentScreen() {
  if (_currentScreen === 'run') {
    cleanupRunDetail(mountEl);
  } else if (_currentScreen === 'split') {
    cleanupSplitCompare(mountEl);
  } else if (_currentScreen === 'split-judge') {
    cleanupSplitJudgeCompare(mountEl);
  }
}

async function handleRoute({ route, params, query }) {
  cleanupCurrentScreen();
  _currentScreen = route;

  // Update topbar
  renderTopbar(topbarEl);

  switch (route) {
    case 'compare':
      filterBarEl.style.display = 'flex';
      renderFilterBar(filterBarEl);
      renderCompareTable(mountEl);
      break;

    case 'run':
      filterBarEl.style.display = 'none';
      await renderRunDetail(mountEl, params.id);
      break;

    case 'split':
      filterBarEl.style.display = 'none';
      const ids = query.ids ? query.ids.split(',') : [];
      await renderSplitCompare(mountEl, ids);
      break;

    case 'split-judge':
      filterBarEl.style.display = 'none';
      const judgeIds = query.ids ? query.ids.split(',') : [];
      await renderSplitJudgeCompare(mountEl, judgeIds);
      break;

    default:
      filterBarEl.style.display = 'flex';
      renderFilterBar(filterBarEl);
      renderCompareTable(mountEl);
  }
}

// ── State change handler ──
subscribe(() => {
  renderTopbar(topbarEl);
  const route = getCurrentRoute();
  if (route.route === 'compare') {
    renderFilterBar(filterBarEl);
    renderCompareTable(mountEl);
  }
  // Run detail and split compare handle their own re-renders via internal subscriptions
});

// ── Initialize ──
async function init() {
  loadPrefs();

  // Show loading state
  mountEl.innerHTML = '<div class="loading">Loading manifest...</div>';

  await loadManifest();
  await loadAllSummaries();

  // Set up routing
  onNavigate(handleRoute);
  initRouter();
}

init();
