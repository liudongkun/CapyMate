# OpenFuse 个人管家协作约定

本项目由用户、Codex 与 DSH 协作。目标是基于 OpenFuse 开发个人管家，首个完整场景为面试邀约的持续跟进，包括改期、冲突、提醒和取消。

## 动手前先回复确认

- 收到涉及修改代码、新增/删除文件、改配置/数据库、部署或推送的任务时，**先简短回复，不要直接开始修改**，至少说明：
  1. 我理解的目标是什么
  2. 准备改哪些文件、采用什么方案、有什么风险或取舍
  3. 需要你确认的决策点
- 等你明确回复确认（例如“可以 / 继续 / 按这个做”）后，再执行写操作。
- 例外：只读排查（读文件、查状态、`git log`）、纯概念问答，以及你明确说“直接改 / 直接执行”的小步任务，可以直接完成。

## 开工与交接

1. 开工先读本文件、`.agents/STATE.md`、`.agents/TASKS.md`，再查看 `.agents/DECISIONS.md` 中与任务相关的决定。
2. 执行 `git status --short --branch`、`git log -3 --oneline`，核对实际分支与现有改动。文件中的状态需要结合现场验证。
3. 同一工作目录同一时间由一位 Agent 修改代码、安装依赖和管理开发进程。接手以用户明确交接或上一位明确释放为准。在 TASKS 中登记负责人及涉及文件。
4. 尊重已有未提交改动。说明用途后继续，不覆盖、删除或重置其他人的工作。切换分支、拉取和变基前先处理当前工作区状态。
5. 每完成一个可验证的小步骤，以及交接或结束工作前，更新 STATE 和 TASKS。记录具体命令、结果、未完成项和下一步，使额度突然耗尽后仍能接续。
6. 做小步提交，提交信息解释用途。只暂存本次负责的文件。提交前检查暂存 diff。向远程推送按用户授权执行。
7. 未来需要并行修改时使用独立 Git worktree，并分别配置端口、数据目录和环境文件。共享工作目录里的两个分支会随着切分支一起变化。

## 本地环境与启动

Windows PowerShell，推荐 Node 24，包管理器版本由 `package.json` 固定为 pnpm 11.19.0。以仓库 README 和实际配置为准。

```powershell
pnpm.cmd install --frozen-lockfile
pnpm.cmd dev
```

另一个终端启动 Web。

```powershell
pnpm.cmd dev:web
```

需要网页浏览时再启动已有浏览器 worker。

```powershell
pnpm.cmd dev:browser
```

默认 Web 在 `http://localhost:8081`，API 健康检查为 `http://localhost:8787/api/health`，浏览器 worker 在 8790。启动前核对端口占用和现有进程，优先使用已经运行的服务。

`.env` 中 `WORKSPACE_MODE=sample` 使用虚构邮件等样例数据，`AGENT_BACKEND=model` 则启用实际模型调用，两者可以同时使用。原版聊天还依赖真实 CopilotKit Intelligence 项目配置。模型调用和项目服务能否成功需分别验证。

## 当前需要注意的运行条件

- DeepSeek 当前使用 `MODEL=openai/deepseek-chat` 与 `OPENAI_CHAT_COMPLETIONS=true`，详见 `.env.example` 的兼容接口说明。接手时核对 `.env` 中实际值。
- 浏览器 worker 通过 Playwright 使用 Chromium。若缺浏览器，按 README 执行 `pnpm.cmd --dir apps/worker exec playwright install chromium`，使用锁文件对应的版本。
- 本地默认 `.openfuse` 包含 PGlite 和应用数据。另起实例需独立 DATA_DIR。独立 API 与 task worker 共用数据时，按 README 配置外部 PostgreSQL。
- DSH 提到过代理和 Windows 测试兼容问题。具体错误、复现命令和修复尚待补充，不把 `NODE_USE_ENV_PROXY` 或特定代理选择当作通用要求。先查看相关配置是否存在，再针对具体请求验证。

## 修改与验证

先查现有逻辑再扩展。OpenFuse 已有记忆、调度、审批和恢复机制，二开重点是事项关联、版本变化和正确执行。新增贡献和上游能力在文档与简历中标明来源。

按改动选择验证，常用命令如下。记录实际运行范围和结果。

```powershell
pnpm.cmd typecheck
pnpm.cmd lint
node --import tsx --import ./tests/setup.ts --test tests/workflows.test.ts tests/agent-api.test.ts
```

健康检查、配置存在、自动化测试、浏览器端到端验收各有自己的证据，STATE 分别记录。测试失败时保留具体用例、错误和运行环境。

## 文件与凭据

STATE 保存当前事实并随交接改写。DECISIONS 追加重要选择及原因，改选方案时追加取代记录。TASKS 维护任务负责人、状态、涉及文件和验收条件。

协作文件可提交 Git。密钥、token、完整 `.env`、真实用户邮件和运行数据库留在本地。交接只记录凭据是否配置以及失败信息，日志先脱敏。对 `.copilotkit` 文件逐项检查内容后再决定是否提交。
