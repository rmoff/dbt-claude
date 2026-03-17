// ── Shared event stream rendering ──
import { state } from '../state.js';
import { esc, fmtTimestamp } from '../utils/format.js';
import { highlightCode, highlightCodeBlocks } from '../utils/highlight.js';

/**
 * Render a list of feed items into a container element.
 * @param {HTMLElement} container - The element to render events into
 * @param {Array} feedItems - Array of feed items from extractMetrics
 * @param {string} runId - Run identifier for event keys
 * @param {Object} [options] - { showTimestamps: true }
 */
export function renderEvents(container, feedItems, runId, options = {}) {
  container.innerHTML = '';

  const filtered = feedItems.filter(item => {
    if ((item.type === 'tool' || item.type === 'agent') && !state.show.tools) return false;
    if (item.type === 'result' && !state.show.result) return false;
    if (item.type === 'text' && !state.show.text) return false;
    if (item.type === 'user' && !state.show.user) return false;
    if (item.type === 'thinking' && !state.show.thinking) return false;
    return true;
  });

  filtered.forEach((item, idx) => {
    const evKey = runId + '-' + item.turn + '-' + idx;

    if (item.type === 'system') {
      container.appendChild(renderSystemEvent(item, evKey));
      return;
    }

    const ev = document.createElement('div');
    const isDim = item.type !== 'text' && item.type !== 'thinking' && item.type !== 'user';
    ev.className = 'event ev-type-' + item.type + (state.expanded.has(evKey) ? ' expanded' : '') + (isDim ? ' ev-dim' : '');
    ev.dataset.turn = item.turn;

    const tsStr = item.estMs != null ? fmtTimestamp(item.estMs) : 'T' + item.turn;
    const ts = `<span class="ev-ts">${tsStr}</span>`;
    const pipe = `<span class="ev-pipe">|</span>`;

    if (item.type === 'text') {
      const raw = item.fullText || item.brief;
      ev.style.wordBreak = 'break-word';
      ev.innerHTML = `${ts}${pipe}`;
      const txtSpan = document.createElement('span');
      txtSpan.className = 'ev-txt md-rendered';
      if (typeof marked !== 'undefined') {
        txtSpan.innerHTML = marked.parse(raw);
        highlightCodeBlocks(txtSpan);
      } else {
        txtSpan.textContent = raw;
      }
      ev.appendChild(txtSpan);
    } else if (item.type === 'result') {
      const cls = item.isError ? 'ev-result-err' : 'ev-result';
      const prefix = item.isError ? 'x ' : '<- ';
      ev.innerHTML = `${ts}${pipe}<span class="${cls}">${prefix}${esc(item.brief)}</span>`;
    } else if (item.type === 'tool') {
      ev.innerHTML = `${ts}${pipe}<span class="ev-tool">${esc(item.name)}</span> <span class="ev-arg">${esc(item.brief)}</span>`;
    } else if (item.type === 'agent') {
      ev.innerHTML = `${ts}${pipe}<span class="ev-agent">Agent</span> <span class="ev-arg">${esc(item.brief)}</span>`;
    } else if (item.type === 'thinking') {
      ev.innerHTML = `${ts}${pipe}<span class="ev-think">${esc(item.brief)}</span>`;
    } else if (item.type === 'user') {
      ev.style.wordBreak = 'break-word';
      ev.innerHTML = `${ts}${pipe}`;
      const userSpan = document.createElement('span');
      userSpan.className = 'ev-user md-rendered';
      const raw = item.fullText || item.brief;
      if (typeof marked !== 'undefined') {
        userSpan.innerHTML = '> ' + marked.parse(raw);
      } else {
        userSpan.textContent = '> ' + raw;
      }
      ev.appendChild(userSpan);
    }

    // Token gutter
    if ((item.type === 'tool' || item.type === 'agent') && item.outTok) {
      const tok = document.createElement('span');
      tok.className = 'ev-tokens';
      tok.textContent = item.outTok + 'tok';
      ev.insertBefore(tok, ev.firstChild);
    }

    // Edit diff
    if (item.editOld != null) {
      const diff = createEditDiff(item);
      ev.appendChild(diff);
      ev.addEventListener('click', () => {
        ev.classList.toggle('expanded');
        syncCollapseWithExpand(ev, evKey);
        if (ev.classList.contains('expanded')) state.expanded.add(evKey);
        else state.expanded.delete(evKey);
      });
    } else if (item.detail) {
      const detail = document.createElement('div');
      detail.className = 'event-detail';
      const highlighted = highlightCode(item.detail, item.filePath);
      if (highlighted) {
        detail.innerHTML = highlighted;
      } else {
        detail.textContent = item.detail;
      }
      wrapCollapsible(ev, detail, evKey);
      ev.addEventListener('click', () => {
        ev.classList.toggle('expanded');
        syncCollapseWithExpand(ev, evKey);
        if (ev.classList.contains('expanded')) state.expanded.add(evKey);
        else state.expanded.delete(evKey);
      });
    }

    container.appendChild(ev);
  });
}

function renderSystemEvent(item, evKey) {
  const ev = document.createElement('div');
  ev.className = 'event-sys';
  const tsStr = item.estMs != null ? fmtTimestamp(item.estMs) : 'T' + item.turn;
  ev.innerHTML = `<span class="ev-ts">${tsStr}</span><span class="ev-pipe">|</span><span class="ev-sys">! ${esc(item.brief)}</span>`;

  if (item.detail) {
    const detail = document.createElement('div');
    detail.className = 'event-detail';
    if (item.brief && item.brief.startsWith('resumed:') && typeof marked !== 'undefined') {
      detail.classList.add('md-rendered');
      detail.innerHTML = marked.parse(item.detail);
      highlightCodeBlocks(detail);
    } else {
      detail.textContent = item.detail;
    }
    wrapCollapsible(ev, detail, evKey);
    ev.style.cursor = 'pointer';
    ev.addEventListener('click', () => {
      ev.classList.toggle('expanded');
      syncCollapseWithExpand(ev, evKey);
    });
  }

  return ev;
}

function createEditDiff(item) {
  const diff = document.createElement('div');
  diff.className = 'edit-diff';

  const oldSide = document.createElement('div');
  oldSide.className = 'edit-diff-side edit-diff-old';
  oldSide.innerHTML = '<span class="edit-diff-label">old</span>';
  const oldCode = document.createElement('span');
  const oldHl = highlightCode(item.editOld, item.filePath);
  if (oldHl) oldCode.innerHTML = oldHl;
  else oldCode.textContent = item.editOld;
  oldSide.appendChild(oldCode);

  const newSide = document.createElement('div');
  newSide.className = 'edit-diff-side edit-diff-new';
  newSide.innerHTML = '<span class="edit-diff-label">new</span>';
  const newCode = document.createElement('span');
  const newHl = highlightCode(item.editNew, item.filePath);
  if (newHl) newCode.innerHTML = newHl;
  else newCode.textContent = item.editNew;
  newSide.appendChild(newCode);

  diff.appendChild(oldSide);
  diff.appendChild(newSide);
  return diff;
}

function syncCollapseWithExpand(ev, evKey) {
  const dc = ev.querySelector('.detail-collapse');
  if (!dc) return;
  const tog = ev.querySelector('.detail-collapse-toggle');
  if (ev.classList.contains('expanded')) {
    dc.classList.add('open');
    if (tog) tog.textContent = '[-] collapse';
    if (evKey) state.collapseOpen.add(evKey);
  } else {
    dc.classList.remove('open');
    if (tog) {
      const text = dc.textContent || dc.innerText || '';
      const lineCount = text.split('\n').length;
      tog.textContent = '[+] show all ' + lineCount + ' lines';
    }
    if (evKey) state.collapseOpen.delete(evKey);
  }
}

function wrapCollapsible(parent, detail, evKey) {
  const text = detail.textContent || detail.innerText || '';
  const lineCount = text.split('\n').length;
  if (lineCount <= 15) {
    parent.appendChild(detail);
    return;
  }

  const wrapper = document.createElement('div');
  wrapper.className = 'detail-collapse';
  wrapper.appendChild(detail);
  detail.style.display = 'block';

  if (evKey && state.collapseOpen.has(evKey)) {
    wrapper.classList.add('open');
  }

  const toggle = document.createElement('button');
  toggle.className = 'detail-collapse-toggle';
  toggle.textContent = wrapper.classList.contains('open')
    ? '[-] collapse'
    : '[+] show all ' + lineCount + ' lines';

  const container = document.createElement('div');
  container.className = 'event-detail-wrap';
  container.appendChild(wrapper);
  container.appendChild(toggle);
  parent.appendChild(container);

  toggle.addEventListener('click', (e) => {
    e.stopPropagation();
    wrapper.classList.toggle('open');
    if (wrapper.classList.contains('open')) {
      toggle.textContent = '[-] collapse';
      if (evKey) state.collapseOpen.add(evKey);
    } else {
      toggle.textContent = '[+] show all ' + lineCount + ' lines';
      if (evKey) state.collapseOpen.delete(evKey);
    }
  });
}

/**
 * Build turn outline for sidebar TOC.
 * Returns array of { turn, label, type }
 */
export function buildTurnOutline(feedItems) {
  const turns = [];
  let lastTurn = -1;

  for (const item of feedItems) {
    if (item.turn !== lastTurn) {
      lastTurn = item.turn;
      let label = '';
      if (item.type === 'user') {
        label = item.brief.slice(0, 40);
      } else if (item.type === 'text') {
        label = item.brief.slice(0, 40);
      } else if (item.type === 'tool' || item.type === 'agent') {
        label = (item.name || 'Agent') + ': ' + (item.brief || '').slice(0, 30);
      } else if (item.type === 'thinking') {
        label = 'thinking...';
      } else if (item.type === 'system') {
        label = item.brief.slice(0, 40);
      } else {
        label = item.type;
      }
      turns.push({ turn: item.turn, label, type: item.type });
    }
  }

  return turns;
}
