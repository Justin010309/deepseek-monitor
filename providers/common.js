'use strict';

/**
 * provider 间共享的聚合工具(独立于 provider,避免循环依赖)。
 */

const USD_CNY = Number(process.env.USD_CNY || 7.2);

/**
 * 统一模型定价表(USD/百万 token,估算值,可自行调整)。
 * 按"实际计费模型"取价:Codex 会话若底层走 deepseek-v4-flash,
 * 费用即按 DeepSeek 官方价估算,便于和 DeepSeek 后台对账。
 */
const MODEL_PRICING = {
  'deepseek-chat': { input: 0.28, cacheRead: 0.028, output: 0.42 },
  'deepseek-reasoner': { input: 0.55, cacheRead: 0.14, output: 2.19 },
  'deepseek-v4-flash': { input: 0.28, cacheRead: 0.028, output: 0.42 },
  'deepseek-v4-pro': { input: 0.55, cacheRead: 0.14, output: 2.19 },
  'codex-default': { input: 1.25, cacheRead: 0.125, output: 10 },
  'codex-mini': { input: 0.25, cacheRead: 0.025, output: 2 },
  'claude-sonnet-4': { input: 3, cacheRead: 0.3, cacheWrite: 3.75, output: 15 },
  'claude-opus-4': { input: 15, cacheRead: 1.5, cacheWrite: 18.75, output: 75 },
  'claude-haiku-4.5': { input: 1, cacheRead: 0.1, cacheWrite: 1.25, output: 5 },
};

function usdCost(totals, p) {
  return (
    ((totals.input || 0) / 1e6) * (p.input || p.cacheMiss || 0) +
    ((totals.cacheRead || 0) / 1e6) * (p.cacheRead || p.cacheHit || 0) +
    ((totals.cacheWrite || 0) / 1e6) * (p.cacheWrite || 0) +
    ((totals.output || 0) / 1e6) * (p.output || 0)
  );
}

/** 按具体模型名取价(优先于 provider 默认价) */
function costByModel(totals, model) {
  const p = MODEL_PRICING[model];
  return p ? usdCost(totals, p) * USD_CNY : null;
}

/** 毫秒时间戳 -> 本地日期 'YYYY-MM-DD' */
function dayKey(ms) {
  if (!ms) return null;
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function todayKey(now = Date.now()) {
  return dayKey(now);
}

const zeroTotals = () => ({
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  reasoning: 0,
  messages: 0,
  lastActivity: null,
});

function addTotals(a, b) {
  for (const k of ['input', 'output', 'cacheRead', 'cacheWrite', 'reasoning', 'messages']) {
    a[k] += b[k] || 0;
  }
  if (b.lastActivity && (!a.lastActivity || b.lastActivity > a.lastActivity)) {
    a.lastActivity = b.lastActivity;
  }
  return a;
}

/** 用统一的定价字段(USD/百万 token)生成费用估算函数 */
function makeCost(pricing, getModel) {
  return function costCNY(totals) {
    if (!totals) return 0;
    const p = pricing[getModel()] || Object.values(pricing)[0] || {};
    return usdCost(totals, p) * USD_CNY;
  };
}

/**
 * 按天聚合多个 provider 的 byDay 结果。
 * records: [{provider, byDay}]
 * 返回 { 'YYYY-MM-DD': { totals, byProvider: {id: {totals, costCNY}}, costCNY } }
 */
function aggregateByDay(records) {
  const keys = new Set();
  for (const rec of records) {
    for (const k of Object.keys(rec.byDay || {})) keys.add(k);
  }
  const out = {};
  for (const k of keys) {
    const totals = zeroTotals();
    const byProvider = {};
    const byProviderCost = {};
    let costCNY = 0;
    for (const rec of records) {
      const t = (rec.byDay || {})[k];
      if (!t) continue;
      addTotals(totals, t);
      byProvider[rec.provider.id] = byProvider[rec.provider.id] || zeroTotals();
      addTotals(byProvider[rec.provider.id], t);
      const c = rec.provider.costCNY(t, rec.model);
      byProviderCost[rec.provider.id] = (byProviderCost[rec.provider.id] || 0) + c;
      costCNY += c;
    }
    for (const id of Object.keys(byProvider)) {
      byProvider[id].costCNY = byProviderCost[id] || 0;
    }
    out[k] = { totals, byProvider, costCNY };
  }
  return out;
}

module.exports = {
  USD_CNY,
  MODEL_PRICING,
  costByModel,
  dayKey,
  todayKey,
  zeroTotals,
  addTotals,
  makeCost,
  aggregateByDay,
};
