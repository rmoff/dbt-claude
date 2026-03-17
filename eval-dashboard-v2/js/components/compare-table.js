// ── Screen 1: Compare Table ──
import { state, getFilteredRuns, setCompareSort, toggleCompareExpanded, toggleChecked, clearChecked } from '../state.js';
import { groupRunsByBase, aggregateMetrics, getRunMetrics } from '../data.js';
import { fmtTokens, fmtDuration, fmtCost, esc, shortModel } from '../utils/format.js';
import { navigate } from '../router.js';
import { showJudgeDetail, showMultiJudgeDetail } from './judge-panel.js';
import { showEvalDetail, showMultiEvalDetail } from './eval-panel.js';

const METRIC_COLS = [
  {
    key: 'foundationTotal', label: 'F /15', group: 'LLM Judge', groupStart: true,
    fmt: (v, row) => {
      if (v == null) return '-';
      return Math.round(v) + '/15';
    },
    lower: false,
  },
  {
    key: 'advancedTotal', label: 'A /12', group: 'LLM Judge',
    fmt: (v, row) => {
      if (v == null) return '-';
      return Math.round(v) + '/12';
    },
    lower: false,
  },
  {
    key: 'judgeTotal', label: 'Total /27', group: 'LLM Judge',
    fmt: (v, row) => {
      if (v == null) return '-';
      const max = row.metrics.judgeMax || 27;
      if (row.metrics.isSingle) return Math.round(v) + '/' + max;
      const range = row.metrics.judgeTotal_range || 0;
      const n = row.metrics.runCount || 1;
      return range > 0 ? `${Math.round(v)}/${max} ±${Math.round(range / 2)} (n=${n})` : `${Math.round(v)}/${max} (n=${n})`;
    },
    lower: false,
  },
  {
    key: 'valPass', label: 'Pass', group: 'Eval', groupStart: true,
    fmt: (v, row) => {
      if (v == null) return '-';
      if (row.metrics.isSingle) return String(v);
      const range = row.metrics.valPass_range || 0;
      return range > 0 ? `${Math.round(v)} ±${Math.round(range / 2)}` : String(Math.round(v));
    },
    lower: false,
  },
  {
    key: 'valFail', label: 'Fail', group: 'Eval',
    fmt: (v, row) => {
      if (v == null) return '-';
      if (row.metrics.isSingle) return String(v);
      const range = row.metrics.valFail_range || 0;
      return range > 0 ? `${Math.round(v)} ±${Math.round(range / 2)}` : String(Math.round(v));
    },
    lower: true,
  },
  {
    key: 'valWarn', label: 'Warn', group: 'Eval',
    fmt: (v, row) => {
      if (v == null) return '-';
      if (row.metrics.isSingle) return String(v);
      const range = row.metrics.valWarn_range || 0;
      return range > 0 ? `${Math.round(v)} ±${Math.round(range / 2)}` : String(Math.round(v));
    },
    lower: true,
  },
  {
    key: 'turns', label: 'Turns', group: 'Session', groupStart: true,
    fmt: (v, row) => {
      if (v == null) return '-';
      if (row.metrics.isSingle) return String(Math.round(v));
      const range = row.metrics.turns_range || 0;
      return range > 0 ? `${Math.round(v)} ±${Math.round(range / 2)}` : String(Math.round(v));
    },
    lower: true,
  },
  {
    key: 'cost', label: 'Cost', group: 'Session',
    fmt: (v, row) => {
      if (v == null) return '-';
      if (row.metrics.isSingle) return fmtCost(v);
      const range = row.metrics.cost_range || 0;
      return range > 0 ? `${fmtCost(v)} ±${fmtCost(range / 2)}` : fmtCost(v);
    },
    lower: true,
  },
  {
    key: 'duration', label: 'Duration', group: 'Session',
    fmt: (v, row) => {
      if (v == null) return '-';
      if (row.metrics.isSingle) return fmtDuration(v);
      const range = row.metrics.duration_range || 0;
      return range > 0 ? `${fmtDuration(v)} ±${fmtDuration(range / 2)}` : fmtDuration(v);
    },
    lower: true,
  },
];

export function renderCompareTable(container) {
  container.innerHTML = '';

  const visible = getFilteredRuns();
  if (visible.length === 0) {
    container.innerHTML = '<div class="empty-state">No runs match current filters</div>';
    return;
  }

  const groups = groupRunsByBase(visible);

  // Collect dimension names (excluding run)
  const dimNames = new Set();
  for (const run of visible) {
    if (run.dimensions) {
      for (const k of Object.keys(run.dimensions)) {
        if (k !== 'source' && k !== 'run') dimNames.add(k);
      }
    }
  }
  const dimCols = [...dimNames];

  // Build row data
  let rows = groups.map(group => {
    const agg = aggregateMetrics(group.runs);
    return {
      run: group.runs[0],
      dims: group.baseDims,
      metrics: agg,
      group,
    };
  });

  // Sort
  if (state.compareSort.col) {
    const col = state.compareSort.col;
    const dir = state.compareSort.dir === 'asc' ? 1 : -1;
    rows.sort((a, b) => {
      let va, vb;
      if (dimCols.includes(col)) {
        va = a.dims[col] || '';
        vb = b.dims[col] || '';
        return va.localeCompare(vb) * dir;
      }
      va = a.metrics[col];
      vb = b.metrics[col];
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      return (va - vb) * dir;
    });
  }

  // Find best/worst for each metric
  const extremes = {};
  for (const mc of METRIC_COLS) {
    const vals = rows.map(r => r.metrics[mc.key]).filter(v => v != null && typeof v === 'number');
    if (vals.length < 2) continue;
    extremes[mc.key] = {
      best: mc.lower ? Math.min(...vals) : Math.max(...vals),
      worst: mc.lower ? Math.max(...vals) : Math.min(...vals),
    };
  }

  // Build all column definitions
  const allCols = [
    { key: '_check', label: '', isDim: false, isCheck: true },
    { key: '_expand', label: '', isDim: false, isExpand: true },
    ...dimCols.map(d => ({
      key: d,
      label: state.dimensions[d]?.label || d.charAt(0).toUpperCase() + d.slice(1),
      isDim: true,
    })),
    ...METRIC_COLS.map(m => ({ ...m, isDim: false })),
  ];

  const table = document.createElement('table');
  table.className = 'compare-table';

  // Group header row
  const thead = document.createElement('thead');
  const groupRow = document.createElement('tr');
  let gi = 0;
  while (gi < allCols.length) {
    const col = allCols[gi];
    if (col.group) {
      let span = 1;
      while (gi + span < allCols.length && allCols[gi + span].group === col.group) span++;
      const gth = document.createElement('th');
      gth.colSpan = span;
      gth.textContent = col.group;
      gth.className = 'col-group-header col-group-start';
      groupRow.appendChild(gth);
      gi += span;
    } else {
      let span = 1;
      while (gi + span < allCols.length && !allCols[gi + span].group) span++;
      const gth = document.createElement('th');
      if (span > 1) gth.colSpan = span;
      gth.className = 'col-group-header';
      groupRow.appendChild(gth);
      gi += span;
    }
  }
  thead.appendChild(groupRow);

  // Column header row
  const hrow = document.createElement('tr');
  for (const col of allCols) {
    const th = document.createElement('th');
    th.textContent = col.label;
    if (col.groupStart) th.classList.add('col-group-start');
    if (col.isCheck || col.isExpand) {
      th.style.width = '28px';
      th.style.cursor = 'default';
    } else {
      if (state.compareSort.col === col.key) {
        th.classList.add(state.compareSort.dir === 'asc' ? 'sorted-asc' : 'sorted-desc');
      }
      th.addEventListener('click', () => setCompareSort(col.key));
    }
    hrow.appendChild(th);
  }
  thead.appendChild(hrow);
  table.appendChild(thead);

  // Body
  const tbody = document.createElement('tbody');
  for (const row of rows) {
    const rowKey = JSON.stringify(row.dims);
    const isExpanded = state.compareExpanded.has(rowKey);
    const hasMultiple = row.group.runs.length > 1;

    const isContaminated = row.group.runs.some(r => r.contaminated);

    const tr = document.createElement('tr');
    if (isContaminated) tr.classList.add('contaminated-row');
    tr.addEventListener('click', () => {
      if (hasMultiple) {
        toggleCompareExpanded(rowKey);
      } else {
        navigate('/run/' + encodeURIComponent(row.run.id));
      }
    });

    for (const col of allCols) {
      const td = document.createElement('td');
      if (col.groupStart) td.classList.add('col-group-start');

      if (col.isCheck) {
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.className = 'run-check';
        // For groups: check the first run
        const checkId = row.run.id;
        cb.checked = state.checkedRuns.has(checkId);
        cb.addEventListener('click', (e) => {
          e.stopPropagation();
          toggleChecked(checkId);
        });
        td.appendChild(cb);
      } else if (col.isExpand) {
        td.className = 'expand-cell';
        if (isContaminated && hasMultiple) {
          td.textContent = isExpanded ? '⚠️[-]' : '⚠️[+]';
        } else if (isContaminated) {
          td.textContent = '⚠️';
        } else if (hasMultiple) {
          td.textContent = isExpanded ? '[-]' : '[+]';
        }
      } else if (col.isDim) {
        td.className = 'dim-val';
        td.textContent = row.dims[col.key] || '-';
      } else if (col.key === 'valPass') {
        renderEvalCell(td, col, row, 'var(--green)');
      } else if (col.key === 'valFail') {
        renderEvalCell(td, col, row, 'var(--red)');
      } else if (col.key === 'valWarn') {
        renderEvalCell(td, col, row, 'var(--amber)');
      } else if (col.key === 'judgeTotal' || col.key === 'foundationTotal' || col.key === 'advancedTotal') {
        renderJudgeCell(td, col, row);
      } else {
        const v = row.metrics[col.key];
        td.textContent = col.fmt(v, row);
        if (v != null && extremes[col.key]) {
          if (v === extremes[col.key].best) td.classList.add('metric-best');
          else if (v === extremes[col.key].worst) td.classList.add('metric-worst');
        }
      }
      tr.appendChild(td);
    }
    tbody.appendChild(tr);

    // Expanded sub-rows
    if (isExpanded && hasMultiple) {
      for (const subRun of row.group.runs) {
        const subMetrics = getRunMetrics(subRun);
        const subTr = document.createElement('tr');
        subTr.className = 'sub-row';
        if (subRun.contaminated) subTr.classList.add('contaminated-row');
        subTr.addEventListener('click', () => navigate('/run/' + encodeURIComponent(subRun.id)));

        for (const col of allCols) {
          const td = document.createElement('td');
          if (col.groupStart) td.classList.add('col-group-start');

          if (col.isCheck) {
            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.className = 'run-check';
            cb.checked = state.checkedRuns.has(subRun.id);
            cb.addEventListener('click', (e) => {
              e.stopPropagation();
              toggleChecked(subRun.id);
            });
            td.appendChild(cb);
          } else if (col.isExpand) {
            if (subRun.contaminated) {
              td.className = 'expand-cell';
              td.textContent = '⚠️';
            }
          } else if (col.isDim) {
            td.className = 'dim-val';
            if (col === allCols.find(c => c.isDim)) {
              td.style.paddingLeft = '24px';
              td.textContent = 'run ' + (subRun.dimensions?.run || '?');
            }
          } else if (col.key === 'valPass') {
            td.textContent = String(subMetrics.valPass || 0);
            if (subMetrics.valPass > 0) td.style.color = 'var(--green)';
            td.style.cursor = 'pointer';
            td.addEventListener('click', (e) => { e.stopPropagation(); showEvalDetail(subRun); });
          } else if (col.key === 'valFail') {
            td.textContent = String(subMetrics.valFail || 0);
            if (subMetrics.valFail > 0) td.style.color = 'var(--red)';
            td.style.cursor = 'pointer';
            td.addEventListener('click', (e) => { e.stopPropagation(); showEvalDetail(subRun); });
          } else if (col.key === 'valWarn') {
            td.textContent = String(subMetrics.valWarn || 0);
            if (subMetrics.valWarn > 0) td.style.color = 'var(--amber)';
            td.style.cursor = 'pointer';
            td.addEventListener('click', (e) => { e.stopPropagation(); showEvalDetail(subRun); });
          } else if (col.key === 'judgeTotal') {
            const jv = subMetrics.judgeTotal;
            if (jv != null) {
              td.textContent = Math.round(jv) + '/' + (subMetrics.judgeMax || 27);
              td.style.color = scoreColor(jv, subMetrics.judgeMax || 27);
              td.style.cursor = 'pointer';
              td.addEventListener('click', (e) => { e.stopPropagation(); showJudgeDetail(subRun); });
            } else {
              td.textContent = '-';
            }
          } else if (col.key === 'foundationTotal') {
            td.textContent = subMetrics.foundationTotal != null ? Math.round(subMetrics.foundationTotal) + '/15' : '-';
            if (subMetrics.foundationTotal != null) td.style.color = scoreColor(subMetrics.foundationTotal, 15);
          } else if (col.key === 'advancedTotal') {
            td.textContent = subMetrics.advancedTotal != null ? Math.round(subMetrics.advancedTotal) + '/12' : '-';
            if (subMetrics.advancedTotal != null) td.style.color = scoreColor(subMetrics.advancedTotal, 12);
          } else if (col.key === 'turns') {
            td.textContent = String(subMetrics.turns || 0);
          } else if (col.key === 'cost') {
            td.textContent = subMetrics.cost != null ? fmtCost(subMetrics.cost) : '-';
          } else if (col.key === 'duration') {
            td.textContent = subMetrics.duration != null ? fmtDuration(subMetrics.duration) : '-';
          } else {
            td.textContent = '-';
          }
          subTr.appendChild(td);
        }
        tbody.appendChild(subTr);
      }
    }
  }
  table.appendChild(tbody);
  container.appendChild(table);

  // Compare Logs action bar (appears when 2-3 are checked)
  renderCompareAction(container);
}

function scoreColor(v, max) {
  const pct = v / (max || 27);
  return pct >= 0.6 ? 'var(--green)' : pct >= 0.35 ? 'var(--amber)' : 'var(--red)';
}

function renderEvalCell(td, col, row, color) {
  const v = row.metrics[col.key];
  td.textContent = col.fmt(v, row);
  if (v > 0) td.style.color = color;
  td.style.cursor = 'pointer';
  td.addEventListener('click', (e) => {
    e.stopPropagation();
    if (row.metrics.isSingle) showEvalDetail(row.run);
    else showMultiEvalDetail(row.group.runs);
  });
}

function renderJudgeCell(td, col, row) {
  const v = row.metrics[col.key];
  td.textContent = col.fmt(v, row);
  if (v != null) {
    const max = col.key === 'foundationTotal' ? 15 : col.key === 'advancedTotal' ? 12 : (row.metrics.judgeMax || 27);
    td.style.color = scoreColor(v, max);
    td.style.cursor = 'pointer';
    td.addEventListener('click', (e) => {
      e.stopPropagation();
      if (row.metrics.isSingle) showJudgeDetail(row.run);
      else showMultiJudgeDetail(row.group.runs);
    });
  }
}

function renderCompareAction(container) {
  // Remove existing action bar
  const existing = container.querySelector('.compare-action');
  if (existing) existing.remove();

  if (state.checkedRuns.size >= 2) {
    const bar = document.createElement('div');
    bar.className = 'compare-action';

    const label = document.createElement('span');
    label.textContent = `${state.checkedRuns.size} runs selected`;
    bar.appendChild(label);

    const btnLogs = document.createElement('button');
    btnLogs.className = 'compare-action-btn';
    btnLogs.textContent = 'Compare Logs';
    btnLogs.addEventListener('click', () => {
      const ids = [...state.checkedRuns].join(',');
      navigate('/compare', { ids });
    });
    bar.appendChild(btnLogs);

    const btnJudges = document.createElement('button');
    btnJudges.className = 'compare-action-btn';
    btnJudges.textContent = 'Compare Judging';
    btnJudges.addEventListener('click', () => {
      const ids = [...state.checkedRuns].join(',');
      navigate('/compare-judges', { ids });
    });
    bar.appendChild(btnJudges);

    const clearBtn = document.createElement('button');
    clearBtn.className = 'compare-action-clear';
    clearBtn.textContent = 'Clear';
    clearBtn.addEventListener('click', clearChecked);
    bar.appendChild(clearBtn);

    container.appendChild(bar);
  }
}
