# dsh-power-idle

给 **DeepSeek Harness（DSH）** 用的 Windows 电源插件：**点一下值守，等 DSH 把活干完，让电脑自动休眠。**

适合下班前把长任务交给 DSH 的场景：活还没干完时不会睡，活停下并且键鼠一段时间没动之后，只执行一次休眠。电脑被唤醒后不会马上又睡回去。

> 只支持 Windows。只想验证流程、不想真的让电脑休眠时，先看下面的 `dryRun` 配置。

## 安装

前提：Windows 电脑；DSH Desktop 0.3.x；默认动作还要求 Windows 已开启休眠（在命令提示符运行 `powercfg /a`，能看到「休眠」即可）。

1. 把仓库克隆到一个固定的目录（以后升级就放在这里）：

   ```powershell
   git clone https://github.com/jusway/dsh-power-idle.git "$env:USERPROFILE\dsh-plugins\dsh-power-idle"
   ```

2. 打开 DSH → 左侧栏 **插件** → **添加插件** → 把上一步目录的完整路径粘进去（例如 `C:\Users\你\dsh-plugins\dsh-power-idle`）→ 安装并启用。

3. 插件列表里出现 **空闲自动休眠** 就装好了。

当前还没有发布到 npm 的包，请从 GitHub 仓库安装。更新时在仓库目录执行 `git pull`，再到插件页把这个插件**禁用再启用**（或重启 DSH）即可。

## 使用

1. 打开 DSH 的侧边栏，在面板列表底部的 **更多（…）** 菜单里找到 **下班自动休眠（一次性）**。
2. 点一下：开始值守。再点一下：取消值守。菜单点完会自己关掉。
3. 满足下面所有条件后，电脑会执行你配置的动作（默认是休眠）：
   - DSH 里没有任何会话正在真正干活；
   - 没有后台任务在运行（`run_in_background` 起的也算）；
   - 键盘和鼠标已经有 120 秒没动；
   - 上面这些状态连续保持 5 分钟。
4. 动作执行后，值守自动结束。电脑被唤醒后按钮是关着的，需要再点一次才会开始下一轮。

按钮文字会随状态变化；鼠标停在按钮上（或读屏）还能看到当前是在等你回复、在跑任务，还是已经空闲了多久。中途又有新任务或键鼠动了，倒计时会从头算。

**不会算作「正在干活」的情况（故意这样设计）：**

- 会话停在**等你批准**或**等你回答问题**的时候。夜里没人能回答，如果这也算忙，电脑就永远睡不着了。
- 你手动触发的 `/compact`（压缩上下文）期间，DSH 报告的也是空闲状态；所以 `graceSeconds` 要留得比压缩时间长一些。

## 配置（可选）

默认配置够用；需要改时编辑 DSH 桌面配置里的 `cordis.patch.yml`（这台电脑在 `C:\Users\<你>\.dsh\profiles\desktop\cordis.patch.yml`），在末尾加上 `power-idle` 这一项：

```yaml
- id: power-idle
  config:
    action: hibernate     # hibernate 休眠 / sleep 睡眠 / shutdown 关机 / lock 锁屏 / none 只记录
    graceSeconds: 300     # 全部空闲后再等多少秒才动手
    dryRun: false         # true = 只记录“本来要做什么”，不真的动手
```

保存后，到插件页把「空闲自动休眠」**禁用再启用**（或重启 DSH）。注意：profile 里的同名 `- id: power-idle` 块是**整份**配置，不是逐项合并；没写的字段仍使用下表默认值。按钮上统一写「休眠」，真正执行的动作由 `action` 决定。

| 配置项 | 默认值 | 作用 |
| --- | --- | --- |
| `enabled` | `true` | 总开关。`false` 时按钮显示已关闭，也不再倒计时 |
| `action` | `hibernate` | `hibernate` 休眠 / `sleep` 睡眠 / `shutdown` 关机 / `lock` 锁屏 / `none` 只记录。`shutdown` 会强制关闭程序，可能丢失没保存的内容；`sleep` 在开了休眠的 Windows 上可能变成休眠 |
| `graceSeconds` | `300` | 没有会话或后台任务在干活的安静时间要连续保持多久才动手 |
| `dryRun` | `false` | `true` 时只写日志和状态，绝不执行电源动作；适合先演练 |
| `requireArm` | `true` | `true` 必须像上面那样点一下才值守；`false` 不用点，任何会话跑过之后全自动 |
| `ignoreHumanWaits` | `true` | `true` 时等你批准或等你回答的会话不算在忙；`false` 时算在忙 |
| `considerJobs` | `true` | `true` 时后台任务算在忙 |
| `requireActivity` | `true` | 仅自动模式：DSH 这次启动后至少要有一个会话跑过，才允许动手 |
| `requireUserAway` | `true` | `true` 时键鼠还在动就推迟；`false` 时不管键鼠 |
| `awaySeconds` | `120` | 键鼠必须连续多少秒没动 |
| `tickSeconds` | `5` | 每隔多少秒检查一次状态 |

## 出了问题看哪里

在 `C:\Users\<你>\.dsh\plugin-data\dsh-power-idle\`：

- `status.json`：当前是否在值守、在等什么、还差多久动手（看 `reason`、`armed`、`idleSeconds` 等字段）。
- `events.ndjson`：每一轮值守、推迟、动手和失败的历史记录。

注意：命令发出后机器马上休眠/关机，命令进程可能来不及正常退出，日志里会留下 `exitNote`；这不代表动作没执行。

## 已知限制

- 只看 DSH。别的程序里的编译、下载、Windows 更新不算忙，不会拦住它。
- `hibernate` 动作发现 Windows 没开休眠时会拒绝执行并保持值守，不会偷偷改成关机或睡眠。
- DSH 升级后如果按钮消失或点了没反应，先确认插件是否还启用；自己解决不了时，把 DSH 版本、插件版本和 `status.json` 里的 `reason` 发给维护者。

## 卸载

在 DSH 的 **插件** 页面把这个插件禁用或移除。退出插件时正在值守的状态会一起清掉。想连运行记录一起删，再把 `C:\Users\<你>\.dsh\plugin-data\dsh-power-idle\` 删掉即可。

## 许可

MIT，见 [LICENSE](./LICENSE)。
