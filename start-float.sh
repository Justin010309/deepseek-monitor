#!/bin/zsh
# DeepSeek 监控浮窗启动脚本(供 LaunchAgent 开机自启 / 手动运行使用)
# 直接调用 Electron 可执行文件,不依赖 PATH 中的 node,可在 launchd 最小环境下运行。
APP_DIR="$(cd "$(dirname "$0")/electron-float" && pwd)"
exec "$APP_DIR/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron" "$APP_DIR"
