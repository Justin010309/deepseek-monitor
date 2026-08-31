'use strict';

/**
 * OpenAI Codex CLI provider:
 *   - 会话日志 ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl
 *   - event_msg / token_count 携带累计 total_token_usage 与增量 last_token_usage
 *   - input_tokens 已含缓存命中,统一拆成 input(未命中)+ cacheRead
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { dayKey, zeroTotals, makeCost, costByModel } = require('./common.js');

const SESSIONS_DIR = process.env.CODEX_SESSIONS_DIR || path.join(os.homedir(), '.codex', 'sessions');

// USD/百万 token,约数,可自行调整
const PRICING = {
  'codex-default': { input: 1.25, cacheRead: 0.125, output: 10 },
  'codex-mini': { input: 0.25, cacheRead: 0.025, output: 2 },
};
const MODEL_NAME = process.env.CODEX_MODEL || 'codex-default';
const costCNY = makeCost(PRICING, () => MODEL_NAME);

function analyze(text) {
  const totals = zeroTotals();
  const byDay = {};
  const turn = { input: 0, output: 0, reasoning: 0, cache: 0, startAt: null };
  let prev = null; // 上一事件的累计 usage,用于求增量
  let model = null;

  const applyDelta = (ms, u) => {
    if (!u) return;
    const i = Math.max(0, (u.input_tokens || 0) - (u.cached_input_tokens || 0)); // 未命中输入
    const c = Math.min(u.cached_input_tokens || 0, u.input_tokens || 0);
    const ot = u.output_tokens || 0;
    const r = u.reasoning_output_tokens || 0;
    totals.input += i;
    totals.cacheRead += c;
    totals.output += ot;
    totals.reasoning += r;
    totals.messages++;
    if (turn.startAt && ms >= turn.startAt) {
      turn.input += i;
      turn.cache += c;
      turn.output += ot;
      turn.reasoning += r;
    }
    if (ms) {
      const k = dayKey(ms);
      if (k) {
        byDay[k] = byDay[k] || zeroTotals();
        const d = byDay[k];
        d.input += i;
        d.cacheRead += c;
        d.output += ot;
        d.reasoning += r;
        d.messages++;
      }
    }
  };

  for (const line of text.split('\n')) {
    if (!line) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    const payload = o.payload || {};
    if (o.type === 'turn_context' && payload.model && !model) model = payload.model;
    if (o.type === 'session_meta' && payload.model && !model) model = payload.model;
    if (o.type === 'response_item' && payload.type === 'message' && payload.role === 'user') {
      turn.input = turn.output = turn.reasoning = turn.cache = 0;
      turn.startAt = o.timestamp ? new Date(o.timestamp).getTime() : 0;
    }
    if (o.type !== 'event_msg' || !payload || payload.type !== 'token_count') continue;
    const info = payload.info || {};
    const total = info.total_token_usage;
    const last = info.last_token_usage;
    const t = o.timestamp ? new Date(o.timestamp).getTime() : 0;
    if (t && (!totals.lastActivity || t > totals.lastActivity)) totals.lastActivity = t;

    if (total) {
      const cur = {
        input: total.input_tokens || 0,
        cached: total.cached_input_tokens || 0,
        output: total.output_tokens || 0,
        reasoning: total.reasoning_output_tokens || 0,
      };
      let delta;
      if (prev) {
        delta = {
          input_tokens: Math.max(0, cur.input - prev.input),
          cached_input_tokens: Math.max(0, cur.cached - prev.cached),
          output_tokens: Math.max(0, cur.output - prev.output),
          reasoning_output_tokens: Math.max(0, cur.reasoning - prev.reasoning),
        };
      } else {
        delta = {
          input_tokens: cur.input,
          cached_input_tokens: cur.cached,
          output_tokens: cur.output,
          reasoning_output_tokens: cur.reasoning,
        };
      }
      prev = cur;
      applyDelta(t, delta);
    } else if (last) {
      // 无累计值时直接使用增量字段
      applyDelta(t, last);
    }
  }
  return { totals, byDay, turn, model };
}

function scan() {
  const out = [];
  if (!fs.existsSync(SESSIONS_DIR)) return out;
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.startsWith('rollout-') && e.name.endsWith('.jsonl')) {
        out.push({
          file: p,
          workspace: path.basename(path.dirname(p)),
          sessionId: e.name.replace(/^rollout-/, '').replace(/\.jsonl$/, ''),
        });
      }
    }
  };
  walk(SESSIONS_DIR);
  return out;
}

module.exports = {
  id: 'codex',
  label: 'Codex',
  defaultModel: MODEL_NAME,
  pricing: PRICING,
  sessionsDir: SESSIONS_DIR,
  scan,
  analyze,
  costCNY: (totals, model) => (model && costByModel(totals, model)) || costCNY(totals),
};
