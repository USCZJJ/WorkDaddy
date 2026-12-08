# 分发服务部署 Runbook

> 本文件描述**真实**部署拓扑。`docs/WorkDaddy-更新与插件分发后端产品方案.md`
> 里的 `/srv/workdaddy-distribution/` + Caddy/Nginx 是早期目标态设计，尚未落地，
> 不要按那份文档去服务器上找目录。

## 已观测到的线上拓扑（2026-11-30）

> 本节为**内网发行线**的部署记录。主机地址、SSH 账号、部署目录与公网入口属内网
> 部署信息，公开仓库不记录；复现时以本机实际规划为准。
> 公开二开线（`1.2.x`）默认不走本服务，更新源为 GitHub Releases。

| 项 | 值 |
|---|---|
| 服务器 | 内网 Windows Server（SSH 可达） |
| 部署目录 | 独立目录（不在仓库内） |
| Compose 项目名 | `workdaddy-distribution`（`docker compose -p workdaddy-distribution`） |
| 公网入口 | 自建域名 + 非标端口（内网记录） |
| 容器端口映射 | 宿主机非标端口 → 容器 `8080` |
| 持久化卷 | `distribution-data` → `/app/data`、`distribution-assets` → `/app/assets` |
| 资产落盘 | 服务器侧曾见 `backend\assets\`，与卷映射的实际对应关系**待现场确认** |
| TLS | 目前公网为 HTTP，方案要求的 HTTPS 反向代理**未落地** |

## 本目录文件

| 文件 | 用途 |
|---|---|
| `Dockerfile` | 只 COPY `packages/contracts` 与 `services/distribution`，镜像内保持与仓库同构的相对布局 |
| `compose.yml` | 构建 context 为仓库根（`../..`），Dockerfile 指向本目录 |
| `.env.example` | 三个必填变量的模板 |
| 本 README | 部署、发布、备份与回滚口径 |

**关键约束**：镜像内 `services/distribution/src/*.js` 用
`../../../packages/contracts/...` 引用共享契约，所以 Dockerfile 必须保持
`/app/packages/contracts` 与 `/app/services/distribution` 这两层目录结构，
不要把 src 直接 COPY 到 `/app/src`。

## 本地构建 / 运行

在仓库根执行：

```bash
# 构建镜像
docker build -f services/distribution/deploy/Dockerfile -t workdaddy-distribution:local .

# 起服务（首次先复制并填写 .env）
cp services/distribution/deploy/.env.example services/distribution/deploy/.env
docker compose -f services/distribution/deploy/compose.yml \
  --env-file services/distribution/deploy/.env up -d --build

curl http://127.0.0.1:18090/healthz
```

## 环境变量

| 变量 | 说明 |
|---|---|
| `PUBLIC_BASE_URL` | 客户端实际访问的地址。**必须与客户端 `UPDATE_BASE_URL` 同源**，否则下载链接与 origin 校验会失败 |
| `DISTRIBUTION_PUBLISH_TOKEN` | 发布/上传/校验/撤回接口 Bearer token |
| `DISTRIBUTION_ADMIN_TOKEN` | 独立的管理 token，不得与 publish token 相同 |
| `HOST_PORT` / `HOST_BIND_ADDRESS` | 默认 `18090` / `0.0.0.0`；公网应仅本机绑定并由反向代理接管 HTTPS |

密钥只进服务器 `.env` 或凭据管理器，**不进 Git、不进镜像**。

## 发布一个版本

管理 API 顺序（当前仍是手工/CI 脚本，P4 计划收进 `tools/release-cli`）：

1. `POST /api/v1/admin/releases` 建草稿，`version` 为自有 `1.0.x`，`baseOfficialVersion` 如 `1.2.23` 仅作说明
2. `PUT /api/v1/admin/releases/{id}/assets/{assetId}` 上传原始二进制（服务端重算 size / SHA-256）
3. `POST .../validate` → `POST .../publish`
4. 验证 `GET /api/v1/updates/latest?...&currentVersion=<上一版>` 返回 `hasUpdate:true`，
   再验证固定别名 `/api/v1/updates/latest/download?...` 的 `Content-Length` / SHA-256 与上传一致

发版前必须确认：包内 `scripts/daemon.js` 的 `DAEMON_VERSION`、包文件名、
后端 `latestVersion` 三者一致。

## 备份与回滚

- `distribution-data`（`app.db` 与发布元数据）、`distribution-assets`（安装包）每日备份，至少保留 7 份。
- 撤回版本后目录不再返回，已撤回资产返回 `410`；如需回退版本，发布上一个已验证的 release，
  而不是直接改容器里的 SQLite（历史上改过，属应急手段，不作为常规流程）。
- 每周做一次恢复演练；日志脱敏，不记录 `Authorization` 与请求正文。

## 待确认 / 后续

1. 服务器上 compose 文件实际路径与卷挂载点（需现场只读确认）。
2. `http://` 公网入口 → HTTPS 反向代理的落地（方案里是硬要求）。
3. `docs/后端产品方案.md` 的 Linux 目标态描述，要么标注「目标态」，要么收敛到本文件。
4. 发布脚本入仓（P4），取代每次临时的 `publish-*.ps1`。
