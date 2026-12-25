# 维护说明

给改这个插件的人。用户怎么装、怎么用看 [README.md](./README.md)；文件放哪看 [INDEX.md](./INDEX.md)；协作约定看 [AGENTS.md](./AGENTS.md)。

## 运行环境与形态

- 目标：DSH Desktop **0.3.x**，在 **0.3.0-rc.2** 上开发、在 **0.3.0-rc.4** 上验证；`engines.dsh` 是 `^0.3.0-rc.2`。仅支持 Windows。
- 仓库根目录就是插件本体，没有构建步骤、没有 npm 依赖，Host 只导入 `node:` 内置模块和自己的 `lib/`。
- 本机开发时，DSH profile 的依赖链接直接指向本仓库根目录。改完 Host 文件后，在插件页禁用再启用（或 `plugin_manager` 对该行 `set_plugin` 并保持启用）触发重新组合；改 `client.js` 后要刷新页面。不要手工改 profile 的 `package.json` 来换链接。

## Host 代码地图

| 文件 | 职责 |
| --- | --- |
| `index.js` | 只做 Cordis 接线：注册路由、监听事件、订阅 jobs、定时调用 `tick`、卸载清理 |
| `lib/controller.js` | 状态与决策核心：谁在忙、值守、一次性倒计时、宽限期、阻塞条件、只执行一次的动作 |
| `lib/config.js` | 默认值与配置规整；把时长换算成毫秒 |
| `lib/countdown.js` | 一次性倒计时的参数校验、截止时间和 JSON 快照（纯函数） |
| `lib/power.js` | Windows 电源命令映射、休眠是否开启、键鼠最后输入时间 |
| `lib/routes.js` | 三个 HTTP 路由和鉴权检查 |
| `lib/diagnostics.js` | `status.json` / `events.ndjson` 写入；只写失败不抛错 |
| `client.js` | 一个独立浏览器模块：菜单里两行、`shell.overlay` 倒计时弹窗（DSH 无构建懒加载工厂，保持单文件自包含） |

## 关键行为和不能踩坏的地方

- **一次值守只动一次**：`perform()` 在真正调用电源命令**之前**就把 `armed` 和 `timer` 都清掉，所以唤醒后不会再睡。值守状态和倒计时只在 Host 内存里，重载插件或重启 DSH 会清掉。`dryRun` 不消耗值守和倒计时；`requireArm: false` 时，只要会话进入过 `running` 就自动上膛。
- **一次性倒计时**：`state.timer` 是 `{ startedAt, dueAt, durationSeconds }`，只接受 1～604800 的整数秒；`seconds: null` 取消。未到点时 `tick()` 只把 `idleSince` 归零并停在 `blocked: waiting for the countdown to reach zero`，到点后的第一个 tick 才开始正常宽限期；之后和手动值守共用休眠开关检查、键鼠探测、`stillReady()` 竞态对账和单飞 `evaluating`。到点后如果被忙、键鼠或休眠开关挡住，`timer` 保持为 due，直到真正执行才消费。
- **两种意图互斥（后设置的生效）**：`setTimer(seconds)` 会清掉 `armed`；`setArmed(true)` 会清掉 `timer`。`setArmed(false)` 只关值守、不取消倒计时。`noteRunning()` 在 `timer !== null` 时不自动上膛，避免 `requireArm: false` 下自动值守抢在倒计时前行动。显式开始的倒计时不受 `requireActivity` 拦截。
- **忙的定义**：`agents.list()` 中 `status === 'running'`、且没有停在人工等待的会话算忙。`approval/request`、`user-questions/request` 是 waterfall；用 `try/finally` 计数包住 `next()`，同一个会话可并发多个等待。`ignoreHumanWaits` 和 `considerJobs` 控制这两类是否计入。
- **后台任务**：`jobs.events.subscribe({ owners: 'all' })` 只报告订阅之后的**变化**，不能发现插件启用前就在跑的任务；所以每个 tick 还从 `jobs.list()`（无主任务）以及每个活会话的 `jobs.list(sessionId)` 重新收集 running/stopping 的 job。别删掉这段补种逻辑，它修过「刚启用就漏看后台任务」的漏洞。
- **单飞与竞态**：`tick()` 同一时间只跑一个；每次 `await`（查休眠是否开启、查键鼠空闲）之后必须调用 `stillReady()` 重新对账。等待期间来了新会话、新后台任务、用户取消了值守或倒计时，都必须让这次动作作废。测试里有对应的竞态回归，包括慢探测期间取消倒计时。
- **休眠开关**：只对 `action === 'hibernate'` 查注册表 `HibernateEnabled`。读到开启或读不到时都让 `shutdown.exe` 决定最终结果；只有明确读到关闭才拦下，且不消耗值守和倒计时。`action: none` 和非法动作也会被拦下。
- **失败记录**：休眠/关机会冻结发出命令的进程，非零退出不一定是失败。这类结果写进 `lastAction.exitNote` 和 `events.ndjson`，休眠动作的这类日志是 info 级，不会重复执行。`lock` 的失败仍按 error 记。`lastAction.trigger` 标出是 `armed` 还是 `timer`。
- **路由**：除 Host 的 `auth: 'required'` 外，handler 里还要求 owner peer。三个路由的 POST 都要求 `content-type: application/json`、`x-dsh-power-idle: 1`；arm 要布尔 `armed`，timer 要 `seconds` 为整数或 `null`；body 上限 4 KiB。禁用配置时路由仍然注册，方便按钮显示「已关闭」，但 POST 返回 409。
- **前端**：`sidebar.panellist.actions` 注册两行：`power-idle`（order 100）和 `power-idle-timer`（order 110）。定时入口点开弹窗前先调 `onDismiss()` 关掉 More 菜单，再通过模块内小 store 打开 `shell.overlay` 的 `power-idle-timer-dialog`（order 1000）。overlay 常驻注册、关闭时渲染 `null`。弹窗处理 loading / 表单 / 倒计时中 / 已到点 / 关闭 / 加载失败，支持 Esc、遮罩点击、Tab 焦点圈定和返回焦点。表单每秒只在本地按 `dueAt` 重算剩余时间，提交后使用接口返回的 snapshot；开始/取消请求未返回时禁止关闭弹窗，免得「按 Enter 后马上 Esc」悄悄留下一个真倒计时；POST 带 15 秒 AbortController 超时，超时后解除禁用并提示重开弹窗确认是否已生效，避免挂起的请求把弹窗锁死。倒计时进行中禁用“下班自动休眠”行，`armed` 生效时表单显示替换提示；到点文案按 `snapshot.reason` 区分忙、宽限期、键鼠活动、休眠关闭、非法动作、dry run。修改时间会从现在重新计时（文案已说明），表单底部是“返回倒计时”而不是“取消”。`aria-live` 只在开始/取消时口头确认一次，不播报每秒变化。样式只抄宿主 Modal 的几何和主题 token，不导入 Harness Client 包、不读写其它插件的 DOM。
- **诊断目录**：`DSH_PROFILE_DIR/plugin-data/dsh-power-idle/`；没有 profile 时退回 `~/.dsh/plugin-data/dsh-power-idle/`。`status.json` 是最后一次决策快照（含 `timer`），`events.ndjson` 只追加。

## 改完怎么验证

```powershell
npm test              # node:test；用假时钟和假电源工具，绝不执行真实 shutdown/rundll32
npm pack --dry-run    # 确认 lib/ 等运行时文件都在包里
node --check client.js
```

- 单测覆盖：配置规整、电源命令映射、注册表解析、人工等待计数、后台任务补种、事件计数、值守只执行一次、取消、演练、休眠开关阻塞、竞态、键鼠推迟、全自动模式、路由拒绝，以及倒计时校验/快照、到点后宽限期、任务或后台 job 推迟、键鼠推迟、取消竞态、两种意图互斥、自动模式、dryRun、休眠关闭、客户端三个槽注册和中英文标签。
- **不要在验证里把 `dryRun` 当摆设**：测试都注入假 `power`；真实电源命令只会在 `npm test` 之外由实际运行插件触发。
- 改完后的实机检查：重新组合插件，确认 `plugin-data/dsh-power-idle/status.json` 的 `reason` 变成 `activated` 且时间更新；侧边栏「更多」菜单应看到两行：「下班自动休眠（一次性）」和「定时自动休眠…」。点「定时自动休眠…」确认弹窗，设置一个较长倒计时，关闭后再打开菜单，确认那一行显示剩余时间；再次点开并取消。要验倒计时到点又不想真睡，临时把 profile 的 `dryRun: true` 配上，填 1 分钟、等状态文件出现 `timer.due: true` 和一条 dry-run 事件，然后取消倒计时并恢复配置。真实休眠/关机只在方便承担后果的机器上人工验收。
- 不要只靠单测声称界面正常：当前机器可用 Computer Use 看 DSH 窗口；没有界面证据时，报告里要写清只验证到「槽已注册 / 语法和单测通过」。

## 兼容性要盯的接口

升级 DSH 后先用 `cordis_inspect` 查实这版的服务/事件/槽位，不要凭旧记忆：

- Host：`ctx.get('agents').list()` 返回项的 `status`；事件 `agent/status`、`agent/disposed`、`approval/request`、`user-questions/request`（waterfall 必须转发 `next()`）；`jobs.events.subscribe({owners:'all'})` 和 `jobs.list(caller)`；`webServer.register({kind:'exact', auth:'required', ...})` 的 peer 结构（`peer.principal.kind === 'owner'`）；`ctx.inject(['webServer'], ...)` 和 `scope.effect`。
- Client：槽 `sidebar.panellist.actions` 的 props（是否有 `onDismiss`）；`shell.overlay` 无 owner props、常驻可挂；`ctx.locale.getLocale()` 返回的 `active`；`window.__ModuleLoader__` 的加载格式；CSS 变量如 `--dsw-alias-label-primary` 只是跟随主题的惯例，缺了会退回兜底色。
- 本插件不导出 `Config` schema，profile 配置的校验靠 DSH 允许任意 config；改配置格式时要同步 README 的表格和 `lib/config.js` 的 `DEFAULTS`。

## 发布流程

1. 改 `package.json` 的 `version`（功能变更 minor、修复 patch）。
2. `npm test`、`npm pack --dry-run` 全过；人读一遍 `npm pack` 的最终文件列表。
3. 提交并推送 `main`，打标签并推送：`git tag vX.Y.Z`、`git push origin main --tags`。
4. 在 GitHub 建 release 并附上 `npm pack` 生成的 `dsh-power-idle-X.Y.Z.tgz`。目前 npm 源上还没有这个包，README 也不写 npm 安装；真正发布 npm 后要同时改 README。
5. 本机已链接仓库的开发副本：拉取并重新组合插件即可生效；重装或换目录后到插件页重新添加本地目录。

CI（`.github/workflows/ci.yml`）在每次 push/PR 时跑 `npm test` 和 `npm pack --dry-run`；它验证的是假电源工具上的逻辑，不代替上面的真实动作人工验证。
