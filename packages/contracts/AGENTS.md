# 共享契约就近规则（packages/contracts）

修改版本比较、枚举常量、OpenAPI、JSON Schema 或 `vendor/automation/` 时适用。
仓库级入口见根 `AGENTS.md`。

## 边界

- 本包是客户端与服务端**唯一允许共享**的代码；只能被 `apps/workdaddy` 与
  `services/distribution` 单向依赖，不得反向 `require` 任何一方。
- 保持纯函数、无 IO、无平台判断、无第三方依赖，能被浏览器 JS 与 Node 同时加载。
- 不得在这里读取 `scripts/daemon.js` 或服务端数据库。

## 变更流程

1. 先改 `spec/openapi.yaml` / `schemas/*.json` 描述形状。
2. 再改 `src/` 实现与 `src/index.js` 导出面。
3. 同步两端的调用点，并跑客户端与后端回归。
4. 若字段不兼容，必须在根 `AGENTS.md` 路由表登记迁移说明，禁止静默改语义。

## vendor 只读镜像

`vendor/automation/` 是 `scripts/automation*.js` 等 5 个文件的**逐字节镜像**，
存在的唯一目的是让后端镜像不再 COPY 客户端源码。

- 改了 `scripts/` 下的原件后，必须执行 `node tools/sync-contracts-vendor.js`。
- `test/contracts-sync.test.js` 会逐字节比对；不同步即测试失败。
- **禁止**直接手改 `vendor/` 里的内容（改了会被同步脚本覆盖）。

## 版本语义

- 自有版本线固定 `1.0.x`；`DAEMON_BASE_WORKDADDY_VERSION`（如 `1.2.23`）是官方基线，
  只是展示用参考值，**不参与**版本比较与 changelog。
- `compareVersions` 只处理纯数字点分段，不要在这里引入通道、构建号或 semver prerelease。
