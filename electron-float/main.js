/**
 * DeepSeek 监控 - Electron 置顶浮窗
 * 窗口实时贴合内容宽高:面板尺寸变化(首帧、SSE 数据填充、折叠/展开)
 * 都会由渲染进程上报并重设窗口大小,避免透明窗口比内容大而拦截点击。
 * 监控服务由本应用内嵌启动(server.js),用户无需安装 Node。
 * 用法:
 *   开发模式: cd electron-float && npm install && npm start
 *   Windows 打包: scripts/build-win.js 后运行 dist 下的产物
 */
const { app, BrowserWindow, screen, ipcMain } = require('electron');
const path = require('path');
const { startServer } = require('../server.js');

const PORT = Number(process.env.MONITOR_PORT || 8788);
const isMac = process.platform === 'darwin';
const isWin = process.platform === 'win32';
const PRELOAD = path.join(__dirname, 'preload.js');

// 把窗口限制在当前显示器工作区内:任何方向至少保留 24px 可见。
// 否则窗口被拖到屏幕边缘外时,面板左侧圆角会被屏幕边缘裁掉(右侧正常),
// 看起来就像"左边没有圆弧边框"。24px ≥ 面板圆角半径,保证圆角完整可见。
const EDGE_MARGIN = 24;
function keepOnScreen(win) {
  try {
    const b = win.getBounds();
    const wa = screen.getDisplayMatching(b).workArea;
    const x = Math.min(Math.max(b.x, wa.x - b.width + EDGE_MARGIN), wa.x + wa.width - EDGE_MARGIN);
    const y = Math.min(Math.max(b.y, wa.y - b.height + EDGE_MARGIN), wa.y + wa.height - EDGE_MARGIN);
    if (x !== b.x || y !== b.y) win.setPosition(x, y);
  } catch (e) {
    console.error('[float] keepOnScreen failed:', e.message);
  }
}

// 把窗口调整为面板内容的真实尺寸;返回是否成功
async function autoSize(win) {
  try {
    const rect = await win.webContents.executeJavaScript(`(() => {
      const p = document.getElementById('panel');
      if (!p) return null;
      const r = p.getBoundingClientRect();
      return { w: Math.ceil(r.width), h: Math.ceil(r.height) };
    })()`);
    if (rect && rect.w >= 100 && rect.h >= 100) {
      win.setContentSize(rect.w, rect.h);
      return true;
    }
  } catch (e) {
    console.error('[float] autosize failed:', e.message);
  }
  return false;
}

// 渲染进程通过 ResizeObserver 上报面板尺寸(折叠/展开/数据填充都会触发),
// 主进程把窗口贴合到面板,避免透明窗口比内容大、残留区域拦截点击。
ipcMain.on('panel-resize', (event, { w, h } = {}) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || !Number.isFinite(w) || !Number.isFinite(h)) return;
  const cw = Math.max(100, Math.ceil(w));
  const ch = Math.max(60, Math.ceil(h));
  win.setContentSize(cw, ch);
  keepOnScreen(win);
  if (!win.isVisible()) win.show();
});

function createWindow(port) {
  const win = new BrowserWindow({
    width: 360,
    height: 520,
    frame: false,                 // 无边框
    transparent: true,            // 透明背景,只显示悬浮面板本体
    alwaysOnTop: true,            // 置顶
    // 固定不可手动缩放:窗口始终由程序贴合面板内容,避免透明区域拦截点击
    resizable: false,
    // 先隐藏,等首次贴合完成再显示,避免首帧出现"边缘没展开"的空白透明区
    show: false,
    skipTaskbar: true,            // 不出现在 Dock/任务栏
    hasShadow: false,
    webPreferences: { contextIsolation: true, sandbox: true, preload: PRELOAD },
  });

  // 强置顶:'floating' 层级仅 macOS 支持,其他平台直接置顶
  if (isMac) win.setAlwaysOnTop(true, 'floating');
  else win.setAlwaysOnTop(true);
  // 所有工作区可见:仅 macOS 支持
  if (isMac) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  // 拖动/移动后自动拉回屏幕内,防止浮窗被拖出屏幕边缘
  win.on('moved', () => keepOnScreen(win));
  win.on('resized', () => keepOnScreen(win));

  win.loadURL(`http://127.0.0.1:${port}/?float=1`);

  // 兜底:即使渲染进程的 ResizeObserver 没有工作,加载完成后也贴合一次并显示
  win.webContents.on('did-finish-load', () => {
    setTimeout(async () => {
      const done = await autoSize(win);
      keepOnScreen(win);
      if (!done) {
        setTimeout(async () => { await autoSize(win); keepOnScreen(win); }, 1200);
      }
      if (!win.isVisible()) win.show();
    }, 250);
  });

  // 兜底:2 秒后无论如何显示,避免窗口一直不可见
  setTimeout(() => { if (!win.isDestroyed() && !win.isVisible()) win.show(); }, 2000);
}

let monitor = null;

async function main() {
  try {
    // 先内嵌启动监控服务(端口被占用时自动顺延),再创建浮窗
    monitor = await startServer({ port: PORT });
    createWindow(monitor.port);
  } catch (e) {
    console.error('[float] 监控服务启动失败:', e.message);
    app.quit();
  }
}

app.whenReady().then(main);
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => { if (monitor) monitor.stop(); });
