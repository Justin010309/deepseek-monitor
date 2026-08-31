#!/usr/bin/env node
/**
 * 多 Harness 实时消耗监控服务(纯 Node,零依赖)
 *
 * 数据来源(每个 provider 一个适配器,见 providers/):
 *  1. DeepSeek(DSH) : ~/.dsh/sessions 下的 session.jsonl.zstd
 *                     assistant/message 的 data.usage
 *  2. Codex CLI     : ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl
 *                     event_msg / token_count 的 total_token_usage
 *  3. Claude Code   : ~/.claude/projects 下各项目目录中的 .jsonl 记录
 *                     assistant 消息的 message.usage
 *
 * 对外提供:
 *  GET /            悬浮窗页面(public/widget.html 或 web/dist)
 *  GET /api/stats   最新统计快照(JSON)
 *  GET /api/events  SSE 实时推送(每次轮询后广播)
 *  GET /api/balance 手动刷新余额(仅 DeepSeek 提供)
 *  GET /health      健康检查
 *
 * 用法:
 *  - 独立运行:node server.js  (或 ./start.sh)
 *  - 被 Electron 浮窗内嵌启动:require('./server.js').startServer({ port })
 * 环境变量:MONITOR_PORT / POLL_MS / BALANCE_MS / MONITOR_MODEL / CODEX_MODEL /
 *          CLAUDE_MODEL / DSM_DISABLE_PROVIDERS
 */
'use strict';

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const fzstd = require('./lib/fzstd.js'); // 纯 JS zstd 解压(Windows 无系统 zstd 时的回退)
const { zeroTotals, aggregateByDay, todayKey, providers } = require('./providers');

// ---------------- 配置 ----------------
const PORT = Number(process.env.MONITOR_PORT || 8788);
const POLL_MS = Number(process.env.POLL_MS || 5000);        // 日志轮询间隔(轮询与 SSE 广播共用)
const BALANCE_MS = Number(process.env.BALANCE_MS || 60000); // 余额刷新间隔
const WIDGET_FILE = path.join(__dirname, 'public', 'widget.html');
const WEB_DIST = process.env.WEB_DIST || path.join(__dirname, 'web', 'dist');

// ---------------- 状态 ----------------
/** @type {Map<string, {size:number, mtimeMs:number, provider:string, workspace:string, sessionId:string, totals:object, byDay:object, turn:object|null, error:string|null}>} */
const filesState = new Map();
let activeSession = null;          // 最近活跃的会话文件分析结果
let todayAgg = null;               // 今日聚合(所有 provider 合并)
let ratePerMin = 0;                // 最近 60s 速率
let balance = { fetchedAt: 0, is_available: null, infos: [], error: null };
let lastSnapshot = null;
const sseClients = new Set();
let rateWindow = [];               // [{t, tokens}] 滚动窗口

const balanceProvider = providers.find((p) => typeof p.fetchBalance === 'function') || null;
const deepseekModel = (providers.find((p) => p.id === 'deepseek') || {}).defaultModel || 'deepseek-chat';

// ---------------- zstd ----------------
function zstdDecode(file) {
  // 优先使用系统 zstd 命令(macOS/Linux 通常自带);异步执行,避免阻塞事件循环
  return new Promise((resolve, reject) => {
    execFile('zstd', ['-d', '-c', file], { encoding: 'utf8', maxBuffer: 1024 * 1024 * 512 }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout);
      // 回退:纯 JS 解压(Windows 没有系统 zstd 命令)
      try {
        const buf = fzstd.decompress(fs.readFileSync(file));
        resolve(Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength).toString('utf8'));
      } catch (e) {
        reject(err || new Error((stderr || '').toString().slice(0, 300) || e.message));
      }
    });
  });
}

// ---------------- 日志轮询 ----------------
async function poll() {
  const records = [];
  const live = new Set();
  let active = null;

  for (const provider of providers) {
    let files;
    try { files = provider.scan(); } catch (e) {
      console.error(`[${provider.id}] scan 失败:`, e.message);
      continue;
    }
    for (const f of files) {
      let st;
      try { st = fs.statSync(f.file); } catch { continue; }
      const key = provider.id + ':' + f.file;
      live.add(key);
      const prev = filesState.get(key);
      if (!prev || prev.size !== st.size || prev.mtimeMs !== st.mtimeMs) {
        try {
          const text = f.file.endsWith('.zstd') ? await zstdDecode(f.file) : fs.readFileSync(f.file, 'utf8');
          const a = provider.analyze(text);
          filesState.set(key, {
            size: st.size, mtimeMs: st.mtimeMs,
            provider: provider.id, workspace: f.workspace, sessionId: f.sessionId,
            totals: a.totals, byDay: a.byDay, turn: a.turn || null, model: a.model || null, error: null,
          });
        } catch (e) {
          filesState.set(key, {
            size: st.size, mtimeMs: st.mtimeMs,
            provider: provider.id, workspace: f.workspace, sessionId: f.sessionId,
            totals: prev ? prev.totals : zeroTotals(),
            byDay: prev ? prev.byDay : {},
            turn: prev ? prev.turn : null,
            model: prev ? prev.model : null,
            error: e.message,
          });
        }
      }
      const rec = filesState.get(key);
      if (!rec) continue;
      if (rec.totals.lastActivity &&
          (!active || rec.totals.lastActivity > active.totals.lastActivity)) {
        active = rec;
      }
      records.push({ provider, byDay: rec.byDay, model: rec.model });
    }
  }

  // 清理已删除的会话
  for (const k of filesState.keys()) if (!live.has(k)) filesState.delete(k);
  activeSession = active;
  todayAgg = aggregateByDay(records)[todayKey()] || null;

  // 速率:滚动 60s 窗口
  const now = Date.now();
  if (active && active.totals.lastActivity > now - 120000) {
    const tokens = active.totals.input + active.totals.output;
    rateWindow.push({ t: now, tokens });
    rateWindow = rateWindow.filter((w) => now - w.t <= 60000);
    if (rateWindow.length >= 2) {
      const first = rateWindow[0], last = rateWindow[rateWindow.length - 1];
      const dt = (last.t - first.t) / 1000;
      ratePerMin = dt > 0 ? Math.max(0, (last.tokens - first.tokens) / dt * 60) : 0;
    } else {
      ratePerMin = 0;
    }
  } else if (!active) {
    rateWindow = [];
    ratePerMin = 0;
  }
}

function providerCost(providerId, totals, model) {
  const p = providers.find((x) => x.id === providerId);
  return p ? p.costCNY(totals, model) : 0;
}

function providerLabel(providerId) {
  const p = providers.find((x) => x.id === providerId);
  return p ? p.label : providerId;
}

function snapshot() {
  const act = activeSession
    ? {
        provider: activeSession.provider,
        providerLabel: providerLabel(activeSession.provider),
        model: activeSession.model || providerLabel(activeSession.provider),
        workspace: activeSession.workspace,
        sessionId: activeSession.sessionId,
        lastActivity: activeSession.totals.lastActivity,
        totals: activeSession.totals,
        costCNY: providerCost(activeSession.provider, activeSession.totals, activeSession.model),
        turn: activeSession.turn,
      }
    : null;
  lastSnapshot = {
    ts: Date.now(),
    balance,
    active: act,
    today: todayAgg
      ? { ...todayAgg.totals, costCNY: todayAgg.costCNY, byProvider: todayAgg.byProvider }
      : null,
    ratePerMin: Math.round(ratePerMin),
    model: deepseekModel,
    providers: providers.map((p) => ({
      id: p.id,
      label: p.label,
      model: p.defaultModel,
      today: (todayAgg && todayAgg.byProvider[p.id]) || null,
    })),
    pollMs: POLL_MS,
  };
  return lastSnapshot;
}

// ---------------- 余额(仅 DeepSeek) ----------------
function refreshBalance() {
  if (!balanceProvider) return;
  balanceProvider.fetchBalance((err, b) => {
    balance = b || { fetchedAt: Date.now(), is_available: null, infos: [], error: err && err.message };
    const info = balance.infos && balance.infos[0];
    console.log(`[balance] ${balance.error ? '失败: ' + balance.error : `ok: ${info ? info.currency + ' ' + info.total_balance : 'n/a'}`}`);
    broadcast();
  });
}

// ---------------- HTTP + SSE ----------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json',
};

// 优先返回 Vite 构建产物(web/dist);未构建时回退旧版 public/widget.html
function serveFrontend(req, res, p) {
  if (!fs.existsSync(path.join(WEB_DIST, 'index.html'))) {
    try {
      const html = fs.readFileSync(WIDGET_FILE, 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html);
    } catch (e) {
      res.writeHead(500); return res.end('widget.html not found');
    }
  }
  const root = path.normalize(WEB_DIST);
  const rel = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
  const file = path.normalize(path.join(root, rel));
  if (file !== root && !file.startsWith(root + path.sep)) {
    res.writeHead(403); return res.end('forbidden');
  }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
}

function sendJson(res, obj) {
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(obj));
}

function broadcast() {
  const snap = snapshot();
  const payload = `data: ${JSON.stringify(snap)}\n\n`;
  for (const client of sseClients) {
    try { client.write(payload); } catch { sseClients.delete(client); }
  }
}

let httpServer = null;
let pollTimer = null, balanceTimer = null;

/**
 * 启动监控服务(HTTP + 轮询)。可被 Electron 浮窗内嵌调用。
 * @param {{port?: number}} opts 可选指定端口,被占用时自动 +1 尝试
 * @returns {Promise<{port: number, stop: () => void}>}
 */
function startServer(opts = {}) {
  const wantPort = Number(opts.port) || PORT;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${wantPort}`);
    const p = url.pathname;

    if (p === '/health') return sendJson(res, { ok: true, ts: Date.now() });

    if (p === '/api/stats') return sendJson(res, snapshot());

    if (p === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
        'Access-Control-Allow-Origin': '*',
      });
      res.write(`data: ${JSON.stringify(snapshot())}\n\n`);
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    if (p === '/api/balance') { refreshBalance(); return sendJson(res, { status: 'refreshing' }); }

    // 前端页面与静态资源(Vite 构建产物;缺失时回退旧版 widget.html)
    return serveFrontend(req, res, p);
  });

  function stop() {
    for (const t of [pollTimer, balanceTimer]) if (t) clearInterval(t);
    pollTimer = balanceTimer = null;
    if (httpServer) { try { httpServer.close(); } catch {} httpServer = null; }
  }

  return new Promise((resolve, reject) => {
    const tryListen = (p) => {
      server.once('error', (e) => {
        if (e.code === 'EADDRINUSE' && p < wantPort + 20) tryListen(p + 1);
        else { stop(); reject(e); }
      });
      server.listen(p, '127.0.0.1', () => {
        httpServer = server;
        poll().then(broadcast).catch((e) => console.error('[monitor] poll error:', e.message));
        refreshBalance();
        // 轮询与 SSE 广播合并为同一个定时器:每次轮询完成后推送一次快照
        pollTimer = setInterval(() => {
          poll().then(broadcast).catch((e) => console.error('[monitor] poll error:', e.message));
        }, POLL_MS);
        balanceTimer = setInterval(refreshBalance, BALANCE_MS);
        console.log('==============================================');
        console.log('  Harness 实时消耗监控已启动');
        console.log(`  悬浮窗:   http://127.0.0.1:${p}`);
        console.log(`  统计接口: http://127.0.0.1:${p}/api/stats`);
        for (const prov of providers) {
          console.log(`  ${prov.label.padEnd(9)}: ${prov.sessionsDir || prov.projectsDir || ''}`);
        }
        console.log('==============================================');
        resolve({ port: p, stop });
      });
    };
    tryListen(wantPort);
  });
}

// ---------------- 入口 ----------------
// 被 require 时(如 Electron 内嵌)不自动启动;直接运行时启动服务
if (require.main === module) {
  startServer().catch((e) => {
    console.error('监控服务启动失败:', e.message);
    process.exit(1);
  });
}

module.exports = { startServer, snapshot };
