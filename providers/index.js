'use strict';

/**
 * 多 harness provider 注册中心。
 * 每个 provider 统一导出:
 *   id / label / defaultModel / pricing
 *   scan()                    -> [{file, workspace, sessionId}]
 *   analyze(text)             -> { totals, byDay, turn? }
 *   costCNY(totals)           -> number
 *   fetchBalance?(cb)         -> 可选,仅 DeepSeek 实现
 */

const deepseek = require('./deepseek.js');
const codex = require('./codex.js');
const claude = require('./claude.js');

/** 启用的 provider 列表;可用 DSM_DISABLE_PROVIDERS=codex,claude 关闭部分 */
const disable = new Set((process.env.DSM_DISABLE_PROVIDERS || '').split(',').map((s) => s.trim()).filter(Boolean));
const providers = [deepseek, codex, claude].filter((p) => !disable.has(p.id));

module.exports = {
  ...require('./common.js'),
  providers,
};
