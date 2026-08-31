# AI Harness 实时消耗监控浮窗

实时监控多个 AI Harness(DeepSeek/DSH、Codex CLI、Claude Code)的 **token 消耗量**,
统一汇总为"今日累计",以悬浮窗形式展示。数据来源完全本地,不经过任何第三方。

## 它监控什么

| 数据 | 来源 | 更新频率 |
|------|------|----------|
| Token 消耗(输入/输出/思考/缓存命中) | DSH 会话日志、Codex rollout、Claude 项目记录(见下) | ~5 秒 |
| 今日累计(多 harness 合并)+ 会话总计 + 实时速率 | 服务端聚合 | ~5 秒 |
| 账户余额(仅 DeepSeek) | DeepSeek 官方接口 `GET /user/balance` | 60 秒 |

## 支持的 Harness(数据源适配器)

每个 harness 是一个独立适配器(`providers/<id>.js`),统一导出
`scan / analyze / costCNY`(DeepSeek 额外有 `fetchBalance`),新增工具只需照格式加一个文件。

| Provider | 日志位置 | 解析的用量字段 |
|----------|----------|----------------|
| DeepSeek(DSH) | `~/.dsh/sessions` 各工作区下的 `session.jsonl.zstd` | `assistant/message` 的 `data.usage`(inputTokens / outputTokens / cacheReadTokens / reasoningTokens) |
| Codex CLI | `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` | `event_msg`/`token_count` 的 `total_token_usage` 增量(输入含缓存,自动拆分) |
| Claude Code | `~/.claude/projects/<编码目录>/*.jsonl` | `assistant` 消息的 `message.usage`(input / cache read / cache write / output) |

> 用量字段均为本地日志解析,按消息/事件自身的时间戳归属到自然日(本地时区);
> "今日累计"把各 harness 当天的用量合并显示,并保留每个 provider 的小计与估算费用。

## 快速开始

```bash
cd deepseek-monitor
./start.sh            # 或 node server.js
```

启动后浏览器打开:**http://127.0.0.1:8788** 即可看到悬浮窗。

- 悬浮窗可**拖拽**、可**折叠**(点 "–"),位置与折叠状态会记住;
- 浏览器标签页保持打开即可;把它放在屏幕角落,执行任务时实时查看。

> 前端已改为 **React + Vite + AntD**(目录 `web/`),构建产物在 `web/dist/`。
> 服务端(纯 Node)优先托管构建产物,未构建时自动回退旧版 `public/widget.html`。
> 修改 UI 后重新构建:
>
> ```bash
> cd web && npm install && npm run build
> ```
>
> 开发模式可用 `cd web && npm run dev`(默认 5173 端口,需自行对接 API)。

## 桌面置顶浮窗(可选,Electron)

想让悬浮窗真正浮在桌面最上层(覆盖全屏应用),用 Electron 封装:

```bash
cd deepseek-monitor/electron-float
npm install
npm start
```

会弹出一个无边框、透明、置顶的小窗,内容与浏览器版一致,头部可拖动窗口,
✕ 按钮直接关闭窗口。

> 新版浮窗已**内嵌监控服务**:启动时自动在 8788 端口起服务(被占用则顺延),
> 无需先手动运行 `node server.js`;关闭窗口时服务一并退出。

## 开机自启动(macOS)

项目内已提供 LaunchAgent 配置(`scripts/com.ljh.deepseek-monitor.plist`):
登录后自动启动浮窗;应用异常退出会自动拉起,手动点 ✕ 关闭则不会复活。

> 注意:源码位于 `~/Desktop` 等 macOS 隐私保护目录时,launchd 无权直接读取,
> 因此自启运行的是 `scripts/deploy-mac.sh` 同步到
> `~/Library/Application Support/deepseek-monitor/` 的部署副本;
> 修改源码后重新执行部署脚本即可同步。

```bash
cd deepseek-monitor

# 1. 部署可运行副本(约 240MB,含 Electron 运行时)
./scripts/deploy-mac.sh

# 2. 安装 LaunchAgent(下次登录即生效;也可立即用 launchctl bootstrap 加载)
cp scripts/com.ljh.deepseek-monitor.plist ~/Library/LaunchAgents/
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.ljh.deepseek-monitor.plist

# 卸载
launchctl bootout gui/$(id -u)/com.ljh.deepseek-monitor
rm ~/Library/LaunchAgents/com.ljh.deepseek-monitor.plist
```

也可在「系统设置 → 通用 → 登录项」里手动管理。

## Windows 打包(在 macOS/Linux 上交叉打包)

打包出 Windows 用的独立程序(免安装 Node,双击即用):

```bash
cd deepseek-monitor
node scripts/build-win.js zip      # 产物在 ~/.cache/deepseek-monitor/dist/ 下
```

- 产物:`~/.cache/deepseek-monitor/dist/DeepSeekMonitor-<版本>-win.zip`,解压后双击 `DeepSeekMonitor.exe` 即可;
- 首次构建会下载 Windows 版 Electron(约 110MB,已走 npmmirror 镜像,缓存在 `~/.cache/deepseek-monitor/build-cache/`,可重复构建);
- 缓存与产物默认放在工作区外,避免 VSCode 文件监听/搜索和 Spotlight 索引拖慢电脑;可用环境变量 `DSM_BUILD_OUT` 覆盖输出根目录。
- Windows 上无需安装 zstd:服务内置纯 JS 解压库(`lib/fzstd.js`,与系统 zstd 输出逐字节一致);
- Windows 版无边框透明窗不支持手动缩放(系统限制),窗口自动贴合面板内容尺寸。

> 在 Windows 上使用时,该机器同样需要运行 DSH(会话日志在
> `C:\Users\<你>\ .dsh\sessions` 下),监控逻辑与 macOS 完全一致。

> **国内网络提示**:`npm install` 若报错(如 `postinstall` / TLS 连接中断 /
> `node install.js` 失败),是 Electron 二进制从 GitHub 下载被中断所致。
> 项目内已自带 `.npmrc` 指向 npmmirror 镜像,通常直接重试即可:
>
> ```bash
> rm -rf node_modules && npm install
> ```
>
> 若仍失败,可手动指定镜像再装(两种写法均可):
>
> ```bash
> # 写法一:环境变量(推荐)
> ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm install
>
> # 写法二:npm 配置
> npm install --electron_mirror=https://npmmirror.com/mirrors/electron/
> ```
>
> 若提示 `~/.npm` 或 `~/Library/Caches/electron` 权限错误(EPERM),说明缓存
> 目录有 root 权限文件,修复后重装:
>
> ```bash
> sudo chown -R $(whoami) ~/.npm ~/Library/Caches/electron
> # 或指定别的缓存目录:
> electron_config_cache=~/electron-cache ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm install
> ```

## 目录结构

```
deepseek-monitor/
├── server.js                 # 监控服务(纯 Node,零依赖,可被 Electron 内嵌)
├── start.sh                  # 一键启动
├── public/
│   └── widget.html           # 悬浮窗页面
├── lib/
│   └── fzstd.js              # 纯 JS zstd 解压(内置,Windows 无系统 zstd)
├── scripts/
│   └── build-win.js          # Windows 交叉打包脚本
└── electron-float/           # 可选:桌面置顶浮窗
    ├── main.js
    └── package.json
```

> 打包缓存与产物(`dist/`、`.build-cache/`)默认在工作区外
> `~/.cache/deepseek-monitor/` 下,源码目录保持轻量。

## 接口

| 路径 | 说明 |
|------|------|
| `GET /` | 悬浮窗页面 |
| `GET /api/stats` | 最新统计快照(JSON) |
| `GET /api/events` | SSE 实时推送 |
| `GET /api/balance` | 手动刷新余额 |
| `GET /health` | 健康检查 |

## 配置(环境变量)

| 变量 | 默认 | 说明 |
|------|------|------|
| `MONITOR_PORT` | `8788` | 服务端口(仅监听 127.0.0.1) |
| `POLL_MS` | `1500` | 会话日志轮询间隔(毫秒) |
| `BALANCE_MS` | `60000` | 余额刷新间隔(毫秒) |
| `MONITOR_MODEL` | `deepseek-chat` | 费用估算用的 DeepSeek 计费模型 |
| `CODEX_MODEL` | `codex-default` | 费用估算用的 Codex 计费模型 |
| `CLAUDE_MODEL` | `claude-sonnet-4` | 费用估算用的 Claude 计费模型 |
| `DSH_SESSIONS_DIR` | `~/.dsh/sessions` | DeepSeek 会话日志目录覆盖 |
| `CODEX_SESSIONS_DIR` | `~/.codex/sessions` | Codex 会话日志目录覆盖 |
| `CLAUDE_PROJECTS_DIR` | `~/.claude/projects` | Claude 项目记录目录覆盖 |
| `DSM_DISABLE_PROVIDERS` | 空 | 关闭部分 provider,如 `codex,claude` |
| `USD_CNY` | `7.2` | 汇率 |
| `DEEPSEEK_API_KEY` | 自动读取 | 优先于 `~/.dsh/.credentials.yaml` |

## 测试

```bash
cd deepseek-monitor
node test/run.js   # 解析器与多 provider 今日聚合的回归测试
```

## 注意事项

1. **费用是估算值**:按各 provider 的公开价(美元)折算人民币(汇率 7.2),
   定价表在各 `providers/<id>.js` 顶部,可自行调整;最终扣费以各家账单为准。
2. **余额接口**:仅 DeepSeek 有官方余额接口,查询本身不收费;API Key 只在本地使用,
   不会传给悬浮窗页面,也不会被记录。
3. **监控范围**:统计各 harness 本地会话日志产生的消耗。直接调 API(不走 CLI)
   的用量不会计入;Claude Code 需先实际使用过,`~/.claude/projects` 下才会有记录。
4. **重启后今日累计**:内存中累计,服务重启后从零开始(会话文件本身仍在,
   可随时重新解析)。
