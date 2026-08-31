#!/bin/zsh
# 部署可运行副本到 ~/Library/Application Support/deepseek-monitor
#
# 为什么需要副本:源码位于 ~/Desktop(或 ~/Documents)等 macOS 隐私保护目录,
# launchd 拉起的进程没有读取权限(TCC,实测 Operation not permitted),
# 所以 LaunchAgent 开机自启运行的是这份部署副本。
# 修改源码后重新执行本脚本即可同步(排除构建产物与不需要的依赖)。
set -e

SRC="$(cd "$(dirname "$0")/.." && pwd)"
DST="$HOME/Library/Application Support/deepseek-monitor"

echo "[deploy] 源: $SRC"
echo "[deploy] 目标: $DST"

mkdir -p "$DST/electron-float/node_modules"

# 运行所需文件(不含 dist/.build-cache/.electron-cache/electron-builder)
rsync -a --delete \
  "$SRC/server.js" \
  "$SRC/start-float.sh" \
  "$DST/"
rsync -a --delete "$SRC/public" "$DST/"
rsync -a --delete "$SRC/lib" "$DST/"

# electron-float 内文件保持相对布局(Electron 按 package.json 的 main 定位)
rsync -a --delete \
  "$SRC/electron-float/main.js" \
  "$SRC/electron-float/preload.js" \
  "$SRC/electron-float/package.json" \
  "$DST/electron-float/"

# 仅复制 electron 运行时(约 240MB),不复制 electron-builder 等构建依赖
rsync -a --delete \
  "$SRC/electron-float/node_modules/electron/" \
  "$DST/electron-float/node_modules/electron/"

# Vite 前端构建产物(未构建时跳过,服务端会回退旧版 widget.html)
if [ -d "$SRC/web/dist" ]; then
  mkdir -p "$DST/web"
  rsync -a --delete "$SRC/web/dist/" "$DST/web/dist/"
fi

chmod +x "$DST/start-float.sh"

# 清理历史误部署时平铺到根目录的文件(public/lib 的内容以目录形式存在)
rm -f "$DST/fzstd.js" "$DST/widget.html"

echo "[deploy] 完成。可执行: $DST/start-float.sh"
