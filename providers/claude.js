'use strict';

/**
 * Claude Code provider:
 *   - 会话记录 ~/.claude/projects/<编码目录>/*.jsonl
 *   - assistant 消息携带 message.usage(snake_case)
 *   - input_tokens 含缓存读/写,统一拆成 input(新鲜)+ cacheRead + cacheWrite
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { dayKey, zeroTotals, makeCost, costByModel } = require('./common.js');

const PROJECTS_DIR = process.env.CLAUDE_PROJECTS_DIR || path.join(os.homedir(), '.claude', 'projects');

// USD/百万 token,约数,可自行调整
const PRICING = {
  'claude-sonnet-4': { input: 3, cacheRead: 0.3, cacheWrite: 3.75, output: 15 },
  'claude-opus-4': { input: 15, cacheRead: 1.5, cacheWrite: 18.75, output: 75 },
  'claude-haiku-4.5': { input: 1, cacheRead: 0.1, cacheWrite: 1.25, output: 5 },
};
const MODEL_NAME = process.env.CLAUDE_MODEL || 'claude-sonnet-4';
const costCNY = makeCost(PRICING, () => MODEL_NAME);

function analyze(text) {
  const totals = zeroTotals();
  const byDay = {};
  const turn = { input: 0, output: 0, reasoning: 0, cache: 0, startAt: null };
  let model = null;

  const applyUsage = (ms, usage) => {
    if (!usage) return;
    const read = usage.cache_read_input_tokens || 0;
    const write = usage.cache_creation_input_tokens || 0;
    const rawInput = usage.input_tokens || 0;
    const i = Math.max(0, rawInput - read - write); // 新鲜输入
    const c = Math.min(read, rawInput);
    const w = Math.min(write, Math.max(0, rawInput - c));
    const ot = usage.output_tokens || 0;

    totals.input += i;
    totals.cacheRead += c;
    totals.cacheWrite += w;
    totals.output += ot;
    totals.messages++;
    if (turn.startAt && ms >= turn.startAt) {
      turn.input += i;
      turn.cache += c;
      turn.output += ot;
    }
    if (ms) {
      const k = dayKey(ms);
      if (k) {
        byDay[k] = byDay[k] || zeroTotals();
        const d = byDay[k];
        d.input += i;
        d.cacheRead += c;
        d.cacheWrite += w;
        d.output += ot;
        d.messages++;
      }
    }
  };

  for (const line of text.split('\n')) {
    if (!line) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    const t = o.timestamp ? new Date(o.timestamp).getTime() : 0;
    if (o.type === 'user') {
      turn.input = turn.output = turn.reasoning = turn.cache = 0;
      turn.startAt = t;
      continue;
    }
    if (o.type !== 'assistant' || !o.message || !o.message.usage) continue;
    if (o.message.model && !model) model = o.message.model;
    if (t && (!totals.lastActivity || t > totals.lastActivity)) totals.lastActivity = t;
    applyUsage(t, o.message.usage);
  }
  return { totals, byDay, turn, model };
}

function scan() {
  const out = [];
  if (!fs.existsSync(PROJECTS_DIR)) return out;
  let projects;
  try { projects = fs.readdirSync(PROJECTS_DIR, { withFileTypes: true }); } catch { return out; }
  for (const p of projects) {
    if (!p.isDirectory()) continue;
    const dir = path.join(PROJECTS_DIR, p.name);
    let files;
    try { files = fs.readdirSync(dir); } catch { continue; }
    for (const f of files) {
      if (!f.endsWith('.jsonl')) continue;
      out.push({
        file: path.join(dir, f),
        workspace: p.name,
        sessionId: f.replace(/\.jsonl$/, ''),
      });
    }
  }
  return out;
}

module.exports = {
  id: 'claude',
  label: 'Claude',
  defaultModel: MODEL_NAME,
  pricing: PRICING,
  projectsDir: PROJECTS_DIR,
  scan,
  analyze,
  costCNY: (totals, model) => (model && costByModel(totals, model)) || costCNY(totals),
};
