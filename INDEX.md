# 项目索引

**dsh-power-idle** 是 DeepSeek Harness 的同名正式插件仓库：Windows 上，DSH 没有真正在干的工作并且键鼠安静一段时间后，按侧边栏「更多」菜单里的一次性值守或一次性倒计时，休眠 / 睡眠 / 关机 / 锁屏。仓库根目录就是插件本体，无构建步骤。

## 查什么看哪里

| 想知道 | 看 |
| --- | --- |
| 怎么装、怎么用、配置项、排错、卸载、限制 | [README.md](./README.md) |
| 改代码、内部约定、自测、适配 DSH 升级、发布流程 | [MAINTENANCE.md](./MAINTENANCE.md) |
| 协作规则（不可随意修改） | [AGENTS.md](./AGENTS.md) |
| CI 怎么跑 | [.github/workflows/ci.yml](./.github/workflows/ci.yml) |

## 目录

| 路径 | 作用 |
| --- | --- |
| `index.js` | Cordis Host 入口：注册路由、事件、jobs 订阅和定时器 |
| `lib/controller.js` | 状态与决策核心（忙判定、值守、宽限期、只执行一次的动作） |
| `lib/config.js` | 默认配置与规整 |
| `lib/countdown.js` | 一次性倒计时的校验、截止时间与状态快照 |
| `lib/power.js` | Windows 电源命令、休眠开关、键鼠最后输入探测 |
| `lib/routes.js` | `/dsh-power-idle/status` 与 `/dsh-power-idle/arm` 两个受鉴权路由 |
| `lib/diagnostics.js` | `status.json` / `events.ndjson` 写入 |
| `client.js` | 浏览器半边：侧边栏「更多」菜单里的值守行、定时行和倒计时弹窗 |
| `cordis.patch.yml` | 把 `power-idle` 这一行插进 DSH 的 bundle 补丁 |
| `package.json` | 插件清单（名称、版本、导出、`dsh.client`、引擎范围） |
| `locale/` | 插件面板的中英文标题与说明 |
| `icon.svg` | 插件图标 |
| `test/` | `node:test` 测试；`helpers.mjs` 是假时钟、假电源和假 Cordis 夹具 |
| `.github/workflows/ci.yml` | push / PR 时跑测试和打包检查 |
| `README.md` | 用户文档（只写使用） |
| `MAINTENANCE.md` | 维护者文档 |
| `INDEX.md` | 本文件 |
| `AGENTS.md` | 通用协作规则 |
| `LICENSE` | MIT 许可 |
