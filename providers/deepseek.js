'use strict';

/**
 * DeepSeek(DSH) provider:
 *   - 会话日志 ~/.dsh/sessions 下各工作区目录的 session.jsonl.zstd
 *   - assistant/message 记录携带 data.usage(camelCase)
 *   - 余额:官方 GET /user/balance
 */
const fs = require('fs');
const https = require('https');
const os = require('os');
const path = require('path');
const { dayKey, zeroTotals, makeCost, costByModel } = require('./common.js');

const SESSIONS_DIR = process.env.DSH_SESSIONS_DIR || path.join(os.homedir(), '.dsh', 'sessions');
const CRED_FILE = process.env.DSH_CRED_FILE || path.join(os.homedir(), '.dsh', '.credentials.yaml');
const BALANCE_API = 'https://api.deepseek.com/user/balance';

// USD/百万 token(可自行调整)
const PRICING = {
  'deepseek-chat': { input: 0.28, cacheRead: 0.028, output: 0.42 },
  'deepseek-reasoner': { input: 0.55, cacheRead: 0.14, output: 2.19 },
};
const MODEL_NAME = process.env.MONITOR_MODEL || 'deepseek-chat';
const costCNY = makeCost(PRICING, () => MODEL_NAME);

function analyze(text) {
  const totals = zeroTotals();
  const byDay = {};
  const turn = { input: 0, output: 0, reasoning: 0, cache: 0, startAt: null };
  let inTurn = false;

  for (const line of text.split('\n')) {
    if (!line) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }

    if (o.type === 'turn/start') {
      inTurn = true;
      turn.input = turn.output = turn.reasoning = turn.cache = 0;
      turn.startAt = o.time || o.createdAt || null;
      continue;
    }
    if (o.type !== 'assistant/message') continue;
    const u = o.data && o.data.usage;
    if (!u) continue;

    const i = u.inputTokens || 0;
    const ot = u.outputTokens || 0;
    const c = u.cacheReadTokens || 0;
    const r = u.reasoningTokens || 0;
    totals.input += i;
    totals.output += ot;
    totals.cacheRead += c;
    totals.reasoning += r;
    totals.messages++;
    if (inTurn) {
      turn.input += i;
      turn.output += ot;
      turn.reasoning += r;
      turn.cache += c;
    }
    const t = o.time || 0;
    if (t && (!totals.lastActivity || t > totals.lastActivity)) totals.lastActivity = t;
    if (t) {
      const k = dayKey(t);
      if (k) {
        byDay[k] = byDay[k] || zeroTotals();
        const d = byDay[k];
        d.input += i;
        d.output += ot;
        d.cacheRead += c;
        d.reasoning += r;
        d.messages++;
      }
    }
  }
  return { totals, byDay, turn };
}

function scan() {
  const out = [];
  if (!fs.existsSync(SESSIONS_DIR)) return out;
  let workspaces;
  try { workspaces = fs.readdirSync(SESSIONS_DIR, { withFileTypes: true }); } catch { return out; }
  for (const ws of workspaces) {
    if (!ws.isDirectory()) continue;
    const wsDir = path.join(SESSIONS_DIR, ws.name);
    let sessions;
    try { sessions = fs.readdirSync(wsDir, { withFileTypes: true }); } catch { continue; }
    for (const s of sessions) {
      if (!s.isDirectory()) continue;
      const file = path.join(wsDir, s.name, 'session.jsonl.zstd');
      if (fs.existsSync(file)) out.push({ file, workspace: ws.name, sessionId: s.name });
    }
  }
  return out;
}

function readApiKey() {
  if (process.env.DEEPSEEK_API_KEY) return process.env.DEEPSEEK_API_KEY;
  try {
    const t = fs.readFileSync(CRED_FILE, 'utf8');
    const m = t.match(/DEEPSEEK_API_KEY\s*:\s*['"]?([^'"\s]+)/);
    if (m && m[1]) return m[1];
  } catch { /* ignore */ }
  return null;
}

/** 拉取余额,cb(err, balance);balance 结构保持与旧版一致 */
function fetchBalance(cb) {
  const key = readApiKey();
  if (!key) {
    return cb(null, {
      fetchedAt: Date.now(),
      is_available: null,
      infos: [],
      error: '未找到 API Key(检查 ~/.dsh/.credentials.yaml)',
    });
  }
  const done = (balance, err) => {
    balance = balance || { fetchedAt: Date.now(), is_available: null, infos: [], error: err && err.message };
    cb(err, balance);
  };
  const req = https.get(BALANCE_API, {
    headers: { Authorization: `Bearer ${key}`, 'User-Agent': 'dsh-token-monitor/1.0' },
    timeout: 10000,
  }, (res) => {
    let body = '';
    res.on('data', (c) => { body += c; });
    res.on('end', () => {
      try {
        const j = JSON.parse(body);
        if (res.statusCode === 200) {
          done({
            fetchedAt: Date.now(),
            is_available: !!j.is_available,
            infos: Array.isArray(j.balance_infos) ? j.balance_infos : [],
            error: null,
          });
        } else {
          done(null, new Error(`HTTP ${res.statusCode}: ${(j.error && j.error.message) || body.slice(0, 120)}`));
        }
      } catch {
        done(null, new Error('响应解析失败'));
      }
    });
  });
  req.on('error', (e) => done(null, e));
  req.on('timeout', () => req.destroy());
}

module.exports = {
  id: 'deepseek',
  label: 'DeepSeek',
  defaultModel: MODEL_NAME,
  pricing: PRICING,
  sessionsDir: SESSIONS_DIR,
  scan,
  analyze,
  costCNY: (totals, model) => (model && costByModel(totals, model)) || costCNY(totals),
  fetchBalance,
};
