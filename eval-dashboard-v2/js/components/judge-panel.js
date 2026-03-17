// ── Judge detail modal ──
import { loadJudgeData, getRunMetrics } from '../data.js';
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

function createOverlay() {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';

  const panel = document.createElement('div');
  panel.className = 'judge-detail';

  const closeBtn = document.createElement('button');
  closeBtn.className = 'jd-close';
  closeBtn.textContent = '[x]';
  closeBtn.addEventListener('click', () => overlay.remove());
  panel.appendChild(closeBtn);

  overlay.appendChild(panel);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) overlay.remove();
  });

  const escHandler = (e) => {
    if (e.key === 'Escape') { overlay.remove(); document.removeEventListener('keydown', escHandler); }
  };
  document.addEventListener('keydown', escHandler);

  return { overlay, panel };
}

/** Show judge detail for a single run */
export async function showJudgeDetail(run) {
  if (!run.judges) return;

  // Load first judge's full data
  const firstJudge = Object.values(run.judges)[0];
  if (!firstJudge || !firstJudge.path) return;

  const data = await loadJudgeData(firstJudge.path);
  if (!data) return;

  const { overlay, panel } = createOverlay();

  const title = document.createElement('h3');
  title.textContent = '-- JUDGE: ' + run.id + ' --';
  panel.appendChild(title);

  // Total score with tier breakdown
  const total = document.createElement('div');
  total.className = 'jd-total';
  const hasTiers = data.foundation_total != null && data.advanced_total != null;
  let totalText = (data.total || 0) + '/' + (data.max || 27);
  if (hasTiers) {
    totalText += `  (Foundation: ${data.foundation_total}/${data.foundation_max || 15} | Advanced: ${data.advanced_total}/${data.advanced_max || 12})`;
  }
  total.textContent = totalText;
  panel.appendChild(total);

  // Scores table
  if (data.scores) {
    const table = document.createElement('table');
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
    panel.appendChild(table);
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
    panel.appendChild(section);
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
    panel.appendChild(section);
  }

  document.body.appendChild(overlay);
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

/** Show multi-run judge variance */
export async function showMultiJudgeDetail(runs) {
  const { overlay, panel } = createOverlay();

  const baseDims = runs[0].dimensions || {};
  const displayName = `${baseDims.model || '?'} / ${baseDims.prompt || '?'} / ${baseDims.skills || '?'}`;
  const title = document.createElement('h3');
  title.textContent = '-- JUDGE VARIANCE: ' + displayName + ' --';
  panel.appendChild(title);

  // Collect all scores
  const allScores = [];
  for (const run of runs) {
    const met = getRunMetrics(run);
    if (met.judges) {
      for (const [tag, jdata] of Object.entries(met.judges)) {
        if (jdata && jdata.total != null) {
          allScores.push({ run: run.dimensions?.run || '?', judge: tag, score: jdata.total, max: jdata.max || 27, runObj: run });
        }
      }
    }
  }

  if (allScores.length > 0) {
    const scores = allScores.map(s => s.score);
    const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
    const min = Math.min(...scores);
    const max = Math.max(...scores);
    const range = max - min;

    const summary = document.createElement('div');
    summary.className = 'jd-total';
    summary.textContent = `Mean: ${mean.toFixed(1)}/27  |  Range: ${min}-${max} (±${(range / 2).toFixed(1)})  |  n=${allScores.length}`;
    panel.appendChild(summary);

    const table = document.createElement('table');
    const thead = document.createElement('thead');
    thead.innerHTML = '<tr><th>Run</th><th>Judge</th><th>Score</th></tr>';
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    allScores.sort((a, b) => String(a.run).localeCompare(String(b.run)) || a.judge.localeCompare(b.judge));

    for (const { run, judge, score, max, runObj } of allScores) {
      const tr = document.createElement('tr');
      tr.className = 'clickable-row';
      tr.innerHTML = `
        <td class="jd-criterion">Run ${esc(String(run))}</td>
        <td class="jd-notes">${esc(judge)}</td>
        <td class="jd-score" style="color:${scoreColor(score, max)}">${score}/${max}</td>
      `;
      tr.addEventListener('click', () => showJudgeDetail(runObj));
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    panel.appendChild(table);
  } else {
    panel.innerHTML += '<p style="color:var(--text-dim);padding:10px;">No judge scores available</p>';
  }

  document.body.appendChild(overlay);
}
