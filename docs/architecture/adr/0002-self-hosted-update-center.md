# ADR-0002 自建更新中心，而非 GitHub Releases 直接分发

- 状态：Accepted
- 日期：2026-11-30
- 相关：公网更新源、固定下载别名、内网 GitLab 部署

## 背景

CI `build-win.yml` 打 tag 时会把 Setup/Portable 挂到 GitHub Release，
但客户端从不读 GitHub：版本查询走 `UPDATE_BASE_URL` 指向的自建服务，
且需要按 `profile` / `platform` / `arch` / `channel` 筛选、强制更新标记、
`sha256` 校验，以及一个**永远指向最新包**的稳定下载链接用于分享。
实测部署在一台内网 Windows 服务器上，经公网域名 + 非标端口暴露。

> 注：本 ADR 记录的是**内网发行线（`1.0.x`）**的分发决策。公开二开线（`1.2.x`）
> 默认更新源已改为 GitHub Releases，见 [ADR-0007](0007-public-fork-tag-version-line.md)；
> 自建中心仅在显式设置 `WORKDADDY_UPDATE_BASE_URL` 时启用。

## 决策

以自建服务 `services/distribution` 为唯一分发事实来源：

- `GET /api/v1/updates/latest`：按 profile/platform/arch/当前版本返回是否有更新；
  请求里的 `currentVersion` 是**客户端自报**，不是服务端常量。
- `GET /api/v1/updates/latest/download`：固定别名，始终重定向/流式返回最新资产，
  支持 Range、ETag、`Cache-Control: no-cache`。
- release 记录与资产文件成对存 SQLite + Docker 具名卷。
- GitHub Release 仅作为产物归档，**不是**客户端更新源。

## 备选方案

| 方案 | 为什么否掉 |
|---|---|
| 直接读 GitHub Releases API | 无法按 profile 分流、无强制更新与灰度、国内可达性差、链接随版本号变化 |
| 每次发布改客户端里的固定 URL | 老客户端永远指向旧包，分享链接会过期 |
| 静态文件服务器 + 手写 JSON | 缺少鉴权、hash 校验与 release 元数据，管理端容易写坏 |

## 后果

- 发布变成两段：「上传资产 + 写 release 记录」即可生效，**不需要重建后端镜像**
  （1.0.5～1.0.8 就是这么发的）；但后端代码变更后必须重建。
- `PUBLIC_BASE_URL`（服务端）与 `UPDATE_BASE_URL`（客户端）必须同源，否则
  origin 校验会让下载失败。
- 宿主机 `backend/assets/` 与容器内 `/app/assets/releases/` 不是同一份，
  排查时不能以宿主机目录为准。
- 当前只有 hash 校验，**无端到端签名**，是已知安全缺口。

## 何时重新评估

若需要签名验证、断点续传、差分更新或灰度发布，应在本服务内扩展，
而不是回到 GitHub Releases。
