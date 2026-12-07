# 后端就近规则（services/distribution）

修改 `services/distribution/src/`、`deploy/`、后端测试或发布接口时适用。
仓库级入口见根 `AGENTS.md`；完整历史规则见 `docs/agents/legacy-agent-guide.md`。

## 边界

- 本服务是**更新与插件分发中心**：对外提供 `latest` 查询、固定下载别名、资产上传与管理接口。
- 它是独立部署单元，必须能脱离客户端源码独立构建、独立回滚。
  `deploy/Dockerfile` 只允许 COPY `services/distribution/` 与 `packages/contracts/`。
- **禁止** `require('../../scripts/...')` 或任何反向依赖客户端代码；共享逻辑一律放
  `packages/contracts/`。这条由 `tools/verify-governance.js` 与
  `test/contracts-sync.test.js` 双重校验。

## API 与契约

- 所有对外形状以 `packages/contracts/spec/openapi.yaml` 与
  `packages/contracts/schemas/*.json` 为准；先改契约再改实现。
- `/api/v1/updates/latest` 的 `currentVersion` 是**客户端自报版本**，不是服务端常量；
  `latest` 是 API 路径名，不是版本号。
- 固定下载别名 `/api/v1/updates/latest/download` 必须始终指向当前最新包，
  支持 Range / ETag，并带 `Cache-Control: no-cache`。
- 新增公开路径时同步确认鉴权分类：`PUBLIC_API_PATHS` 只放确实无需凭据的读接口。

## 数据与密钥

- SQLite 与资产存在 Docker 具名卷 `..._distribution-data`、`..._distribution-assets`，
  **不在宿主机 `assets/`、`data/` 目录**。宿主机同名目录里的历史副本不参与运行，
  排查时不要误判为「线上缺包」。
- `.env` 三项必填：`PUBLIC_BASE_URL`、`DISTRIBUTION_PUBLISH_TOKEN`、
  `DISTRIBUTION_ADMIN_TOKEN`，只放 Windows 凭据管理器 / 私有变量，绝不入库。
- 资产写入前校验 hash 与大小；release 记录与资产文件必须成对，避免出现
  「数据库指向不存在的包」。
- 备份 = 数据卷 + 资产卷一起；回滚按 `deploy/README.md` 的 runbook 执行。

## 部署口径

- 真实线上拓扑以 `deploy/README.md` 为准：`192.168.6.78` Windows 服务器、
  `D:\zhougongjin\workdaddy-distribution`、`docker compose -p workdaddy-distribution`、
  宿主 `18090 → 容器 8080`。产品方案文档里的 Linux `/srv/...` + Caddy 是**未落地目标态**。
- `PUBLIC_BASE_URL`（本服务）必须与客户端 `UPDATE_BASE_URL` 同源，否则下载链接会被
  origin 校验拒绝。
- 发布新版本只上传资产与改 release 记录时，**不需要**重建镜像；
  但后端代码变更后必须重建，且先确认服务器 clone 已 `pull` 到相同目录结构。
  当前服务器仍是 `backend/Dockerfile` 旧路径，P2 结构推送前必须先对齐 compose。

## 验证

```bash
node --test services/distribution/test/*.test.js
node tools/verify-governance.js
```
