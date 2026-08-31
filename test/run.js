'use strict';

/**
 * 轻量测试运行器(零依赖,node test/run.js)
 * 覆盖三个 provider 的日志解析与多 provider 今日聚合。
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const deepseek = require('../providers/deepseek.js');
const codex = require('../providers/codex.js');
const claude = require('../providers/claude.js');
const { aggregateByDay } = require('../providers/index.js');

const FIXTURES = path.join(__dirname, 'fixtures');
const readFixture = (name) => fs.readFileSync(path.join(FIXTURES, name), 'utf8');

let passed = 0;
const failures = [];
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok -', name);
  } catch (e) {
    failures.push({ name, e });
    console.error('  FAIL -', name);
  }
}

// ---------------- DeepSeek(DSH) ----------------
test('deepseek: 解析 usage 并聚合 totals / byDay / turn', () => {
  const r = deepseek.analyze(readFixture('deepseek-session.jsonl'));
  assert.equal(r.totals.input, 3500);
  assert.equal(r.totals.output, 1750);
  assert.equal(r.totals.cacheRead, 300);
  assert.equal(r.totals.reasoning, 350);
  assert.equal(r.totals.messages, 3);
  assert.equal(r.totals.lastActivity, 1788141600000);

  assert.equal(r.byDay['2026-08-31'].input, 1500);
  assert.equal(r.byDay['2026-08-31'].output, 750);
  assert.equal(r.byDay['2026-08-31'].cacheRead, 300);
  assert.equal(r.byDay['2026-08-31'].reasoning, 350);
  assert.equal(r.byDay['2026-08-31'].messages, 2);
  assert.equal(r.byDay['2026-08-30'].input, 2000);
  assert.equal(r.byDay['2026-08-30'].output, 1000);

  assert.equal(r.turn.input, 500);
  assert.equal(r.turn.output, 250);
  assert.equal(r.turn.reasoning, 50);
  assert.equal(r.turn.cache, 100);
  assert.equal(r.turn.startAt, 1788141600000);
});

test('deepseek: costCNY 按定价计算', () => {
  const r = deepseek.analyze(readFixture('deepseek-session.jsonl'));
  const cost = deepseek.costCNY(r.totals);
  const expectUsd = (3500 * 0.28 + 300 * 0.028 + 1750 * 0.42) / 1e6;
  assert.ok(Math.abs(cost - expectUsd * 7.2) < 1e-9);
});

// ---------------- Codex ----------------
test('codex: 按 total_token_usage 差值解析并归属到天', () => {
  const r = codex.analyze(readFixture('codex-session.jsonl'));
  assert.equal(r.totals.input, 1000);   // 各事件增量中未命中输入之和
  assert.equal(r.totals.cacheRead, 1600);
  assert.equal(r.totals.output, 600);
  assert.equal(r.totals.reasoning, 120);
  assert.equal(r.totals.messages, 3);
  assert.equal(r.totals.lastActivity, 1788141660000);

  assert.equal(r.byDay['2026-08-30'].input, 200);  // 1000-800
  assert.equal(r.byDay['2026-08-30'].cacheRead, 800);
  assert.equal(r.byDay['2026-08-31'].input, 800);  // (600-400)+(1000-400)
  assert.equal(r.byDay['2026-08-31'].cacheRead, 800);
  assert.equal(r.byDay['2026-08-31'].output, 400);
  assert.equal(r.byDay['2026-08-31'].reasoning, 70);
  assert.equal(r.byDay['2026-08-31'].messages, 2);
});

test('codex: 无 total 时回退 last_token_usage', () => {
  const r = codex.analyze(readFixture('codex-last-only.jsonl'));
  assert.equal(r.totals.input, 200);   // 300-100
  assert.equal(r.totals.cacheRead, 100);
  assert.equal(r.totals.output, 80);
  assert.equal(r.totals.reasoning, 10);
  assert.equal(r.totals.messages, 1);
});

test('codex: 按用户消息切分本次任务(turn)', () => {
  const r = codex.analyze(readFixture('codex-turn.jsonl'));
  assert.equal(r.turn.input, 200);
  assert.equal(r.turn.cache, 100);
  assert.equal(r.turn.output, 50);
  assert.equal(r.turn.reasoning, 10);
  assert.equal(r.turn.startAt, Date.parse('2026-08-31T04:02:00.000Z'));
  assert.equal(r.totals.input, 600);   // 200 + 200 + 200
  assert.equal(r.totals.cacheRead, 1200);
  assert.equal(r.totals.output, 350);
  assert.equal(r.totals.reasoning, 80);
});

test('codex: 识别会话实际模型,deepseek 模型按 DeepSeek 定价', () => {
  const r = codex.analyze(readFixture('codex-model.jsonl'));
  assert.equal(r.model, 'deepseek-v4-flash');
  const cost = codex.costCNY(r.totals, r.model);
  // deepseek-v4-flash 暂按 deepseek-chat 定价估算
  const expectUsd = (200 * 0.28 + 800 * 0.028 + 200 * 0.42) / 1e6;
  assert.ok(Math.abs(cost - expectUsd * 7.2) < 1e-9);
});

test('codex: costCNY 按定价计算', () => {
  const r = codex.analyze(readFixture('codex-session.jsonl'));
  const cost = codex.costCNY(r.totals);
  const expectUsd = (1000 * 1.25 + 1600 * 0.125 + 600 * 10) / 1e6;
  assert.ok(Math.abs(cost - expectUsd * 7.2) < 1e-9);
});

// ---------------- Claude Code ----------------
test('claude: 解析 message.usage,缓存字段拆分', () => {
  const r = claude.analyze(readFixture('claude-session.jsonl'));
  assert.equal(r.totals.input, 1100);   // 未命中缓存的新鲜输入
  assert.equal(r.totals.cacheRead, 1200);
  assert.equal(r.totals.cacheWrite, 500);
  assert.equal(r.totals.output, 450);
  assert.equal(r.totals.messages, 2);
  assert.equal(r.totals.lastActivity, 1788138060000);

  assert.equal(r.byDay['2026-08-31'].input, 300);
  assert.equal(r.byDay['2026-08-31'].cacheRead, 1200);
  assert.equal(r.byDay['2026-08-31'].cacheWrite, 500);
  assert.equal(r.byDay['2026-08-31'].output, 300);
  assert.equal(r.byDay['2026-08-30'].input, 800);
  assert.equal(r.byDay['2026-08-30'].output, 150);
});

test('claude: costCNY 按定价计算', () => {
  const r = claude.analyze(readFixture('claude-session.jsonl'));
  const cost = claude.costCNY(r.totals);
  const expectUsd = (1100 * 3 + 1200 * 0.3 + 500 * 3.75 + 450 * 15) / 1e6;
  assert.ok(Math.abs(cost - expectUsd * 7.2) < 1e-9);
});

test('claude: 按用户消息切分本次任务(turn)', () => {
  const r = claude.analyze(readFixture('claude-turn.jsonl'));
  assert.equal(r.turn.input, 500);
  assert.equal(r.turn.cache, 0);
  assert.equal(r.turn.output, 50);
  assert.equal(r.turn.startAt, Date.parse('2026-08-31T05:01:00.000Z'));
});

// ---------------- 多 provider 今日聚合 ----------------
test('aggregateByDay: 统一今日累计 = 各 provider 之和', () => {
  const today = '2026-08-31';
  const records = [
    { provider: deepseek, byDay: deepseek.analyze(readFixture('deepseek-session.jsonl')).byDay },
    { provider: codex, byDay: codex.analyze(readFixture('codex-session.jsonl')).byDay },
    { provider: claude, byDay: claude.analyze(readFixture('claude-session.jsonl')).byDay },
  ];
  const agg = aggregateByDay(records);
  const day = agg[today];
  assert.ok(day, 'today 存在');
  assert.equal(day.totals.input, 2600);   // 1500 + 800 + 300
  assert.equal(day.totals.output, 1450);  // 750 + 400 + 300
  assert.equal(day.totals.cacheRead, 2300);
  assert.equal(day.totals.cacheWrite, 500);
  assert.equal(day.totals.reasoning, 420);
  assert.equal(day.totals.messages, 5);
  assert.equal(day.byProvider.deepseek.input, 1500);
  assert.equal(day.byProvider.codex.input, 800);
  assert.equal(day.byProvider.claude.input, 300);
  const expectedCost =
    day.byProvider.deepseek.costCNY +
    day.byProvider.codex.costCNY +
    day.byProvider.claude.costCNY;
  assert.ok(Math.abs(day.costCNY - expectedCost) < 1e-9);
});

test('aggregateByDay: 同一 provider 多个会话按天累加,不互相覆盖', () => {
  const byDay1 = deepseek.analyze(readFixture('deepseek-session.jsonl')).byDay;
  const byDay2 = {
    '2026-08-31': { input: 100, output: 50, cacheRead: 0, cacheWrite: 0, reasoning: 0, messages: 1, lastActivity: 1 },
  };
  const agg = aggregateByDay([
    { provider: deepseek, byDay: byDay1 },
    { provider: deepseek, byDay: byDay2 },
  ]);
  assert.equal(agg['2026-08-31'].totals.input, 1600);        // 1500 + 100
  assert.equal(agg['2026-08-31'].byProvider.deepseek.input, 1600);
  assert.equal(agg['2026-08-31'].byProvider.deepseek.messages, 3);
});

// ---------------- 汇总输出 ----------------
if (failures.length) {
  for (const f of failures) {
    console.error(f.name);
    console.error(f.e);
  }
  console.error(`\n${failures.length} failed, ${passed} passed`);
  process.exit(1);
}
console.log(`\nAll ${passed} tests passed`);
