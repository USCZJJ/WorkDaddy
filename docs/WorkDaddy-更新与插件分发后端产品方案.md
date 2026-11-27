# WorkDaddy 更新与插件分发后端产品方案

> 文档状态：方案评审稿
> 编制日期：2026-11-26
> 适用产品：WorkDaddy、WorkDaddy AI、CodeDaddy CN、CodeDaddy

## 1. 方案摘要

建议建设一个独立的 **WorkDaddy 更新与插件分发中心**，以 HTTPS API 提供更新元数据、安装包下载和自动化任务包目录。更新中心只发布项目方自行维护、审核并主动发布的版本，不自动同步、转发或展示上游官方版本。发布端通过 GitHub Actions、CLI 或 API 操作，不建设管理前端。桌面客户端按周期主动轮询，服务器不尝试穿透用户网络反向连接客户端。

后端不部署现有 `scripts/daemon.js`。该 daemon 依赖本机 WorkBuddy/CodeBuddy、CDP、用户目录和本地文件，是桌面端组件，不适合作为云端服务。

**MVP 插件边界：**“插件”指当前 WorkDaddy 自动化任务 JSON 包（`workdaddy.automation-package`），不是 JavaScript 插件。服务端只做校验、索引和分发，不执行任务。插件导入后默认停用，不覆盖本地同 ID 任务。任意脚本远程执行不在本期范围内。

| 层 | MVP 建议 | 后续扩展 |
| --- | --- | --- |
| API | Node.js 22 + Fastify 或轻量 HTTP 框架 | 独立下载/统计服务 |
| 元数据 | SQLite | PostgreSQL |
| 安装包存储 | 持久化本地卷 | OSS/S3/COS + CDN |
| HTTPS/入口 | Caddy 或 Nginx | CDN/WAF |
| 部署 | Docker Compose | 云容器/Kubernetes |
| 发布 | GitHub Actions、CLI、HTTP API | 审批与灰度发布 |
| 客户端通知 | 轮询 + ETag | 在线提示用 SSE/WebSocket |

## 2. 建设背景与当前状态

当前项目已有更新和自动化任务分发基础，但发现源主要依赖公开代码托管平台：

- `scripts/daemon.js` 以 GitHub Releases 为首选、Gitee 为降级源；客户端会按 profile、平台和安装包类型选择资产，并校验 SHA-256。
- Windows Portable 当前不走自动安装更新链路；Linux 当前提示需自行安装新版 DEB。
- `scripts/automation-discovery.js` 搜索带有 `WorkDaddyAutomationRepository` 标记的 GitHub/Gitee 仓库并扫描 `tasks/`。
- `scripts/automation-packages.js` 已支持任务包格式、版本、能力、输入和兼容性检查。
- 当前发现缓存约 10 分钟；公开任务导入后保持停用，同 ID 的本地任务不会被远程内容直接覆盖。

自建服务带来的主要能力：集中管理版本/profile/渠道；可撤回错误发布；控制官方插件目录和兼容性；拥有发布审计；让客户端只接收项目方主动发布的内容。首发客户端直接接入自建更新中心，GitHub/Gitee 不作为应用官方版本的更新源或降级源；服务器不可用时客户端保持当前版本，不自动切换到上游官方版本。

## 3. 产品目标与边界

### 3.1 目标

1. 通过稳定的 HTTPS 地址提供版本清单、安装包和自动化任务包。
2. 维护者不用管理网页也能完成校验、发布、撤回和审计。
3. 更新结果可按 profile、系统、架构、渠道和客户端版本过滤。
4. 保持客户端本地 SHA-256 校验与现有安装流程。
5. 服务端不接触用户账号资料、登录态、会话内容或模型密钥。

### 3.2 本期不做

- 不做管理后台前端、用户注册、计费或多租户 SaaS。
- 不在服务器执行自动化任务，也不接受账号备份、Token、Cookie、会话或 API Key。
- 不远程控制桌面、不做客户端反向连接。
- 不从上游官方源自动同步、转发或展示应用版本；只有项目方主动发布的版本才对客户端可见。
- 不下发或运行任意 JavaScript、二进制插件。
- 不改变本地账号、会话和自动化任务执行逻辑。
- 不将 SSE/WebSocket 作为更新可靠性的前提。

### 3.3 “推送”定义

桌面客户端通常在用户内网、休眠或离线，服务器无法可靠地直接连入。因此 MVP 的“推送”是**客户端轮询发现更新后显示提示/同步目录**。可选实时通道只用于唤醒在线客户端去拉取正式元数据，不能替代轮询、HTTPS 和摘要校验。

## 4. 用户与核心流程

| 角色 | 工作 | 入口 |
| --- | --- | --- |
| 发布维护者 | 发布桌面版本、说明、撤回版本 | CI 或 CLI |
| 插件维护者 | 校验并发布任务包 | CLI 或 API |
| 运维人员 | 部署、密钥、备份、监控 | SSH/Docker |
| 桌面客户端 | 查询版本和目录、下载资产 | 公共 HTTPS API |
| 终端用户 | 查看更新、发现并手动导入任务 | 现有客户端 UI |

### 更新发布流程

1. CI 构建各 profile、操作系统和架构的资产，运行已有测试。
2. 生成 manifest，记录版本、文件名、类型、大小和 SHA-256。
3. 上传到服务端草稿，服务端自行复算摘要并校验命名及适用范围。
4. 发布到 `stable` 或 `beta` 渠道。
5. 客户端轮询到新版本后复用当前下载、校验和安装状态机。

### 任务包发布流程

1. 维护者提交符合当前 package schema 的 JSON。
2. CI/API 校验 schema、版本、大小、兼容性和能力影响。
3. 发布后进入目录；客户端按当前 runtime 过滤兼容性。
4. 用户手动导入，任务保持停用；已有任务只显示可更新，不静默替换。

### 错误版本撤回

撤回后目录不再返回该版本，资产下载接口应检查撤回状态并返回 410。已经安装或导入的本地内容不被远程删除。回滚优先发布更高修复版本，不自动让客户端降级。

## 5. 架构

```text
WorkDaddy 客户端 --HTTPS 轮询--> 反向代理/TLS --> Distribution API
                                                    |          |
                                                    +----------> SQLite 元数据
                                                    +----------> 持久化资产卷
GitHub Actions / CLI --带权限管理 API--------------->+
```

- 单独使用更新域名，例如 `updates.example.com`，不与本地 daemon 端口混用。
- 公共客户端 API 只需 HTTPS；管理 API 需要 scope 受限的发布凭证。
- API 直接流式下载适合作为 MVP；资产增长后切换到对象存储短期签名 URL 和 CDN。
- GitHub/Gitee 不作为应用官方版本的降级源。自建服务不可用时，客户端不提供新版本，继续使用当前已安装版本；如未来保留社区插件发现，也必须与官方应用更新源和官方插件目录分开显示。

## 6. 更新产品设计

### 6.1 版本和资产

发布记录字段：`product`、`profile`、`version`、`baseOfficialVersion`、`channel`、`status`、`notes`、`mandatory`、`minSupportedVersion`、`rolloutPercent`、创建者和时间。

profile 至少覆盖：`workbuddy-cn`、`workbuddy-ai`、`codebuddy-cn`、`codebuddy-intl`。渠道：`stable`、`beta`，`nightly` 可延后。状态：`draft`、`validated`、`staged`、`published`、`yanked`。

每个资产包含：

| 字段 | 含义 |
| --- | --- |
| `profile` | 目标产品 profile |
| `platform` / `arch` | `win32`、`darwin`、`linux` / `x64`、`arm64` |
| `type` | `setup`、`portable`、`dmg`、`deb` |
| `fileName` / `size` | 文件名和字节数 |
| `sha256` | 服务端计算的 64 位摘要 |
| `downloadUrl` | 后端下载 API 或短期签名 URL |
| `installMode` | `installer`、`portable`、`package-manager` |
| `minOs` | 可选的最低系统版本 |

资产命名沿用现有约定，如 `WorkDaddy-Setup-<version>.exe`、`WorkDaddy-Portable-<version>.zip`、`WorkDaddy-<version>.dmg`、`WorkDaddy_<version>_<arch>.deb`。CI 和服务器都要校验命名、profile、平台及架构对应关系。

### 6.1.1 项目版本与官方基线

项目方版本与上游官方版本是两套独立标识：

- `version`：项目方自己的发布版本，首发固定为 `1.0.0`，之后按 `1.0.1`、`1.1.0`、`2.0.0` 等语义版本递增。客户端只比较这个字段，不能拿官方版本号参与更新判断。
- `baseOfficialVersion`：本版本基于的上游官方版本，例如 `1.x.xx`。它只用于溯源、兼容性说明和发布记录，不能被当作项目方版本，也不能自动触发上游版本更新。
- 对用户的显示格式建议为：`WorkDaddy v1.0.0（基于官方 WorkDaddy v1.2.23）`。
- 安装包文件名只使用项目方版本，例如 `WorkDaddy-Setup-1.0.0.exe`；官方基线写入发布清单和更新说明，不放进客户端可比较的版本号。
- 每次发布必须填写 `baseOfficialVersion`，但更新中心只允许分发项目方主动上传并审核通过的安装包。

### 6.2 更新匹配与策略

1. `product/profile/platform/arch/channel` 完全匹配。
2. 只选已发布且客户端版本较旧的版本；排除撤回、阻止版本和不兼容系统。
3. 按资产类型匹配客户端能力，再选最高版本。
4. `mandatory` 默认为 false；不自动降级；服务端返回资产不代表客户端支持自动安装。
5. Linux 和 Windows Portable 可以返回可下载资产，但当前自动安装限制仍由客户端掌控。

### 6.3 更新响应示例

```json
{
  "ok": true,
  "profile": "workbuddy-cn",
  "platform": "win32",
  "arch": "x64",
  "channel": "stable",
  "currentVersion": "0.0.0",
  "latestVersion": "1.0.0",
  "baseOfficialVersion": "1.x.xx",
  "hasUpdate": true,
  "mandatory": false,
  "releaseId": "rel_01J...",
  "notes": "修复更新器和任务兼容性问题。",
  "assets": [
    {
      "id": "asset_01J...",
      "type": "setup",
      "fileName": "WorkDaddy-Setup-1.0.0.exe",
      "size": 73400320,
      "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      "downloadUrl": "https://updates.example.com/api/v1/updates/assets/asset_01J..."
    }
  ]
}
```

## 7. 插件目录设计

### 7.1 插件协议

MVP 仅接收当前 `workdaddy.automation-package` JSON。服务端复用或严格等价实现 `scripts/automation-packages.js` 与 `schemas/automation-package.v1.schema.json` 的校验规则，不执行任务、不接收二进制附件。单包上限沿用当前 1 MiB。

目录返回字段：`id`、`version`、`name`、`description`、`author`、`license`、`tags`、`requires`、`compatible`、`issues`、`capabilities`、`effects`、`origins`、`sha256`、`artifactUrl`、`releaseNotes`、`publishedAt`、`status`。

静态风险标签至少包括：

- `page-input`：点击、输入、清空、按键；
- `network` / `dynamic-origin`：联网或目标来源无法静态确定；
- `account-credentials`：可能使用账号凭据；
- `send-message`：发送消息或通知；
- `account-switch`：遍历或切换账号；
- `write-state`：写入任务状态。

标签是披露和审核信息，不是服务端执行安全保证。

### 7.2 版本与本地任务保护

- 插件 ID 使用命名空间；版本采用稳定三段式语义版本。
- 同一 `id + version` 不可覆盖；修复必须递增版本。
- 默认目录显示每个 ID 的最高兼容版本，保留历史版本查询。
- 撤回影响后续发现和下载，不删除本地已有任务。
- 同 ID 本地任务默认不覆盖；提示远端版本，用户确认后更新或另存。
- 远程导入任务初始 `enabled: false`；保留本地启用状态、输入值和运行日志。

### 7.3 官方与社区来源

建议先区分“官方精选目录”和当前 GitHub/Gitee 社区发现。自建目录可仅允许官方命名空间发布；社区搜索继续走现有 provider。后续若开放第三方发布，需要额外的发布者身份、审核和命名空间认领流程，不应直接开放匿名上传。

## 8. API 草案

统一前缀 `/api/v1`，时间使用 ISO 8601 UTC。公共 API 使用 ETag/条件请求，管理操作使用 `Idempotency-Key`。

### 公共接口

| 方法与路径 | 用途 |
| --- | --- |
| `GET /healthz` | 服务、数据库和存储健康状态，不暴露内部路径 |
| `GET /updates/latest` | 按 query 中 product/profile/platform/arch/channel/currentVersion 返回更新清单 |
| `GET, HEAD /updates/assets/:assetId` | 下载更新资产；支持 Range、ETag 和撤回检查 |
| `GET /plugins/catalog` | 按 profile/platform/arch/clientVersion/channel 分页查询目录 |
| `GET /plugins/:pluginId/:version` | 获取单个版本的元数据 |
| `GET /plugins/:pluginId/:version/artifact` | 下载原始任务 JSON |

### 管理接口

所有 `/admin` 接口需要 `Authorization: Bearer <publish-token>`，按 scope 授权：

| 方法与路径 | 用途 |
| --- | --- |
| `POST /admin/releases` | 创建发布草稿 |
| `PUT /admin/releases/:id` | 编辑草稿元数据 |
| `PUT /admin/releases/:id/assets/:assetId` | 上传资产 |
| `POST /admin/releases/:id/validate` | 完整性验证 |
| `POST /admin/releases/:id/publish` | 发布至渠道 |
| `POST /admin/releases/:id/yank` | 撤回版本 |
| `POST /admin/plugins/validate` | 预校验任务包 |
| `POST /admin/plugins/:pluginId/versions` | 建立插件版本草稿并上传包 |
| `POST /admin/plugins/:pluginId/:version/publish` | 发布插件版本 |
| `POST /admin/plugins/:pluginId/:version/yank` | 撤回插件版本 |
| `GET /admin/audit` | 查询审计记录 |

错误统一返回 `{ ok:false, error:{ code, message, requestId } }`，禁止回显 Token、文件绝对路径、数据库地址和上传内容。

## 9. 数据模型与发布生命周期

建议初期使用四类核心表：

| 表 | 核心字段 |
| --- | --- |
| `release` | id、product、profile、version、baseOfficialVersion、channel、status、notes、mandatory、rolloutPercent、createdBy、publishedAt、yankedAt |
| `release_asset` | id、releaseId、platform、arch、type、fileName、storageKey、sizeBytes、sha256、signature、status |
| `plugin_version` | pluginId、version、status、artifactKey、sizeBytes、sha256、metadata/requires/analysis JSON、releaseNotes、createdBy、publishedAt |
| `api_key` / `audit_log` | Key 哈希、scope、有效期/撤销；发布者、动作、资源、requestId、结果和时间 |

约束：发布版本使用 `product + profile + version + channel` 唯一键；插件版本使用 `pluginId + version` 唯一键。数据库仅保存管理 Key 哈希，不存明文。

```text
更新：draft -> uploaded -> validated -> staged -> published -> yanked
插件：draft -> validated -> published -> deprecated -> yanked
```

上传后服务端重新计算文件大小和 SHA-256，不能只相信发布者 manifest。发布命令可由薄 CLI 包装 API 完成，例如：

```bash
wd-distribution release create --manifest release.json
wd-distribution release upload --release rel_xxx --dir release/
wd-distribution release validate --release rel_xxx
wd-distribution release publish --release rel_xxx --channel stable
wd-distribution release yank --release rel_xxx
wd-distribution plugin validate ./tasks/example.json
wd-distribution plugin publish ./tasks/example.json
```

CLI 和发布 Token 不进入客户端安装包或 Git 仓库。

## 10. 客户端改造范围

### 更新源

在 `scripts/daemon.js` 增加可配置的 `WORKDADDY_UPDATE_BASE_URL`，将新 API 结果适配到现有 `updateState`。应用更新只允许访问自建更新中心；客户端不得再把 GitHub/Gitee 作为应用版本的备用来源。自建源超时、响应不合法或缺少 SHA-256 时，停止本次更新并保留当前版本，不自动切换到上游官方版本。尽量保持现有下载进度、哈希校验、临时文件处理和外部脚本安装流程。

### 插件源

在 `scripts/automation-discovery.js` 增加自建 provider；使用 ETag、分页和缓存，缓存键包含源、profile、平台和客户端版本。下载时再次检查 ID、版本和 SHA-256。官方插件目录只展示项目方主动发布的任务包。服务器故障时保留最近一次成功的目录并标记 stale，但不允许从其他来源补充官方目录；如未来保留社区 GitHub/Gitee provider，必须单独标注为社区来源，不得与项目方发布内容混在一起。

### 请求数据边界

客户端只发送 profile、平台、架构、当前版本和渠道，不发送设备唯一 ID。严禁发送账号 ID、Token、Cookie、会话标题/正文、任务输入值、API Key 或本地文件内容。公开接口日志不保存请求体全文。

### 现有能力兼容

| 平台形态 | 查询清单 | 自动安装状态 | 资产 |
| --- | --- | --- | --- |
| macOS | 支持 | 沿用现有链路 | DMG |
| Windows 安装版 | 支持 | 沿用现有链路 | Setup.exe |
| Windows Portable | 可查询 | 当前禁用 | ZIP |
| Linux | 可查询 | 当前禁用 | DEB |

自动化任务目录和导入按现有客户端能力提供。服务端只能声明可用资产，不能宣称客户端已具备自动安装能力。

## 11. 安全、隐私与运维

### 安全要求

- 全站 HTTPS；管理接口最小 scope、限流、过期和可撤销 Token。
- 上传文件名白名单、体积限制、请求超时、JSON 深度/字段限制、服务端生成 storage key，防路径穿越。
- 管理 Key 仅以哈希存储；发布、撤回、资产上传和密钥变更写审计。
- 下载使用 HTTPS + 服务端 SHA-256 + 客户端本地 SHA-256；公开规模发布前建议增加 Ed25519 签名和客户端内置公钥。
- 插件只解析和静态分析，不执行；不接收 JS 或二进制插件。
- 下载支持 `HEAD`、`Range`、`Content-Length`、`ETag`；公共元数据使用 ETag，目录缓存 5-10 分钟，按 IP/路由限流。

### 隐私禁止项

服务端不得接收或记录 WorkBuddy/CodeBuddy Token、Cookie、账号备份、会话 JSONL/正文、自动化任务输入、模型 API Key、屏幕截图或用户文件。只记录时间、路由、状态码、耗时、响应大小、profile/版本和 requestId。确需统计 IP 时应哈希并设置保留期限。

### MVP 部署建议

```text
/srv/workdaddy-distribution/
  compose.yml
  .env
  data/app.db
  data/assets/
  data/backups/
```

- Linux x86_64，建议起步 2 vCPU / 2 GB RAM；Docker Engine + Compose。
- Caddy/Nginx 对外提供 TLS，仅开放必要的 80/443；API 监听容器内端口。
- SQLite 和资产目录映射持久卷；密钥只经环境配置注入，不进入 Git 或镜像。
- 每日备份数据库和发布清单，资产与元数据保持一致性，至少保留 7 份；每周做恢复演练。
- 后续流量或资产增长再迁移 PostgreSQL + 对象存储 + CDN，不因早期预期复杂化 MVP。

监控 API/数据库健康、磁盘空间、下载成功率、4xx/5xx、上传校验失败、管理接口失败、发布/撤回事件。日志脱敏，拒绝记录 Authorization 和正文。

## 12. 分期与验收

### 阶段 0：协议冻结

输出 OpenAPI、更新清单 schema、插件目录 schema、资产命名矩阵和签名策略。首发客户端直接使用自建更新中心，不设计旧客户端迁移、过渡版本或旧源兼容流程。

### 阶段 1：后端 MVP

Node API + SQLite + 本地持久卷；公共更新清单/资产下载/插件目录/包下载；管理 API、发布校验、撤回、Key scope 和审计；Docker Compose、HTTPS、CLI 或 GitHub Actions 发布脚本。不做管理 UI、实时通知、灰度、多租户和任意脚本插件。

### 阶段 2：客户端接入

首发客户端直接配置自建更新中心地址，应用版本只访问该地址。支持 ETag/缓存；测试 SHA-256 与当前安装流程；远端任务保持停用且不覆盖本地任务。先覆盖 macOS 和 Windows 安装版，Portable/Linux 继续遵守当前自动安装限制。本期不考虑旧版本用户、旧源迁移或过渡版本。

### 阶段 3：强化

Ed25519 签名、stable/beta/nightly、灰度、对象存储/CDN、PostgreSQL、下载统计和可选双人审批。

### MVP 验收

- 可以发布和撤回一个桌面版本及一个任务包，版本不可覆盖；第一版项目方版本为 `1.0.0`。
- 首发客户端只从自建更新中心获取项目方主动发布的版本；服务不可用时不切换至 GitHub/Gitee 或上游官方版本。
- 更新响应包含 `version` 和 `baseOfficialVersion`，客户端只使用 `version` 比较更新，官方基线只作为说明展示。
- 更新 API 按 profile/平台/架构/渠道返回正确资产，撤回资产不可再下载。
- 服务端重算 SHA-256，客户端下载后校验通过。
- 下载支持 HEAD/Range，公共目录支持 ETag/304。
- 错误 schema、版本、包大小或缺少资产的发布被拒绝。
- 插件目录显示兼容性和能力影响；远程任务导入后停用，不静默覆盖本地任务。
- 管理 API 匿名请求失败，关键发布操作可审计。
- 自建源故障时客户端不切换到上游官方版本，继续使用当前已安装版本；服务端缓存和资产重启后仍可用。
- Compose 可在干净服务器启动；HTTPS、备份与恢复演练完成。
- 请求、数据库和日志中不存在账号、Token、Cookie、会话正文或 API Key。

## 13. 风险与待确认

| 风险/问题 | 建议 |
| --- | --- |
| SHA-256 不能验证发布者身份 | 公开大规模更新前把 Ed25519 签名列为发布门槛 |
| 客户端 API 适配回归 | 新增 provider adapter，关闭旧应用更新源并做故障注入测试 |
| 首发客户端误把官方基线当成项目版本 | 在发布校验和客户端适配中严格分离 `version` 与 `baseOfficialVersion`；更新比较只使用项目方版本 |
| 第三方插件带来审核与权限风险 | 首期只开放官方命名空间；第三方发布另行设计身份和审核 |
| SQLite/本地盘故障 | 自动备份和恢复演练；需要高可用时换 PostgreSQL/对象存储 |
| 用户把轮询当作实时推送 | 明确说明客户端定期拉取，SSE 只作在线提示 |

需要项目方确认：部署域名及现有 TLS/反代；服务器系统和 Docker 条件；第一阶段覆盖四个 profile 还是仅 WorkDaddy；插件目录是否开放第三方；是否需要私有插件源；stable/beta 渠道需求；Ed25519 是否作为公开发布硬要求；是否彻底关闭旧的应用版本更新入口。

## 14. 相关代码位置

| 文件 | 当前职责 | 后续方向 |
| --- | --- | --- |
| `scripts/daemon.js` | 本地 daemon、更新检查和安装状态机 | 新增分发源 adapter |
| `scripts/automation-discovery.js` | GitHub/Gitee 自动化任务发现 | 新增自建目录 provider |
| `scripts/automation-packages.js` | 任务包格式校验和静态分析 | 与后端共享规则 |
| `scripts/automation-compatibility.js` | 版本与能力兼容性 | 供目录筛选参考 |
| `schemas/automation-package.v1.schema.json` | 任务包 schema | 后端发布校验基线 |
| `.github/workflows/build-win.yml` | Windows 构建及 Release 资产 | 增加 API 上传发布步骤 |

## 15. 最终建议

先落地“独立 API + CI/CLI 发布 + 客户端轮询 + 自有版本单一来源”，MVP 使用 SQLite 和本地持久卷；首发项目方版本固定为 `1.0.0`，发布记录同时填写 `baseOfficialVersion=1.2.23`，例如 `WorkDaddy v1.0.0（基于官方 WorkDaddy v1.2.23）`。插件仅支持现有 JSON 自动化任务包，并默认不启用。对外大规模发布前完成 Ed25519 签名，再按流量升级到 PostgreSQL、对象存储和 CDN。这样无需管理前端，也能保证首发客户端只能获取项目方主动发布的版本和插件，同时保留现有客户端安全与兼容策略。
