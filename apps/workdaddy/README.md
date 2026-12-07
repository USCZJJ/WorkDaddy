# @workdaddy/client —— WorkDaddy 客户端

WorkDaddy 是 WorkBuddy 桌面端的本地增强层：通过 CDP 连接 Electron renderer，
注入控制面板，并由一个只监听回环地址的本地 daemon 提供账号备份/切换、主题、
会话与更新能力。运行时是**纯 Node.js + 浏览器 JavaScript**，没有前端编译步骤。

## 当前状态（P2 过渡态，务必先读）

运行时源码仍在仓库根的 `scripts/` 和 `test/`，**尚未物理搬进本包的 `src/`**。
原因不是懒：仓库里有 162 个测试文件、23 个脚本以及 CI / Inno Setup / 四语言 README
引用 `scripts/` 路径，其中大量测试用 `fs.readFileSync('../scripts/daemon.js')`
做源码静态断言。一次性搬迁会让整套回归与 Windows 安装包构建同时失效。

P2 先把**包边界、包内验证入口、模块地图**建立起来，并提供
`test/paths.js` 作为统一路径解析的 groundwork；P5 逐个把测试与构建脚本
改走 `paths.source()` 后再物理搬迁。

本目录现在是真实可用的入口（`npm run verify`），不是空壳，也不是第二份源码。

## 模块地图（实际位置）

| 分组 | 位置 | 说明 |
|---|---|---|
| 本地服务 / CDP | `scripts/daemon.js`（约 1.5 万行）、`scripts/lib.js`、`scripts/profiles.js` | HTTP API、账号文件解析、profile 能力开关 |
| 注入 UI | `scripts/inject.js`（约 2 万行）、`scripts/theme-patches.js`、`scripts/toast-*.js` | 面板 DOM / CSS、主题补丁、内联 i18n |
| 进程生命周期 | `scripts/win-launcher.js`、`scripts/watchdog.js`、`scripts/launcher.cmd`、`scripts/launcher-hidden.vbs` | Windows 启动、守护、无黑窗派生 |
| 更新 | `scripts/apply-update.ps1` / `.vbs` / `.sh`、`scripts/windows-process-boundary.ps1` | 静默更新、备份回滚、进程边界校验 |
| 打包 | `scripts/build-win-release.ps1`、`scripts/build-win-zip.sh`、`scripts/build-win-installer.ps1`、`scripts/build-mac-dmg.sh`、`scripts/build-linux-deb.sh`、`scripts/win/workdaddy.iss` | 三平台产物与 Inno Setup |
| 自动化 | `scripts/automation*.js` | 任务模型、校验、分发；共享镜像在 `packages/contracts/vendor/automation/` |
| 内置资产 | `scripts/builtin/`、`scripts/builtin-overrides/`、`scripts/assets/` | 主题、壁纸、内置任务包 |
| 回归测试 | `test/*.test.js`（187+） | 多数为源码静态断言 + 少量集成测试 |

## 命令

```bash
cd apps/workdaddy
npm run check     # 四个核心 JS 语法检查
npm test          # 全量客户端测试
npm run verify    # 两者一起
```

Windows 打包与安装包校验命令见 `docs/agents/legacy-agent-guide.md` 的
「Windows Packaging Runbook」，该文件保留了重构前的完整硬规则。

## 与另外两块的关系

- `services/distribution`：更新中心后端与部署配置，客户端只通过
  `UPDATE_BASE_URL` 访问它；**不得**直接读它的数据库或源文件。
- `packages/contracts`：版本比较、枚举、API spec 的唯一来源；
  客户端新增 profile / 资产类型先改那里。
- 根 `AGENTS.md`：整个仓库的入口规范与文档路由。
