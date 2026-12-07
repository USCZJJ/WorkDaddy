# 发布与部署规范（docs/agents/release.md）

适用：发版、上传资产、改后端 release 记录、动服务器部署。
真实拓扑以 `services/distribution/deploy/README.md` 为准。

## 版本号（不可协商）

- 自有版本统一 `1.0.x`；`1.2.x` 只是官方基线参考，不进入自有版本记录或 changelog。
- 发版前确认**三者一致**：
  1. 产物文件名（`WorkDaddy-Setup-<V>.exe` / `WorkDaddy-Portable-<V>.zip`）
  2. 包内 `scripts/daemon.js` 的 `DAEMON_VERSION`（同时递增 `DAEMON_BUILD_ID`）
  3. 更新中心 `latestVersion`
- `node tools/verify-governance.js --release <V>` 会向线上 `latest` 接口做一次比对。

## 自动更新资产（2026-11-30 起）

Windows 运行时更新固定下载 **portable ZIP**，`Setup.exe` 仅作历史发布兜底。
原因：Inno Setup 升级会沿用注册表 `InstallLocation`，曾把新版装到
`E:\WorkDaddy\` 而非运行目录，导致 16:15 静默更新失败（见 ADR-0006）。
`apply-update.ps1` 的 zip 分支会去掉 `WorkDaddy.portable` 标记、
补回安装版卸载程序，并做磁盘版本 / API 版本 / 目录一致三重校验；
状态由 `update-journal.json` 落盘，前端只读它。

**自举限制**：旧版更新器仍固定选 Setup.exe，服务端发新版不会改变旧客户端行为。
必须先手动安装（或热修复）一次含新逻辑的版本，之后一键更新才真正生效。

## 当前发布链路的现状（P4 之前的过渡态）

构建（CI `build-win.yml`）、发布（临时 `.tmp/publish-*.ps1`）、部署（服务器手动
`docker compose`）是**三段割裂**的：

- CI 只构建验证 + 挂 GitHub Release，**不发布到自建更新中心**。
  GitHub Release 只是产物归档，客户端不读它。
- 真正的发布是：上传 Setup/Portable 到资产卷 + 写 SQLite release 记录。
  因此 1.0.5～1.0.9 期间后端镜像一直没重建，这是正常的，不是漏部署。
- 临时发布脚本用完即删，禁止入库；P4 目标是把它们收进 `tools/release-cli/`，
  做到「一个 tag → 构建 → 发布 → 部署」可复现。

## 发布检查清单

1. 产物 hash 与 release 记录里的 `sha256` 一致。
2. `latest/download` 固定别名返回的是新版本（`Content-Disposition` 文件名可验证）。
3. 用旧版本号请求 `latest` 应返回 `hasUpdate:true`；用新版本号应返回 `false`。
4. `notes` 用 UTF-8 base64 传递，避免中文乱码。
5. 确认 `PUBLIC_BASE_URL` 与客户端 `UPDATE_BASE_URL` 同源。
6. 服务器 `backend/assets/` 与容器内 `/app/assets/releases/` 不是一回事，
   不要以宿主机目录有没有新包作为发布成功判据。

## 部署红线

- 不擅自 push、不直接改 `main`；不在发布过程中顺手更新本机安装。
- 服务器代码变更后必须重建镜像；仅上传资产时不要重建。
- **P2 推送前**：服务器仍是 `context: ..` + `dockerfile: backend/Dockerfile`，
  本地已迁到 `services/distribution/deploy/`。先对齐 compose 路径，
  否则 `git pull && up --build` 会直接失败。
