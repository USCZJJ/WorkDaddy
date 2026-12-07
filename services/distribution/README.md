# WorkDaddy 更新与插件分发后端

> 目录：`services/distribution`（源码 `src/`、测试 `test/`、部署 `deploy/`）。
> 共享契约在 `packages/contracts`，真实线上拓扑与部署口径见 `deploy/README.md`。

这是一个**无前端**的后端服务，负责三件事：

1. 保存项目方主动发布的 WorkDaddy 安装包和版本说明。
2. 给首发客户端提供更新清单和安装包下载。
3. 保存并分发 `workdaddy.automation-package` 自动化任务包。

服务不会连接或同步 GitHub/Gitee 的官方版本，也不会把上游版本作为备用源。服务不可用时，客户端应保持当前版本。项目方版本和官方基线是两个字段：首发项目方版本为 `1.0.0`，本次发布基于官方 WorkDaddy `1.2.23`，例如 `WorkDaddy v1.0.0（基于官方 WorkDaddy v1.2.23）`；客户端更新比较只使用 `version`。

## 本地运行

需要 Node.js 22 或更高版本。后端使用 Node.js 内置 HTTP 和 SQLite，不需要安装第三方 npm 包。

```powershell
cd services/distribution
$env:DISTRIBUTION_PUBLISH_TOKEN = 'replace-with-a-long-random-token'
$env:DISTRIBUTION_ADMIN_TOKEN = 'replace-with-a-different-long-random-token'
$env:PUBLIC_BASE_URL = 'http://127.0.0.1:8080'
npm start
```

默认监听 `0.0.0.0:8080`，数据写入 `data/`，安装包和插件包写入 `assets/`。生产环境应将这两个目录挂载到持久化磁盘，并在服务前配置 HTTPS 反向代理。

## Docker Compose 部署

先复制配置模板并填写三个值：

```powershell
cd services/distribution
Copy-Item deploy/.env.example deploy/.env
docker compose -f deploy/compose.yml --env-file deploy/.env up -d --build
```

`compose.yml` 默认把容器端口绑定到宿主机 `0.0.0.0:18090`，适合先通过服务器 IP 验证；正式公网使用时应改为仅本机绑定并由 Caddy、Nginx 或云负载均衡负责 HTTPS。`PUBLIC_BASE_URL` 必须填写用户实际访问的地址，并且要与客户端能访问的入口一致。

## 发布流程

管理接口使用：

```text
Authorization: Bearer <DISTRIBUTION_PUBLISH_TOKEN>
```

### 发布桌面版本

先创建版本草稿。首个产品/profile/channel 的项目版本必须是 `1.0.0`；`baseOfficialVersion` 必填，但只做来源说明。

```powershell
$body = @{
  product = 'WorkDaddy'
  profile = 'workbuddy-cn'
  version = '1.0.0'
  baseOfficialVersion = '1.2.23'
  channel = 'stable'
  notes = '首发版本'
  assets = @(
    @{
      id = 'win-setup'
      platform = 'win32'
      arch = 'x64'
      type = 'setup'
      fileName = 'WorkDaddy-Setup-1.0.0.exe'
    }
  )
} | ConvertTo-Json -Depth 5

$release = Invoke-RestMethod `
  -Uri 'https://updates.example.com/api/v1/admin/releases' `
  -Method Post `
  -Headers @{ Authorization = "Bearer $env:DISTRIBUTION_PUBLISH_TOKEN" } `
  -ContentType 'application/json' `
  -Body $body
```

用创建响应里的 `release.id` 和 `release.assets[0].id` 上传二进制安装包，然后按顺序调用：

```text
PUT  /api/v1/admin/releases/{releaseId}/assets/{assetId}
POST /api/v1/admin/releases/{releaseId}/validate
POST /api/v1/admin/releases/{releaseId}/publish
```

安装包上传接口接收原始二进制，不接收 Base64。服务器会重新计算文件大小和 SHA-256；文件名必须包含项目方版本号，例如 `WorkDaddy-Setup-1.0.0.exe`。

### 发布插件包

插件包必须是现有的 `workdaddy.automation-package` JSON。服务端复用项目现有校验规则，只校验、分析和分发，不执行任务。发布后的任务包默认 `defaultEnabled: false`。

```text
POST /api/v1/admin/plugins/validate
POST /api/v1/admin/plugins/{pluginId}/versions
POST /api/v1/admin/plugins/{pluginId}/{version}/publish
```

## 客户端公共接口

```text
GET /healthz
GET /api/v1/updates/latest?profile=workbuddy-cn&platform=win32&arch=x64&currentVersion=0.0.0&channel=stable
GET /api/v1/updates/assets/{assetId}
GET /api/v1/plugins/catalog?profile=workbuddy-cn&platform=win32&clientVersion=1.0.0
GET /api/v1/plugins/{pluginId}/{version}
GET /api/v1/plugins/{pluginId}/{version}/artifact
```

更新响应中：

- `latestVersion` 和 `version` 表示项目方版本。
- `baseOfficialVersion` 表示该项目版本基于的官方版本。
- `hasUpdate` 只根据项目方版本比较得出。
- 没有已发布的新版本时，服务不返回任何上游官方版本。

已撤回版本的目录不会再返回，已撤回资产和插件下载返回 HTTP `410`。更新清单、插件目录和下载支持 ETag；安装包下载支持 `HEAD` 和 `Range`。

## 测试

```powershell
cd services/distribution
npm test
```

## 当前第一版边界

- 不做管理后台网页，发布走 API、CI 或后续 CLI。
- 不考虑旧版本用户和迁移流程，首发客户端直接接入该服务。
- 不接收账号、Token、Cookie、会话内容或模型密钥。
- 不执行远程任务，不下发任意 JavaScript 或二进制插件。
- MVP 使用 SQLite 和本地持久化目录；后续流量上升再切换 PostgreSQL、对象存储和 CDN。
