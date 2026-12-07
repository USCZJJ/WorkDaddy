# WorkDaddy Agent Guide

> 仓库唯一入口规范。先读本文件，再按任务跳到对应子文档。
> 完整历史规则保留在 `docs/agents/legacy-agent-guide.md`，本文件不重复细则。

## 这是什么

WorkDaddy 是 WorkBuddy 桌面端的本地增强层：CDP 注入控制面板 + 只监听回环的
本地 daemon + 一个自建更新/插件分发服务。运行时是纯 Node.js 与浏览器 JS，
没有前端编译步骤。

## 目录地图（三块）

| 块 | 路径 | 职责 |
|---|---|---|
| ① 客户端 | `apps/workdaddy/`（包边界与验证入口）<br>`scripts/`、`test/`（**运行时源码，暂未迁入**） | 注入 UI、daemon、进程生命周期、三平台打包、回归测试 |
| ② 后端与部署 | `services/distribution/` | 更新中心 API、SQLite 存储、管理接口；`deploy/` 放 Dockerfile、compose、`.env.example`、实机 runbook |
| ③ 规范层 | 根 `AGENTS.md`（入口）、`apps/workdaddy/AGENTS.md`、`services/distribution/AGENTS.md`、`packages/contracts/AGENTS.md`、`docs/agents/`（分层规范）、`docs/architecture/adr/`（决策记录） | 项目结构、硬规则、就近规范、历史完整指南 |
| 共享契约 | `packages/contracts/` | 版本比较、枚举常量、OpenAPI、JSON Schema、自动化校验器只读镜像 |
| 其它 | `examples/`、`schemas/`、`tools/`、`.github/workflows/`、`docs/`、`release/` | 示例、schema、同步与治理脚本、CI、产品文档、构建产物（不入库） |

## 依赖方向（单向，不可反转）

```
apps/workdaddy ──┐
                 ├──> packages/contracts
services/distribution ─┘
```

服务端不得 `require` 客户端 `scripts/`；客户端不得读服务端数据库或源码。
`packages/contracts/vendor/automation/` 是过渡镜像，由
`test/contracts-sync.test.js` 逐字节校验，改原件后跑 `node tools/sync-contracts-vendor.js`。

## 不可协商的硬规则

1. 不修改 WorkBuddy 官方安装、签名或 `app.asar`；只通过 CDP 与本地文件工作。
2. 不记录/上传 token、cookie、账号备份、会话正文、模型 API Key、截图或用户文件。
3. 本地 API 只绑 `127.0.0.1`；请求体与文件路径先校验。
4. 改动进入长驻进程的代码时，递增 `DAEMON_VERSION` 与 `DAEMON_BUILD_ID`。
5. 发版前确认：包文件名、包内 `DAEMON_VERSION`、后端 `latestVersion` 三者一致。
6. 自有版本统一 `1.0.x`；`1.2.x` 只是官方基线参考，不进入自有版本记录或 changelog。
7. `PUBLIC_BASE_URL`（服务端）与 `UPDATE_BASE_URL`（客户端）必须同源。
8. 临时脚本、排查截图、安装包与诊断日志不入库；工作区根的误装产物已归档在
   `E:\WorkDaddy\_archive\misinstalled-1.0.7\`，不要再当作源码。
9. 不擅自 push、不直接改 `main`；工作区里还有 1.0.7 之后的一批未提交改动，
   基线清单见 `E:\WorkDaddy\_archive\BASELINE-2026-11-30.md`。
10. Startup on login has exactly one source of truth: 登录自启动只认 HKCU
    `Software\Microsoft\Windows\CurrentVersion\Run` 下以 `PROFILE.appName` 命名的
    `"<WINDIR>\System32\wscript.exe" //nologo "<scripts>/launcher-hidden.vbs"`；
    installer `[Tasks] autostart`、About 页开关（`/api/autostart`）、
    `install-win.ps1 -AutoStart` 与卸载清理都读写同一个值。
    Never register a free-standing scheduled task，也不要用 `cmd.exe` 作启动入口
    （交互式 cmd 会弹常驻控制台窗口）。静默升级必须保留用户既有选择，
    目标路径取运行目录 `__dirname`，不取注册表 `InstallLocation`。
11. Windows 产物文件名模板（打包脚本约定；当前 1.0.x 实际只发布 workbuddy-cn 两件）：
    `WorkDaddy-Setup-<VERSION>.exe`、`WorkDaddy-AI-Setup-<VERSION>.exe`、
    `WorkDaddy-Portable-<VERSION>.zip`、`WorkDaddy-AI-Portable-<VERSION>.zip`；`*-win64.zip` 仅作暂存。
12. 规范由 `tools/verify-governance.js` 可执行校验，CI 在 push / PR 阻断；
    改目录结构、版本常量或依赖方向后，本地先跑一次再提交。

## 按任务读哪份文档

| 任务 | 读 |
|---|---|
| 改注入 UI / 主题 / daemon / 账号逻辑 | `apps/workdaddy/AGENTS.md`、`apps/workdaddy/README.md`（模块地图）、`docs/agents/ui.md` |
| Windows / macOS 打包、安装包校验 | `docs/agents/legacy-agent-guide.md` 的 Packaging Runbook |
| 后端 API、发布流程 | `services/distribution/AGENTS.md`、`services/distribution/README.md`、`docs/agents/release.md` |
| 安全、剪贴板、更新目录 | `docs/agents/security.md` |
| 跑测试、判断回归归属 | `docs/agents/testing.md` |
| 契约变更 | `packages/contracts/AGENTS.md`、`packages/contracts/spec/openapi.yaml` |
| 「为什么这样设计」 | `docs/architecture/adr/README.md` |
| 服务器部署、环境变量、备份回滚 | `services/distribution/deploy/README.md`（**真实拓扑以它为准**） |
| 版本号、profile、资产类型、API 形状 | `packages/contracts/README.md` 与 `spec/openapi.yaml` |
| 结构重构进度与回滚 | `E:\WorkDaddy\_archive\BASELINE-2026-11-30.md` |

## 常用命令

```bash
cd apps/workdaddy && npm run verify          # 客户端语法检查 + 全量测试
node --test services/distribution/test/*.test.js
node tools/sync-contracts-vendor.js          # 改了 scripts/automation* 后同步镜像
node tools/verify-governance.js              # 治理红线自检（CI 同款）
node tools/verify-governance.js --release 1.0.11  # 与线上 latestVersion 比对
docker build -f services/distribution/deploy/Dockerfile -t workdaddy-distribution:local .
```

## 当前过渡态（P2 后，别误判）

- `scripts/` 与 `test/` **仍在仓库根**：162 个测试与构建脚本写死了该路径，
  物理搬迁连同路径解析改造留到 P5（`test/paths.js` 是统一入口）；
  `apps/workdaddy` 目前是包边界与验证入口。
- 后端已迁到 `services/distribution` 且不再依赖客户端源码；镜像布局做过静态验证，
  Docker daemon 当时未运行，未做真实 `docker build` 实测。
- P3 已完成：分层就近规范、ADR、治理脚本与 CI 红线均已入仓（未提交）。
- 一键更新链路已随 1.0.9 发布（portable 资产 + `update-journal.json` + 四阶段状态栏）；
  线上 1.0.8 及更早、本机 1.0.7 仍跑旧更新器，无法靠一次 OTA 自举，
  必须先手动安装或热修复一次含新逻辑的版本。详见 `docs/architecture/adr/0006-silent-update-install-dir.md`。
- 发布 CLI 尚未入仓（P4）；`scripts/` 与 `test/` 的物理搬迁留到 P5。
- 根 `AGENTS.md` 目标 ≤120 行（原方案 ≤80 行；11 条硬规则含必须保留的
  自启动英文契约原文，压到 80 行会丢规则）。
