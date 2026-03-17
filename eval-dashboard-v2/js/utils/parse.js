// ── JSONL parsing and metric extraction ──
import { fmtTokens } from './format.js';

export function parseJsonl(text) {
  const lines = text.split(/\r?\n/);
  const events = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    try { events.push(JSON.parse(line)); } catch (_) {}
  }
  return events;
}

export function summarizeTool(name, input) {
  if (!input) return '';
  if (name === 'Bash') return input.description || input.command?.split('\n')[0].slice(0, 80) || '';
  if (name === 'Read' && input.file_path) return input.file_path.split('/').slice(-2).join('/');
  if ((name === 'Edit' || name === 'Write') && input.file_path) return input.file_path.split('/').slice(-2).join('/');
  if (name === 'Grep' && input.pattern) return `/${input.pattern}/`;
  if (name === 'Glob' && input.pattern) return input.pattern;
  if (name === 'WebFetch' && input.url) return input.url.slice(0, 60);
  if (name === 'TodoWrite') return 'update tasks';
  if (name === 'Agent') return input.description || 'subagent';
  const keys = Object.keys(input);
  if (keys.length) {
    const v = input[keys[0]];
    return (typeof v === 'string' ? v : JSON.stringify(v)).slice(0, 60);
  }
  return '';
}

export function extractMetrics(events) {
  let model = null;
  let turns = 0;
  let outputTokens = 0;
  let complete = false;
  let resultData = null;
  let lastActivity = null;
  const feedItems = [];

  for (const evt of events) {
    if (evt.type === 'system' && evt.subtype === 'init') {
      model = evt.model || null;
      continue;
    }
    if (evt.type === 'system' && evt.subtype === 'compact_boundary') {
      const preTokens = evt.compact_metadata ? evt.compact_metadata.pre_tokens : null;
      const brief = preTokens ? `context compacted (${fmtTokens(preTokens)} tokens)` : 'context compacted';
      feedItems.push({ type: 'system', turn: turns, brief, detail: JSON.stringify(evt, null, 2) });
      continue;
    }
    if (evt.type === 'system' && evt.subtype === 'status' && evt.status === 'compacting') {
      feedItems.push({ type: 'system', turn: turns, brief: 'compacting context...' });
      continue;
    }
    if (evt.type === 'system' && evt.subtype === 'task_started') {
      feedItems.push({ type: 'system', turn: turns, brief: `background task: ${evt.description || evt.task_type || 'started'}` });
      continue;
    }
    if (evt.type === 'result') {
      complete = true;
      resultData = evt;
      continue;
    }
    if (evt.type === 'user' && evt.message) {
      const content = evt.message.content;
      if (typeof content === 'string' && content.trim()) {
        feedItems.push({
          type: 'user',
          turn: turns,
          brief: content.split('\n')[0].slice(0, 120),
          fullText: content,
          timestamp: evt.timestamp,
        });
        continue;
      }
      if (!Array.isArray(content)) continue;
      for (const block of content) {
        if (block.type === 'tool_result') {
          let resultText = '';
          const c = block.content;
          if (typeof c === 'string') {
            resultText = c;
          } else if (Array.isArray(c)) {
            resultText = c.filter(x => x.type === 'text').map(x => x.text).join('\n');
          }
          if (!resultText) resultText = block.is_error ? '(error)' : '(empty)';
          const firstLine = resultText.split('\n')[0].slice(0, 120);
          const needsDetail = resultText.length > 120 || resultText.includes('\n');
          feedItems.push({
            type: 'result',
            turn: turns,
            brief: firstLine,
            detail: needsDetail ? resultText : null,
            isError: !!block.is_error,
          });
        } else if (block.type === 'text' && block.text) {
          const firstLine = block.text.split('\n')[0].slice(0, 120);
          feedItems.push({
            type: 'system',
            turn: turns,
            brief: 'resumed: ' + firstLine,
            detail: block.text,
          });
        }
      }
      continue;
    }
    if (evt.type === 'assistant' && evt.message) {
      turns++;
      const usage = evt.message.usage;
      const msgOut = usage ? (usage.output_tokens || 0) : 0;
      if (usage) outputTokens += msgOut;

      const content = evt.message.content;
      if (!Array.isArray(content)) continue;

      for (const block of content) {
        if (block.type === 'tool_use') {
          const isAgent = block.name === 'Agent';
          const brief = summarizeTool(block.name, block.input);
          lastActivity = `${block.name}: ${brief}`;

          let detail, filePath, editOld, editNew;
          if (block.name === 'Edit' && block.input) {
            editOld = block.input.old_string || '';
            editNew = block.input.new_string || '';
            detail = null;
            filePath = block.input.file_path || null;
          } else if (block.name === 'Write' && block.input) {
            detail = block.input.content || JSON.stringify(block.input, null, 2);
            filePath = block.input.file_path || null;
          } else if (block.name === 'Bash' && block.input) {
            detail = block.input.command || JSON.stringify(block.input, null, 2);
            filePath = null;
          } else {
            detail = JSON.stringify(block.input, null, 2);
            filePath = (block.input && block.input.file_path) || null;
          }

          feedItems.push({
            type: isAgent ? 'agent' : 'tool',
            turn: turns,
            name: block.name,
            brief,
            detail,
            filePath,
            editOld,
            editNew,
            outTok: msgOut,
          });
        } else if (block.type === 'text' && block.text) {
          const first = block.text.split('\n')[0].slice(0, 120);
          lastActivity = first;
          feedItems.push({ type: 'text', turn: turns, brief: first, fullText: block.text, outTok: msgOut });
        } else if (block.type === 'thinking' && block.thinking) {
          const first = block.thinking.split('\n')[0].slice(0, 100);
          feedItems.push({ type: 'thinking', turn: turns, brief: first, detail: block.thinking, outTok: msgOut });
        }
      }
    }
  }

  const totalMs = complete && resultData ? resultData.duration_ms : null;
  if (totalMs && turns > 0) {
    for (const item of feedItems) {
      item.estMs = Math.round((item.turn / turns) * totalMs);
    }
  }

  return { model, turns, outputTokens, complete, resultData, lastActivity, feedItems };
}
