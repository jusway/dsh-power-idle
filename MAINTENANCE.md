# 维护说明

给改这个插件的人。用户怎么装、怎么用看 [README.md](./README.md)；文件放哪看 [INDEX.md](./INDEX.md)；协作约定看 [AGENTS.md](./AGENTS.md)。

## 运行环境与形态

- 目标：DSH Desktop **0.3.x**，在 **0.3.0-rc.2** 上开发验证；`engines.dsh` 是 `^0.3.0-rc.2`。仅支持 Windows。
- 仓库根目录就是插件本体，没有构建步骤、没有 npm 依赖，Host 只导入 `node:` 内置模块和自己的 `lib/`。
- 本机开发时，DSH profile 的依赖链接直接指向本仓库根目录。改完 Host 文件后，在插件页禁用再启用（或 `plugin_manager` 对该行 `set_plugin` 并保持启用）触发重新组合；改 `client.js` 后要刷新页面。不要手工改 profile 的 `package.json` 来换链接。

## Host 代码地图

| 文件 | 职责 |
| --- | --- |
| `index.js` | 只做 Cordis 接线：注册路由、监听事件、订阅 jobs、定时调用 `tick`、卸载清理 |
| `lib/controller.js` | 状态与决策核心：谁在忙、值守、宽限期、阻塞条件、只执行一次的动作 |
| `lib/config.js` | 默认值与配置规整；把时长换算成毫秒 |
| `lib/power.js` | Windows 电源命令映射、休眠是否开启、键鼠最后输入时间 |
| `lib/routes.js` | 两个 HTTP 路由和鉴权检查 |
| `lib/diagnostics.js` | `status.json` / `events.ndjson` 写入；只写失败不抛错 |
| `client.js` | 一个独立浏览器模块：侧边栏「更多」菜单里的一行，显示状态并调用两个路由 |

## 关键行为和不能踩坏的地方

- **一次值守只动一次**：`perform()` 在真正调用电源命令**之前**就把 `armed` 改为 `false`，所以唤醒后不会再睡。值守状态只在 Host 内存里，重载插件或重启 DSH 会清掉。`dryRun` 不消耗值守；`requireArm: false` 时，只要会话进入过 `running` 就自动上膛。
- **忙的定义**：`agents.list()` 中 `status === 'running'`、且没有停在人工等待的会话算忙。`approval/request`、`user-questions/request` 是 waterfall；用 `try/finally` 计数包住 `next()`，同一个会话可并发多个等待。`ignoreHumanWaits` 和 `considerJobs` 控制这两类是否计入。
- **后台任务**：`jobs.events.subscribe({ owners: 'all' })` 只报告订阅之后的**变化**，不能发现插件启用前就在跑的任务；所以每个 tick 还从 `jobs.list()`（无主任务）以及每个活会话的 `jobs.list(sessionId)` 重新收集 running/stopping 的 job。别删掉这段补种逻辑，它修过「刚启用就漏看后台任务」的漏洞。
- **单飞与竞态**：`tick()` 同一时间只跑一个；每次 `await`（查休眠是否开启、查键鼠空闲）之后必须调用 `stillReady()` 重新对账。等待期间来了新会话、新后台任务或用户取消了值守，都必须让这次动作作废。测试里有两条专门的竞态回归。
- **休眠开关**：只对 `action === 'hibernate'` 查注册表 `HibernateEnabled`。读到开启或读不到时都让 `shutdown.exe` 决定最终结果；只有明确读到关闭才拦下，且不消耗值守。`action: none` 和非法动作也会被拦下。
- **失败记录**：休眠/关机会冻结发出命令的进程，非零退出不一定是失败。这类结果写进 `lastAction.exitNote` 和 `events.ndjson`，休眠动作的这类日志是 info 级，不会重复执行。`lock` 的失败仍按 error 记。
- **路由**：除 Host 的 `auth: 'required'` 外，handler 里还要求 owner peer。POST 还要求 `content-type: application/json`、`x-dsh-power-idle: 1` 和布尔型 `armed`；body 上限 4 KiB。禁用配置时路由仍然注册，方便按钮显示「已关闭」，但 POST 返回 409。
- **前端**：只注册 `sidebar.panellist.actions` 槽的 `power-idle` 行（`order: 100`），用户点完调用 `onDismiss` 关闭菜单。状态在组件挂载时取一次，不在菜单开着时轮询；重新打开菜单会再取一次。中英文文案在 `client.js` 顶部的 `TEXT` 和 `locale/` 的 meta 里，改文案两边都要看。客户端代码保持单文件自包含，浏览器模块表只提供 `react` 等宿主模块。
- **诊断目录**：`DSH_PROFILE_DIR/plugin-data/dsh-power-idle/`；没有 profile 时退回 `~/.dsh/plugin-data/dsh-power-idle/`。`status.json` 是最后一次决策快照，`events.ndjson` 只追加。

## 改完怎么验证

```powershell
npm test              # node:test；用假时钟和假电源工具，绝不执行真实 shutdown/rundll32
npm pack --dry-run    # 确认 lib/ 等运行时文件都在包里
node --check client.js
```

- 单测覆盖：配置规整、电源命令映射、注册表解析、人工等待计数、后台任务补种、事件计数、值守只执行一次、取消、演练、休眠开关阻塞、两个竞态、键鼠推迟、全自动模式、各种路由拒绝、客户端槽注册与中英文标签。
- **不要在验证里把 `dryRun` 当摆设**：测试都注入假 `power`；真实电源命令只会在 `npm test` 之外由实际运行插件触发。
- 改完后的实机检查：重新组合插件，确认 `<profile>/plugin-data/dsh-power-idle/status.json` 的 `reason` 变成 `activated` 且时间更新；打开侧边栏「更多」菜单，应能看到「下班自动休眠（一次性）」一行。要验「点击后进入值守」又不想真睡，把 profile 配置临时改为 `dryRun: true`，点一下确认状态变成 `armed: true`，验完取消值守并恢复配置。
- 真实休眠/关机只在方便承担后果的机器上人工验收；它属于操作系统级动作，自动化测试不会覆盖真实执行。别把单测通过说成已经实测过休眠。

## 兼容性要盯的接口

升级 DSH 后先用 `cordis_inspect` 查实这版的服务/事件/槽位，不要凭旧记忆：

- Host：`ctx.get('agents').list()` 返回项的 `status`；事件 `agent/status`、`agent/disposed`、`approval/request`、`user-questions/request`（waterfall 必须转发 `next()`）；`jobs.events.subscribe({owners:'all'})` 和 `jobs.list(caller)`；`webServer.register({kind:'exact', auth:'required', ...})` 的 peer 结构（`peer.principal.kind === 'owner'`）；`ctx.inject(['webServer'], ...)` 和 `scope.effect`。
- Client：槽 `sidebar.panellist.actions` 的 props（是否有 `onDismiss`）；`ctx.locale.getLocale()` 返回的 `active`；`window.__ModuleLoader__` 的加载格式；CSS 变量如 `--dsw-alias-label-primary` 只是跟随主题的惯例，缺了会退回透明/继承色。
- 本插件不导出 `Config` schema，profile 配置的校验靠 DSH 允许任意 config；改配置格式时要同步 README 的表格和 `lib/config.js` 的 `DEFAULTS`。

## 发布流程

1. 改 `package.json` 的 `version`（功能变更 minor、修复 patch）。
2. `npm test`、`npm pack --dry-run` 全过；人读一遍 `npm pack` 的最终文件列表。
3. 提交并推送 `main`，打标签并推送：`git tag vX.Y.Z`、`git push origin main --tags`。
4. 在 GitHub 建 release 并附上 `npm pack` 生成的 `dsh-power-idle-X.Y.Z.tgz`。目前 npm 源上还没有这个包，README 也不写 npm 安装；真正发布 npm 后要同时改 README。
5. 本机已链接仓库的开发副本：拉取并重新组合插件即可生效；重装或换目录后到插件页重新添加本地目录。

CI（`.github/workflows/ci.yml`）在每次 push/PR 时跑 `npm test` 和 `npm pack --dry-run`；它验证的是假电源工具上的逻辑，不代替上面的真实动作人工验证。
