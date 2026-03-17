// ── Top navigation bar ──
import { state, toggleFilter, clearFilters, toggleContaminated, savePrefs, notify } from '../state.js';
import { navigate, getCurrentRoute } from '../router.js';
import { esc } from '../utils/format.js';

export function renderTopbar(container) {
  const route = getCurrentRoute();
  container.innerHTML = '';

  // Left section
  const left = document.createElement('div');
  left.className = 'topbar-left';

  if (route.route !== 'compare') {
    const back = document.createElement('button');
    back.className = 'topbar-btn';
    back.innerHTML = '&larr; Back';
    back.addEventListener('click', () => navigate('/'));
    left.appendChild(back);
  }

  const title = document.createElement('span');
  title.className = 'topbar-title';
  title.textContent = 'dbt EVAL//DASHBOARD';
  title.addEventListener('click', () => navigate('/'));
  left.appendChild(title);

  container.appendChild(left);

  // Contaminated toggle (only on compare view, not log viewer)
  const hasContaminated = state.runs.some(r => r.contaminated);
  if (hasContaminated && route.route === 'compare') {
    const contam = document.createElement('button');
    contam.className = 'topbar-btn contam-toggle';
    if (!state.hideContaminated) contam.classList.add('active');
    contam.textContent = state.hideContaminated ? 'CONTAMINATED: HIDDEN' : 'CONTAMINATED: SHOWN';
    contam.addEventListener('click', toggleContaminated);
    container.appendChild(contam);
  }

  // Right section
  const right = document.createElement('div');
  right.className = 'topbar-right';

  const attrib = document.createElement('span');
  attrib.className = 'topbar-attrib';
  attrib.innerHTML = '<a href="https://rmoff.net" target="_blank">@rmoff</a>';
  right.appendChild(attrib);

  container.appendChild(right);
}

export function renderFilterBar(container) {
  container.innerHTML = '';

  // Collect all dimensions
  const allDims = { ...state.dimensions };
  for (const run of state.runs) {
    if (!run.dimensions) continue;
    for (const [k, v] of Object.entries(run.dimensions)) {
      if (!allDims[k]) allDims[k] = { label: k.charAt(0).toUpperCase() + k.slice(1), values: [] };
      if (!allDims[k].values.includes(v)) {
        allDims[k].values = [...new Set([...allDims[k].values, v])].sort();
      }
    }
  }

  for (const [dim, meta] of Object.entries(allDims)) {
    if (!meta.values || meta.values.length <= 1) continue;
    // Hide 'run' dimension in compare view (shown as expandable sub-rows)
    if (dim === 'run') continue;

    const group = document.createElement('div');
    group.className = 'filter-group';

    const label = document.createElement('span');
    label.className = 'filter-label';
    label.textContent = meta.label + ':';
    group.appendChild(label);

    for (const val of meta.values) {
      const pill = document.createElement('button');
      pill.className = 'filter-pill';
      pill.textContent = val;
      const isActive = !state.filters[dim] || state.filters[dim].size === 0 || state.filters[dim].has(val);
      if (isActive) pill.classList.add('active');
      pill.addEventListener('click', () => toggleFilter(dim, val, meta.values));
      group.appendChild(pill);
    }
    container.appendChild(group);
  }

  // "show all" button
  const hasActiveFilter = Object.values(state.filters).some(s => s.size > 0);
  if (hasActiveFilter) {
    const showAll = document.createElement('button');
    showAll.className = 'filter-pill active filter-clear';
    showAll.textContent = 'show all';
    showAll.addEventListener('click', clearFilters);
    container.appendChild(showAll);
  }
}

export function renderEventToggles(container) {
  container.innerHTML = '';

  const toggles = [
    { key: 'text', label: 'agent', cls: 'tog-text' },
    { key: 'user', label: 'user', cls: 'tog-user' },
    { key: 'tools', label: 'tool_use', cls: 'tog-tools' },
    { key: 'result', label: 'tool_result', cls: 'tog-result' },
    { key: 'thinking', label: 'thinking', cls: 'tog-thinking' },
  ];

  const group = document.createElement('div');
  group.className = 'tog-group';

  const logLabel = document.createElement('span');
  logLabel.className = 'tog-label';
  logLabel.textContent = 'Log:';
  group.appendChild(logLabel);

  for (const t of toggles) {
    const btn = document.createElement('button');
    btn.className = `tog ${t.cls}`;
    btn.classList.toggle('on', state.show[t.key]);
    btn.textContent = (state.show[t.key] ? '[x] ' : '[ ] ') + t.label;
    btn.addEventListener('click', () => {
      state.show[t.key] = !state.show[t.key];
      btn.classList.toggle('on', state.show[t.key]);
      btn.textContent = (state.show[t.key] ? '[x] ' : '[ ] ') + t.label;
      savePrefs();
      notify();
    });
    group.appendChild(btn);
  }

  // "show full log" button
  const showFullBtn = document.createElement('button');
  showFullBtn.className = 'tog tog-show-all';
  showFullBtn.textContent = 'show full log';
  showFullBtn.addEventListener('click', () => {
    for (const t of toggles) {
      state.show[t.key] = true;
    }
    savePrefs();
    notify();
  });
  group.appendChild(showFullBtn);

  container.appendChild(group);
}
