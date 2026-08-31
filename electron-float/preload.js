// 浮窗页面(沙箱渲染进程)与主进程之间的最小桥接:
// 面板尺寸变化时通知主进程把窗口贴合到内容,消除透明区域的点击拦截。
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  resize: (w, h) => ipcRenderer.send('panel-resize', { w, h }),
});
