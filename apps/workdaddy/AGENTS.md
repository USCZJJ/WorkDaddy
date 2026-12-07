# 客户端就近规则（apps/workdaddy）

修改 `scripts/`、`test/`、`scripts/win/` 或注入面板时适用。
完整历史规则见 `docs/agents/legacy-agent-guide.md`（含 Windows 打包 Runbook），
仓库级入口见根 `AGENTS.md`。

## 边界

- WorkDaddy 只通过 CDP 和本地文件增强 WorkBuddy；**不修改**官方安装、签名或 `app.asar`。
- 改动要窄：不顺手重构无关代码、不重命名公开 API 路由、不改账号文件格式。
- 先对照当前代码诊断，再动手；历史结论只是线索，不是当前版本有问题的证据。

## 注入 UI

- 复用 `--wb-*` CSS 变量与现有紧凑密度（面板约 460px、标题 13–16px、正文 11–13px）；
  不引入新字体、渐变或另一套视觉系统。
- 明暗两套主题都要验证（`html.cb-dark` / `html[data-theme="dark"]`）；
  WorkBuddy DOM 补丁进 `theme-patches.js`，组件样式进 `inject.js`。
- 注入 DOM 必须幂等：重复注入前清理旧根节点、定时器、监听器与 MutationObserver。
- 事件委托优先，避免大范围 mutation 扫描；写入 `innerHTML` 前转义用户/账号文本。

## daemon 与进程

- 本地 API 只绑 `127.0.0.1`；请求体与文件路径先校验。
- 账号切换 = 替换备份 JSON + CDP 刷新；正常路径**禁止** `quitWorkBuddy()` / `relaunchWorkBuddy()`。
- 改动进入长驻进程的代码时，同步递增 `DAEMON_VERSION` 与 `DAEMON_BUILD_ID`，
  否则 launcher 可能复用旧版内存代码。
- 进程匹配必须按精确路径 / PID / profile / 端口，禁止按镜像名批量杀进程。

## 安全与版本

- 不记录、不上传 token、cookie、账号备份、会话正文、模型 API Key、截图或用户文件。
- 自有版本统一 `1.0.x`；`1.2.x` 只是官方基线参考，不进入自有版本记录。
- 发版前确认包文件名、包内 `DAEMON_VERSION`、后端 `latestVersion` 三者一致。

## 验证

```bash
cd apps/workdaddy && npm run verify
```

UI 改动还需在真实 renderer 里检查明暗主题、窄屏换行与 reload/reinjection 后的幂等性。
