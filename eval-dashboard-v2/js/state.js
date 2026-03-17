// ── Centralized state management ──

const STORAGE_KEY = 'eval-dash-v2';

export const state = {
  // Data
  manifest: null,        // Raw manifest data
  runs: [],              // Processed run objects from manifest
  dimensions: {},        // { name: { label, values } }

  // Cached data (loaded on demand)
  jsonlCache: new Map(), // runId → { events, metrics }
  judgeCache: new Map(), // path → judge JSON
  summaryCache: new Map(), // runId → summary JSON

  // UI state
  filters: {},           // { dimensionName: Set<selectedValues> }
  hideContaminated: true, // hide contaminated runs by default
  compareSort: { col: null, dir: 'asc' },
  compareExpanded: new Set(), // keys of expanded compare rows
  checkedRuns: new Set(), // run IDs checked for split compare

  // Event type visibility (for run detail / split compare)
  show: { text: true, user: true, tools: false, result: false, thinking: false },
  expanded: new Set(),    // event keys that are expanded
  collapseOpen: new Set(), // event keys with collapse open

  // Listeners
  _listeners: [],
};

/** Subscribe to state changes */
export function subscribe(fn) {
  state._listeners.push(fn);
  return () => { state._listeners = state._listeners.filter(l => l !== fn); };
}

/** Notify all subscribers */
export function notify() {
  for (const fn of state._listeners) fn(state);
}

/** Save user preferences to localStorage */
export function savePrefs() {
  const filters = {};
  for (const [k, v] of Object.entries(state.filters)) {
    filters[k] = [...v];
  }
  const prefs = {
    show: state.show,
    filters,
    compareSort: state.compareSort,
    hideContaminated: state.hideContaminated,
  };
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs)); } catch (_) {}
}

/** Load user preferences from localStorage */
export function loadPrefs() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const prefs = JSON.parse(raw);
    if (prefs.show) state.show = prefs.show;
    if (prefs.filters) {
      for (const [k, v] of Object.entries(prefs.filters)) {
        state.filters[k] = new Set(v);
      }
    }
    if (prefs.compareSort) state.compareSort = prefs.compareSort;
    if (prefs.hideContaminated != null) state.hideContaminated = prefs.hideContaminated;
  } catch (_) {}
}

/** Check if a run passes all active filters */
export function runPassesFilters(run) {
  if (state.hideContaminated && run.contaminated) return false;
  for (const [dim, selected] of Object.entries(state.filters)) {
    if (selected.size === 0) continue;
    const val = run.dimensions ? run.dimensions[dim] : undefined;
    if (val === undefined) continue;
    if (!selected.has(val)) return false;
  }
  return true;
}

/** Get runs that pass current filters */
export function getFilteredRuns() {
  return state.runs.filter(r => runPassesFilters(r));
}

/** Toggle a filter value */
export function toggleFilter(dim, val, allValues) {
  if (!state.filters[dim]) state.filters[dim] = new Set();
  const f = state.filters[dim];

  if (f.size === 0) {
    state.filters[dim] = new Set([val]);
  } else if (f.has(val) && f.size === 1) {
    state.filters[dim] = new Set();
  } else if (f.has(val)) {
    f.delete(val);
  } else {
    f.add(val);
    if (f.size === allValues.length) state.filters[dim] = new Set();
  }

  savePrefs();
  notify();
}

/** Toggle hiding of contaminated runs */
export function toggleContaminated() {
  state.hideContaminated = !state.hideContaminated;
  savePrefs();
  notify();
}

/** Clear all filters */
export function clearFilters() {
  state.filters = {};
  savePrefs();
  notify();
}

/** Set compare sort */
export function setCompareSort(col) {
  if (state.compareSort.col === col) {
    state.compareSort.dir = state.compareSort.dir === 'asc' ? 'desc' : 'asc';
  } else {
    state.compareSort.col = col;
    state.compareSort.dir = 'asc';
  }
  savePrefs();
  notify();
}

/** Toggle a row's expanded state in compare table */
export function toggleCompareExpanded(key) {
  if (state.compareExpanded.has(key)) state.compareExpanded.delete(key);
  else state.compareExpanded.add(key);
  notify();
}

/** Toggle a run's checked state for split compare */
export function toggleChecked(runId) {
  if (state.checkedRuns.has(runId)) {
    state.checkedRuns.delete(runId);
  } else {
    // Max 3 checked
    if (state.checkedRuns.size >= 3) return;
    state.checkedRuns.add(runId);
  }
  notify();
}

/** Clear all checked runs */
export function clearChecked() {
  state.checkedRuns.clear();
  notify();
}
