# 当前状态与交接

最近核对日期为 2026-11-23，核对者 Codex。本文件用于 Codex 与 DSH 轮流接手，每完成一个可验证步骤后更新。

## 当前负责人

原版本地 Web 验收已由用户完成，L1 中英切换已完成。用户要求实施第 2、3 项后，Codex 在 `feat/interview-tracking` 完成 T1 面试事项管理和 T4 首版回放。本轮本地提交后释放负责人，接手者先核对最新提交和 Git 状态。

## 仓库现场

- 本地目录为 `C:\Users\DELL\Desktop\02_论文科研\Agent\openfuse`。
- 当前分支为 `feat/interview-tracking`，基于 L1 提交 `df90cb1`。本轮实现和交接共同提交，准确提交号以 `git log` 为准；尚未推送。
- `origin` 为 `https://github.com/liudongkun/openfuse.git`，`upstream` 为 `https://github.com/CopilotKit/openfuse.git`。
- 已有 `.gitignore` 修改，内容为 CopilotKit CLI 添加的环境文件与浏览器快照忽略规则。
- 已有未跟踪 `.copilotkit/project.json` 和 `__dsh_intel_probe.mjs`。后者用于诊断 Intelligence 线程创建，执行会请求云服务。接手时确认保留用途及提交范围。

## 已核对的环境

- Node v24.18.0，仓库内 pnpm 为 11.19.0，依赖已安装。
- `.env` 存在，使用 `WORKSPACE_MODE=sample`、`AGENT_BACKEND=model`、`MODEL=openai/deepseek-chat`、`OPENAI_CHAT_COMPLETIONS=true`。
- CopilotKit 项目密钥、telemetry ID 和模型密钥均已配置。用户已确认本地 Web 聊天正常。
- `DATA_DIR=.openfuse`，浏览器 worker 地址为 `http://127.0.0.1:8790`，`COMPUTER_ENABLED=false`。
- 8081、8787、8790 均有监听进程。PID 会变化，接手前重新查询，使用现有服务。

## 验证证据及边界

- 2026-11-23，`http://127.0.0.1:8787/api/health` 返回 HTTP 200。
- 同日，`http://127.0.0.1:8081/status` 返回 HTTP 200，Metro 处于运行状态。
- 8790 已确认监听。本轮未执行浏览器任务验证。
- 上一轮 Codex 执行 `node --import tsx --import ./tests/setup.ts --test tests/workflows.test.ts tests/agent-api.test.ts`，33 项通过、0 项失败。该结果来自配置后续变更之前，测试的服务边界包含模拟实现。
- 2026-11-23，用户先确认本地 Web 聊天通过，随后确认 Finance 示例任务生成结果、刷新后仍可找到任务记录的验收通过。该结果为用户手动验收反馈，Codex 本轮未重复执行 UI 测试。T0 完成，本地部署达到原版 Web 示例验收目标。
- DSH 提及三服务启动、DeepSeek 接入、代理及 Windows 兼容排障。具体失败用例及完整排障过程仍可由 DSH 补充，供后续复现参考。

## L1 已完成的界面与验证

L1 已完成。Apps & settings 的应用页顶部新增 Language 卡片，默认简体中文，可切回 English。界面静态文案、状态、日期格式、弹窗与浏览器接管控制台支持切换，Web 用 localStorage 保存偏好，原生用应用文件保存。聊天上下文携带语言偏好。用户输入、原始邮件/PDF 与历史对话作为来源内容保留，固定系统提示在展示时翻译。

验证结果如下。

- `node --import tsx --test apps/mobile/test/*.test.ts`，38 项通过，包括新增的翻译覆盖、插值与浏览器签名参数回归测试。
- `pnpm.cmd typecheck` 通过，改动源码 Biome 检查通过。
- `pnpm.cmd --dir apps/mobile exec expo export --platform web --output-dir dist/web` 最终导出通过，产物已被 Git 忽略。
- 浏览器实测切换中英文，页面与菜单即时更新，英文及中文均刷新保留。检查了设置、动态、建议、目标、任务委托和 Finance 表单，简体中文选项 aria-checked 为 true。
- 截图位于 `C:\Users\DELL\.codex\visualizations\2026\11\22\01a20378-dbfd-7301-bfe6-28c7e572bbd9\openfuse-language.jpg`。当前浏览器停在中文设置页。
- 额外执行的旧 `tests/browser.test.ts` 有一项 `worker recovery preserves downloads when metadata cannot be inspected` 因 Windows 创建符号链接 EPERM 失败，其余浏览器用例通过。尚未验证原生设备运行。

Web 服务已由 Codex 重启，当前启用文件监听。日志在 `%LOCALAPPDATA%/OpenFuse/logs/web-i18n-live.log` 和 `web-i18n-live.err.log`。8790 浏览器 worker 与现有 API 继续使用，监听 PID 需现场确认。

## T1 / T4 首版实现与验收

- 操作入口为应用与设置 → 面试，也可从侧边菜单进入。中英文文案接入原 i18n。sample 工作区有邀请、改期、重复、晚到旧邀请、二面、取消六个按钮，真实写入本地示例邮箱，再由现有后台 Worker 处理。
- 新增 `packages/domain/src/interviews.ts` 和 `apps/server/src/interviews/`：明确字段解析、公司+轮次+面试编号关联、来源发送时间排序、去重、证据历史、站内提醒、账号隔离及 CAS 更新。新增 API 与聊天工具。后台每分钟检查，当前连接一个固定任务，可暂停和恢复。模型摘要限制条目与正文长度。
- 实际 UI 验证：11 月 25 日周三 15:00 的一面更新为 11 月 26 日周四 16:00；变更历史显示前后时间和来源邮件，完整原邮件往来可打开。重复投递不新增记录，晚到旧邮件记为忽略。二面另存周四 17:00。取消后仅一面变成已取消并移除提醒，二面保持有效。刷新后重新进入面试页，记录仍在。中英文切换通过，最终恢复中文。
- 当前本地示例数据已走完取消流程：一面取消、二面有效。按钮邮件 ID 固定，再点邀请不会复活一面。完整复测请用临时数据库回放测试，不删除本地运行数据。指南为 `docs/INTERVIEWS.md`。
- `node --import tsx --import ./tests/setup.ts --test --test-concurrency=1 tests/interviews.test.ts tests/agent-api.test.ts tests/workflows.test.ts tests/conversation-calendar.test.ts tests/domain.test.ts apps/mobile/test/*.test.ts`：118 项通过。随后新增有限摘要与提醒时钟验证、修正新增发件人文案翻译，并执行下条最终复测。
- `node --import tsx --import ./tests/setup.ts --test --test-concurrency=1 tests/interviews.test.ts apps/mobile/test/i18n.test.ts`：最终 28 项通过，其中面试 22 项、翻译 6 项。面试测试包含正常 API→邮箱→Worker、并发 CAS、重启恢复、账号切换与 sample 边界。
- `pnpm.cmd typecheck`、本轮 18 个改动源码的 Biome 检查、`git diff --check` 均通过。Expo Web 导出通过，输出仍在被忽略的 `apps/mobile/dist/web`。
- 截图目录为 `C:\Users\DELL\.codex\visualizations\2026\11\22\01a20378-dbfd-7301-bfe6-28c7e572bbd9`，`openfuse-interviews.jpg` 为改期结果，`openfuse-interviews-cancel.jpg` 为取消一面、保留二面。浏览器停留中文面试页。
- 本轮复用现有服务，未重装依赖、未启动第二份 PGlite。最后核对 Web 8081 PID 28256、API 8787 PID 23312、浏览器 worker 8790 PID 29432，监听均正常，健康接口正常。PID 会随文件监听重启而变化。

### 当前限制和下一步

首版解析明确标签字段；自然语言邮件、模糊日期和缺少编号的邮件进入待确认，尚未实现人工确认后应用变更的操作。提醒是站内状态，没有系统推送、邮件发送或真实日历写入。单次同步最多 20 组邮件往来，聚合最多 2000 个邮件 ID。

建议接下来先做自然语言结构化抽取、候选关联与人工确认界面，保留现有证据和状态校验；再按用户安排推进 T2 偏好范围、T3 版本审批与外部写入恢复。成本、模型抽取正确率和留出集评测仍待后续扩展。原有 Windows 符号链接测试问题与原生设备验证仍保持上述边界。

## 每次交接必须补齐

写明负责人是否释放、当前分支、相关提交、改动文件及用途、已跑验证、当前失败、服务进程与数据目录，以及下一步具体动作。保留仍未解决的事项，删除已失效的当前状态描述。
