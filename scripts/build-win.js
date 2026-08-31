#!/usr/bin/env node
/**
 * Windows 打包脚本(macOS/Linux 上交叉打包)
 *
 * 原理:项目布局中 server.js / public / lib 在 electron-float 目录之外,
 * 而 electron-builder 只能打包应用目录内的文件。因此这里先把需要发布的
 * 文件按"与源码一致"的相对布局暂存到 .build-stage/,再对暂存目录执行
 * electron-builder,产物默认输出到工作区外,避免拖慢 VSCode/Spotlight。
 *
 * 用法: node scripts/build-win.js [zip|dir]    (默认 zip,可选额外 target)
 * 产物: ~/.cache/deepseek-monitor/dist/DeepSeekMonitor-<ver>-win.zip
 *       (可用环境变量 DSM_BUILD_OUT 覆盖输出根目录)
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const STAGE = path.join(ROOT, '.build-stage');
// 缓存与产物默认放在工作区外(~/.cache/deepseek-monitor),避免 VSCode 文件监听、
// 全量搜索与 Spotlight 索引反复扫描巨型构建目录;可用 DSM_BUILD_OUT 覆盖输出根目录。
const OUT_BASE = process.env.DSM_BUILD_OUT || path.join(os.homedir(), '.cache', 'deepseek-monitor');
const DIST = path.join(OUT_BASE, 'dist');
const CACHE = path.join(OUT_BASE, 'build-cache');
const ELECTRON_BIN = path.join(ROOT, 'electron-float', 'node_modules', '.bin', 'electron-builder');

const TARGET = process.argv[2] || 'zip';

// ---------- 1. 组装暂存目录(布局与源码一致,保持 require 相对路径不变) ----------
fs.rmSync(STAGE, { recursive: true, force: true });
fs.mkdirSync(path.join(STAGE, 'electron-float'), { recursive: true });
fs.mkdirSync(path.join(STAGE, 'public'), { recursive: true });
fs.mkdirSync(path.join(STAGE, 'lib'), { recursive: true });

function copy(src) {
  const from = path.join(ROOT, src);
  const to = path.join(STAGE, src);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
  console.log('  stage:', src);
}
copy('server.js');
copy('public/widget.html');
copy('lib/fzstd.js');
copy('electron-float/main.js');

// 暂存目录自己的 package.json(electron-builder 用)
const ver = JSON.parse(fs.readFileSync(path.join(ROOT, 'electron-float', 'package.json'), 'utf8')).version;
const stagePkg = {
  name: 'deepseek-monitor',
  version: ver,
  description: 'DeepSeek 实时消耗监控 - 桌面置顶浮窗',
  main: 'electron-float/main.js',
  author: 'ljh',
  license: 'MIT',
  build: {
    appId: 'com.ljh.deepseek-monitor',
    productName: 'DeepSeekMonitor',
    directories: { output: 'dist' },
    files: [
      'electron-float/main.js',
      'server.js',
      'public/**',
      'lib/**',
      '!node_modules/**',
    ],
    win: {
      target: [{ target: TARGET === 'dir' ? 'dir' : 'zip', arch: ['x64'] }],
      // 未提供 icon.ico 时使用 Electron 默认图标
    },
    asar: true,
  },
  devDependencies: {
    // 仅用于让 electron-builder 确定 Electron 版本(不会真的安装)
    electron: '33.4.11',
  },
};
fs.writeFileSync(path.join(STAGE, 'package.json'), JSON.stringify(stagePkg, null, 2));

// ---------- 2. 执行 electron-builder(缓存与产物都在工作区外) ----------
console.log(`\n[build] 开始打包 win x64 (${TARGET})...`);
const env = {
  ...process.env,
  ELECTRON_MIRROR: process.env.ELECTRON_MIRROR || 'https://npmmirror.com/mirrors/electron/',
  ELECTRON_BUILDER_BINARIES_MIRROR:
    process.env.ELECTRON_BUILDER_BINARIES_MIRROR || 'https://npmmirror.com/mirrors/electron-builder-binaries/',
  ELECTRON_BUILDER_CACHE: path.join(CACHE, 'builder'),
  ELECTRON_CACHE: path.join(CACHE, 'electron'),
  npm_config_cache: path.join(CACHE, 'npm'),
};
execFileSync(ELECTRON_BIN, ['--win', TARGET === 'dir' ? 'dir' : 'zip', '--x64'], {
  cwd: STAGE,
  env,
  stdio: 'inherit',
});

// ---------- 3. 收集产物 ----------
fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });
const stageDist = path.join(STAGE, 'dist');
for (const f of fs.readdirSync(stageDist)) {
  const from = path.join(stageDist, f);
  const to = path.join(DIST, f);
  fs.renameSync(from, to);
  console.log(`\n[build] 产物: ${to}`);
}
fs.rmSync(STAGE, { recursive: true, force: true });
console.log(`\n[build] 完成。产物目录: ${DIST}`);
console.log(`[build] Windows 用户解压 ${path.join(DIST, `DeepSeekMonitor-${ver}-win.zip`)} 后运行 DeepSeekMonitor.exe 即可。`);
