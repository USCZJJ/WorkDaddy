# ADR-0004 抽共享契约层，后端镜像独立构建

- 状态：Accepted
- 日期：2026-11-30
- 相关：P1

## 背景

原 `backend/Dockerfile` 以仓库根为 context，
`COPY backend/src ./src` 之后再
`COPY scripts/automation.js scripts/automation-packages.js ... /scripts/`，
`package-validator.js` 直接 `require('../../scripts/automation-packages')`。
结果：后端镜像**包含客户端源码**，不能独立构建、不能独立回滚，
任何 `scripts/` 改动都可能影响线上服务。

## 决策

- 建 `packages/contracts/`：`src/version.js`（版本比较）、`src/constants.js`
  （枚举）、`spec/openapi.yaml`、`schemas/*.json`、`README.md`。
- 客户端自动化校验器的 5 个文件以**逐字节只读镜像**放进
  `vendor/automation/`，由 `tools/sync-contracts-vendor.js` 同步，
  `test/contracts-sync.test.js` 校验一致性。
- 后端 `version.js` 改为兼容入口；`validation.js` / `package-validator.js`
  改为依赖 contracts。
- Dockerfile 改为同构布局：镜像内 `/app/packages/contracts` +
  `/app/services/distribution`，只 COPY 这两个目录。

## 备选方案

| 方案 | 为什么否掉 |
|---|---|
| 把校验器代码复制进后端各一份 | 两端逻辑会漂移，且没有机制发现漂移 |
| 发布 npm 私有包给 contracts | 团队规模不划算，协议需与代码同 PR 演进 |
| 直接物理搬 `scripts/automation*.js` | 109+ 测试写死路径，留到 P5 统一处理 |

## 后果

- 后端不再反向依赖客户端；`grep ../../scripts services/` 为空，由 CI 强制。
- `vendor/` 是过渡态：改 `scripts/` 原件后必须跑同步脚本，否则测试红。
- **部署侧尚未同步**：服务器仍是 `context: ..` + `dockerfile: backend/Dockerfile`。
  推 P2 之前必须先改服务器 compose，否则 `up --build` 直接失败。
- 真实 `docker build` 未实测（本机 Docker daemon 未启动），
  只做了同构布局的静态模块解析验证。

## 何时重新评估

P5 物理搬迁 `scripts/` 完成后，`vendor/` 镜像可以删掉，
后端直接依赖 `apps/workdaddy` 里抽出的正式 contracts 实现。
