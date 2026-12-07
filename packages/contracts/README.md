# @workdaddy/contracts

客户端（`apps/workdaddy`）与分发服务（`services/distribution`）之间的**共享契约层**。
存在的唯一理由：让两侧对「版本号、profile、平台、资产类型、API 形状」有同一个定义。

## 目录

| 路径 | 内容 |
|---|---|
| `src/version.js` | 语义版本解析/比较、官方基线版本校验（唯一实现） |
| `src/constants.js` | PROFILES / CHANNELS / PLATFORMS / ARCHES / ASSET_TYPES / INSTALL_MODES / MAX_ASSET_BYTES |
| `src/index.js` | 汇总导出 |
| `spec/openapi.yaml` | 分发服务公开 API + 管理 API 契约 |
| `schemas/` | release 与自动化任务包的结构约束 |
| `vendor/automation/` | 自动化任务包校验器的**只读镜像**（见下方说明） |

## 依赖方向（不可反转）

```
apps/workdaddy  ──┐
                  ├──>  packages/contracts
services/distribution ─┘
```

- 服务端**不得** `require` 客户端 `scripts/` 下的任何文件。
- 客户端**不得** `require` 服务端 `src/` 下的任何文件。
- 两侧都只能依赖本包；新增共享逻辑先落到这里。

## vendor/automation 是过渡态

`services/distribution/src/package-validator.js` 原先把
`../../scripts/automation-packages` 和 `../../scripts/automation` 直接 require 进后端，
导致 Dockerfile 必须以仓库根为 context 并额外 COPY 客户端脚本 —— 后端无法独立构建。

现在后端改为引用 `vendor/automation/` 下的镜像副本，Docker 镜像只需包含
`packages/contracts` 与 `services/distribution` 两个目录。

**镜像不是第二份实现**：`test/contracts-sync.test.js` 会逐字节比对
`vendor/automation/*.js` 与 `scripts/automation*.js`，任何一侧单独修改都会让测试失败。
P5 计划把它升级为真正的共享包（客户端打包脚本一并改造），届时删除本目录。

修改自动化校验逻辑时：改 `scripts/` 原件 → 重新运行同步脚本
`node tools/sync-contracts-vendor.js` → 跑测试。

## 版本约定

自有版本统一 `1.0.x`；`1.2.x` 只是官方基线参考，不进入自有版本记录。
`baseOfficialVersion` 字段仅作来源说明，不参与 `hasUpdate` 比较。
