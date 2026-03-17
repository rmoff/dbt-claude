// ── Data loading and caching ──
import { state } from './state.js';
import { parseJsonl, extractMetrics } from './utils/parse.js';

/** Load manifest.json and populate state */
export async function loadManifest() {
  try {
    const r = await fetch('../runs/manifest.json', { cache: 'no-store' });
    if (!r.ok) return;
    const data = await r.json();
    if (!data || data.version !== 2) return;

    state.manifest = data;
    state.dimensions = data.dimensions || {};

    state.runs = data.runs.map(entry => ({
      id: entry.id,
      path: entry.path ? '../' + entry.path : null,
      summaryPath: entry.summary_path ? '../' + entry.summary_path : null,
      dimensions: entry.dimensions || {},
      validation: entry.validation || null,
      judges: entry.judges ? remapJudgePaths(entry.judges) : null,
      contaminated: entry.contaminated || false,
    }));

    state.runs.sort((a, b) => a.id.localeCompare(b.id));
  } catch (e) {
    console.error('Failed to load manifest:', e);
  }
}

/** Remap judge paths to be relative to the v2 directory */
function remapJudgePaths(judges) {
  const result = {};
  for (const [key, val] of Object.entries(judges)) {
    result[key] = { ...val, path: val.path ? '../' + val.path : null };
  }
  return result;
}

/** Load summary.json for a run (cached) */
export async function loadSummary(run) {
  if (state.summaryCache.has(run.id)) return state.summaryCache.get(run.id);
  if (!run.summaryPath) return null;

  try {
    const r = await fetch(run.summaryPath, { cache: 'no-store' });
    if (!r.ok) return null;
    const data = await r.json();
    state.summaryCache.set(run.id, data);
    return data;
  } catch (_) { return null; }
}

/** Load and parse JSONL for a run (cached) */
export async function loadJsonl(run) {
  if (state.jsonlCache.has(run.id)) return state.jsonlCache.get(run.id);
  if (!run.path) return null;

  try {
    const r = await fetch(run.path, { cache: 'no-store' });
    if (!r.ok) return null;
    const text = await r.text();
    const events = parseJsonl(text);
    let metrics = extractMetrics(events);

    // Supplement with summary data
    if (!metrics.resultData && run.summaryPath) {
      const summary = await loadSummary(run);
      if (summary && !summary.error) {
        metrics.resultData = summary;
        metrics.complete = true;
      }
    }

    const result = { events, metrics };
    state.jsonlCache.set(run.id, result);
    return result;
  } catch (_) { return null; }
}

/** Load full judge JSON data (cached) */
export async function loadJudgeData(path) {
  if (!path) return null;
  if (state.judgeCache.has(path)) return state.judgeCache.get(path);

  try {
    const r = await fetch(path, { cache: 'no-store' });
    if (!r.ok) return null;
    const data = await r.json();
    state.judgeCache.set(path, data);
    return data;
  } catch (_) { return null; }
}

/** Load validation.log for a run */
export async function loadValidationLog(run) {
  if (!run.path) return null;
  const basePath = run.path.replace(/\/[^/]+$/, '');
  const logUrl = basePath + '/validation.log';

  try {
    const r = await fetch(logUrl);
    if (!r.ok) return null;
    let text = await r.text();
    // Strip ANSI escape codes
    text = text.replace(/\x1b\[[0-9;]*m/g, '');
    return text;
  } catch (_) { return null; }
}

// ── Data aggregation (ported from v1) ──

/** Extract metrics for a run from manifest data */
export function getRunMetrics(run) {
  const v = run.validation || {};
  const judges = run.judges || null;
  const summary = state.summaryCache.get(run.id) || null;

  let judgeTotal = null, judgeMax = null;
  if (judges) {
    const entries = Object.values(judges);
    const totals = entries.map(e => e.total).filter(t => t != null);
    if (totals.length === 1) {
      judgeTotal = totals[0];
      judgeMax = entries[0].max || 27;
    } else if (totals.length > 1) {
      judgeTotal = totals.reduce((a, b) => a + b, 0) / totals.length;
      judgeMax = entries[0].max || 27;
    }
  }

  // Get foundation/advanced tier totals from first judge
  let foundationTotal = null, advancedTotal = null;
  if (judges) {
    const first = Object.values(judges)[0];
    if (first && first.foundation_total != null) {
      foundationTotal = first.foundation_total;
      advancedTotal = first.advanced_total;
    }
  }

  return {
    turns: summary?.num_turns || 0,
    cost: summary?.cost_usd ?? null,
    duration: summary?.duration_ms ?? null,
    outputTokens: summary?.output_tokens || 0,
    valPass: v.pass || 0,
    valFail: v.fail || 0,
    valWarn: v.warn || 0,
    judgeTotal,
    judgeMax,
    foundationTotal,
    advancedTotal,
    judges,
  };
}

/** Group runs by base dimensions (excluding run number) */
export function groupRunsByBase(runs) {
  const groups = {};
  for (const run of runs) {
    const dims = run.dimensions || {};
    const key = JSON.stringify({
      prompt: dims.prompt || '',
      skills: dims.skills || '',
      model: dims.model || '',
    });
    if (!groups[key]) {
      groups[key] = {
        baseDims: { prompt: dims.prompt, skills: dims.skills, model: dims.model },
        runs: [],
      };
    }
    groups[key].runs.push(run);
  }
  return Object.values(groups);
}

/** Aggregate metrics across multiple runs */
export function aggregateMetrics(runs) {
  if (runs.length === 1) {
    const met = getRunMetrics(runs[0]);
    return { ...met, isSingle: true, runs, runCount: 1 };
  }

  const allMetrics = runs.map(r => getRunMetrics(r));
  const result = { isSingle: false, runs, runCount: runs.length };

  const numericKeys = ['turns', 'cost', 'duration', 'outputTokens', 'valPass', 'valFail', 'valWarn'];
  for (const key of numericKeys) {
    const values = allMetrics.map(m => m[key]).filter(v => v != null && typeof v === 'number');
    if (values.length === 0) {
      result[key] = null;
    } else {
      const mean = values.reduce((a, b) => a + b, 0) / values.length;
      result[key] = mean;
      result[key + '_min'] = Math.min(...values);
      result[key + '_max'] = Math.max(...values);
      result[key + '_range'] = Math.max(...values) - Math.min(...values);
    }
  }

  // Judge scores: aggregate across runs and judges
  const allJudgeScores = [];
  let foundationScores = [], advancedScores = [];
  for (const met of allMetrics) {
    if (met.judges) {
      for (const [_, jdata] of Object.entries(met.judges)) {
        if (jdata && jdata.total != null) allJudgeScores.push(jdata.total);
        if (jdata && jdata.foundation_total != null) foundationScores.push(jdata.foundation_total);
        if (jdata && jdata.advanced_total != null) advancedScores.push(jdata.advanced_total);
      }
    }
  }

  if (allJudgeScores.length > 0) {
    result.judgeTotal = allJudgeScores.reduce((a, b) => a + b, 0) / allJudgeScores.length;
    result.judgeTotal_min = Math.min(...allJudgeScores);
    result.judgeTotal_max = Math.max(...allJudgeScores);
    result.judgeTotal_range = Math.max(...allJudgeScores) - Math.min(...allJudgeScores);
    result.judgeMax = 27;
  } else {
    result.judgeTotal = null;
    result.judgeMax = null;
  }

  if (foundationScores.length > 0) {
    result.foundationTotal = foundationScores.reduce((a, b) => a + b, 0) / foundationScores.length;
  }
  if (advancedScores.length > 0) {
    result.advancedTotal = advancedScores.reduce((a, b) => a + b, 0) / advancedScores.length;
  }

  return result;
}

/** Pre-load all summary.json files in parallel */
export async function loadAllSummaries() {
  const promises = state.runs
    .filter(r => r.summaryPath)
    .map(r => loadSummary(r));
  await Promise.allSettled(promises);
}
