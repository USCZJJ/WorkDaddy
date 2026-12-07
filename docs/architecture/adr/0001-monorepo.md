# ADR-0001 采用单仓库 monorepo

- 状态：Accepted
- 日期：2026-11-30
- 相关：P0–P2 结构重构

## 背景

项目被要求按三块组织：① WorkDaddy 客户端 ② 服务器后端部署代码 ③ agent 规范文件。
容易直接理解成「拆三个仓库」。但实测发现后端 `Dockerfile` 用 `context: ..`，
`package-validator.js` 直接 `require('../../scripts/automation-packages')`
—— 后端镜像依赖客户端源码；同时版本协议两端必须同步演进，团队规模小。

## 决策

**单仓库 monorepo，按部署单元分目录，不按仓库拆分。**

```
apps/workdaddy/            客户端（包边界）
services/distribution/     后端 + 部署（独立部署单元）
packages/contracts/        两端唯一允许共享的代码
docs/agents/ + AGENTS.md   规范层
```

## 备选方案

| 方案 | 为什么否掉 |
|---|---|
| 三仓库 + 规范模板仓 | 后端依赖客户端校验逻辑，跨仓版本对齐成本高；一次协议改动要开三个 PR |
| 保持全平铺 `scripts/` + `backend/` | 后端无法独立构建，规范与运行时代码混在一起 |
| 立刻物理搬 `scripts/` → `apps/workdaddy/src/` | 109+ 个测试写死 `../scripts/daemon.js`，23 个脚本、CI、Inno Setup、四语言 README 全耦合，一次性搬会让回归与 Windows 打包同时失效 |

## 后果

- 一次 PR 能同时改协议两端；共享逻辑抽到 `packages/contracts` 后后端可独立构建。
- 代价是**过渡态会长期存在**：`scripts/` 与 `test/` 仍在仓库根，
  `apps/workdaddy` 先是包边界与验证入口，物理搬迁留到 P5 配合 `test/paths.js`。
- 新增硬规则：服务端禁止 `require` 客户端 `scripts/`，由 CI 校验。

## 何时重新评估

后端有独立发布节奏、权限隔离需求，或多人协作需要按仓授权时，
可把 `services/distribution/` 拆成独立仓库；届时 contracts 需先发布为带版本的包。
