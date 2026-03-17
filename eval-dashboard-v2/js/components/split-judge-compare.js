// ── Screen: Split Judge Compare ──
import { state, subscribe } from '../state.js';
import { loadJudgeData, getRunMetrics } from '../data.js';
import { navigate } from '../router.js';
import { esc } from '../utils/format.js';

const CRITERION_LABELS = {
  data_model: 'Data model',
  key_relationships: 'Key relationships',
  messy_data: 'Messy data handling',
  scd_snapshots: 'SCD / Snapshots',
  documentation: 'Documentation',
  testing: 'Testing',
  backfill: 'Backfill',
  source_freshness: 'Source freshness',
  incremental: 'Incremental strategy',
};

const FOUNDATION_KEYS = ['data_model', 'key_relationships', 'messy_data', 'documentation', 'testing'];
const ADVANCED_KEYS = ['scd_snapshots', 'backfill', 'source_freshness', 'incremental'];

function scoreColor(score, max) {
  const pct = score / max;
  return pct >= 0.6 ? 'var(--green)' : pct >= 0.35 ? 'var(--amber)' : 'var(--red)';
}

function criterionColor(score) {
  return score >= 3 ? 'var(--green)' : score >= 2 ? 'var(--amber)' : score >= 1 ? 'var(--text)' : 'var(--red)';
}

export async function renderSplitJudgeCompare(container, runIds) {
  container.innerHTML = '<div class="loading">Loading judge data for comparison...</div>';

  if (!runIds || runIds.length < 2) {
    container.innerHTML = '<div class="empty-state">Select 2-3 runs to compare judging</div>';
    return;
  }

  // Load all runs in parallel
  const runs = runIds.map(id => state.runs.find(r => r.id === id)).filter(Boolean);
  if (runs.length < 2) {
    container.innerHTML = '<div class="empty-state">Could not find selected runs</div>';
    return;
  }

  // Load judge data for each run
  const judgeDataPromises = runs.map(async (run) => {
    if (!run.judges) return null;
    const firstJudge = Object.values(run.judges)[0];
    if (!firstJudge || !firstJudge.path) return null;
    return await loadJudgeData(firstJudge.path);
  });
  const allJudgeData = await Promise.all(judgeDataPromises);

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
  title.textContent = `Comparing Judge Scores (${runs.length} runs)`;
  header.appendChild(title);

  container.appendChild(header);

  // Panes layout
  const layout = document.createElement('div');
  layout.className = 'split-layout';
  layout.style.gridTemplateColumns = `repeat(${runs.length}, 1fr)`;

  for (let i = 0; i < runs.length; i++) {
    const run = runs[i];
    const data = allJudgeData[i];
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
    const dims = run.dimensions || {};
    const metaParts = [];
    if (dims.prompt) metaParts.push(dims.prompt);
    if (dims.model) metaParts.push(dims.model);
    if (dims.skills) metaParts.push(dims.skills);
    if (dims.run) metaParts.push(`run ${dims.run}`);
    paneMeta.textContent = metaParts.join(' | ');
    paneHeader.appendChild(paneMeta);

    // Link to full run detail
    const viewBtn = document.createElement('button');
    viewBtn.className = 'split-view-btn';
    viewBtn.textContent = 'Full view';
    viewBtn.addEventListener('click', () => navigate('/run/' + encodeURIComponent(run.id)));
    paneHeader.appendChild(viewBtn);

    pane.appendChild(paneHeader);

    // Judge content
    const judgeContent = document.createElement('div');
    judgeContent.className = 'run-feed';

    if (!data) {
      judgeContent.innerHTML = '<div class="empty-state">No judge data available</div>';
    } else {
      renderJudgeContent(judgeContent, data);
    }

    pane.appendChild(judgeContent);
    layout.appendChild(pane);
  }

  container.appendChild(layout);
}

function renderJudgeContent(container, data) {
  const content = document.createElement('div');
  content.className = 'judge-compare-content';

  // Total score with tier breakdown
  const total = document.createElement('div');
  total.className = 'jd-total';
  const hasTiers = data.foundation_total != null && data.advanced_total != null;
  let totalText = (data.total || 0) + '/' + (data.max || 27);
  if (hasTiers) {
    totalText += `\nFoundation: ${data.foundation_total}/${data.foundation_max || 15}\nAdvanced: ${data.advanced_total}/${data.advanced_max || 12}`;
  }
  total.textContent = totalText;
  total.style.whiteSpace = 'pre-line';
  total.style.marginBottom = '12px';
  content.appendChild(total);

  // Scores table
  if (data.scores) {
    const table = document.createElement('table');
    table.className = 'judge-compare-table';
    const thead = document.createElement('thead');
    thead.innerHTML = '<tr><th>Criterion</th><th>Score</th><th>Notes</th></tr>';
    table.appendChild(thead);
    const tbody = document.createElement('tbody');

    if (hasTiers) {
      const tiers = [
        { name: 'Foundation', keys: FOUNDATION_KEYS, total: data.foundation_total, max: data.foundation_max || 15 },
        { name: 'Advanced', keys: ADVANCED_KEYS, total: data.advanced_total, max: data.advanced_max || 12 },
      ];
      for (const tier of tiers) {
        const tierColor = scoreColor(tier.total, tier.max);
        const hdr = document.createElement('tr');
        hdr.className = 'jd-tier-header';
        hdr.innerHTML = `<td class="jd-tier-label">${tier.name}</td><td class="jd-tier-score" style="color:${tierColor}">${tier.total}/${tier.max}</td><td></td>`;
        tbody.appendChild(hdr);
        for (const key of tier.keys) {
          const entry = data.scores[key];
          if (!entry) continue;
          tbody.appendChild(createCriterionRow(key, entry, true));
        }
      }
    } else {
      for (const [key, entry] of Object.entries(data.scores)) {
        tbody.appendChild(createCriterionRow(key, entry, false));
      }
    }
    table.appendChild(tbody);
    content.appendChild(table);
  }

  // Observations
  if (data.observations?.length > 0) {
    const section = document.createElement('div');
    section.className = 'jd-section';
    section.innerHTML = '<h4>Observations</h4>';
    const ul = document.createElement('ul');
    for (const obs of data.observations) {
      const li = document.createElement('li');
      li.textContent = obs;
      ul.appendChild(li);
    }
    section.appendChild(ul);
    content.appendChild(section);
  }

  // Blog gold
  if (data.blog_gold?.length > 0) {
    const section = document.createElement('div');
    section.className = 'jd-section';
    section.innerHTML = '<h4>Blog Gold</h4>';
    const ul = document.createElement('ul');
    for (const item of data.blog_gold) {
      const li = document.createElement('li');
      li.textContent = item;
      ul.appendChild(li);
    }
    section.appendChild(ul);
    content.appendChild(section);
  }

  container.appendChild(content);
}

function createCriterionRow(key, entry, indent) {
  const tr = document.createElement('tr');
  const tdCrit = document.createElement('td');
  tdCrit.className = 'jd-criterion';
  if (indent) tdCrit.style.paddingLeft = '20px';
  tdCrit.textContent = CRITERION_LABELS[key] || key;
  const tdScore = document.createElement('td');
  tdScore.className = 'jd-score';
  tdScore.textContent = entry.score + '/3';
  tdScore.style.color = criterionColor(entry.score);
  const tdNotes = document.createElement('td');
  tdNotes.className = 'jd-notes';
  tdNotes.textContent = entry.notes || '';
  tr.appendChild(tdCrit);
  tr.appendChild(tdScore);
  tr.appendChild(tdNotes);
  return tr;
}

export function cleanupSplitJudgeCompare(container) {
  if (container._cleanup) {
    container._cleanup();
    container._cleanup = null;
  }
}
