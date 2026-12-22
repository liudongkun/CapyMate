# 决策记录

按发生顺序追加。方案变化时追加新记录并引用被取代项，使后续接手者理解选择原因。

## D001 · 2026-11-23 · 采用仓库文件交接

用户同意以 AGENTS、STATE、DECISIONS、TASKS 四份文件共享项目上下文。文件随代码版本保存，双方可以查看差异和历史。每完成一个可验证步骤即更新交接信息，降低额度用尽时丢失进度的风险。

## D002 · 2026-11-23 · 当前采用轮流修改

用户希望 Codex 有额度时继续开发，额度不足后由 DSH 接手。同一工作目录同一时间由一方管理修改和服务。切换由用户安排或前任明确交接，双方没有自动感知对方额度并切换执行者的机制。未来并行开发采用独立 worktree、端口和数据目录。

## D003 · 2026-11-23 · 先完成原版验收，再实现面试管家

先在 sample 工作区验证聊天、样例任务和回执，使用可控数据定位问题。首个二开场景是面试邀请、改期、冲突和取消，借此验证事项关联、适用范围明确的偏好、审批及外部写入恢复。扩展范围根据该闭环的实测结果决定。

## D004 · 2026-11-23 · 复用上游执行能力并验证自己的增量

上游已有后台任务租约、记忆 CRUD、规则建议、审批和回执。二开复用这些入口，新增跨邮件事项关联和版本约束，并通过事件回放检查最终日历、提醒和审批。简历中的指标来自实际对照实验，标明测试数据与验证范围。

## D005 · 2026-11-23 · 优先完成中文与英文界面

用户要求先加入全应用语言切换，暂停推进面试事项功能。使用英文源文案作为翻译键，集中维护 `apps/mobile/src/locales/zh-CN.ts`，使用 `t` 进行渲染，并由 `useLanguage` 订阅切换。初次默认简体中文，选择保存在当前设备。日期按界面语言格式化，保持原有时间与货币含义。模型上下文携带语言偏好，来源文本与持久化业务内容继续作为原文处理。新界面文案需接入相同机制，并通过翻译覆盖测试。浏览器控制台通过 `lang` 参数选择文案，保留原签名参数。

## D006 · 2026-11-23 · 面试首版先验证状态演进与来源证据

用户授权实现邀请→改期及重复、乱序、多轮、取消。首版只接受公司、轮次、面试编号、操作及明确带时区时间等字段，模糊邮件保留为待确认，避免模型猜测影响可重复验收。关联键使用公司+轮次+编号，来源发送时间决定新旧；取消后新邀请、同时间矛盾通知、不同发件人变更需确认。后续自然语言抽取应输出候选事件，沿用相同校验、版本与来源链。

复用上游 TaskWorker 的任务、租约和定时恢复，每个账号连接一个跟进任务，每分钟读取最多 20 个匹配邮件往来。新增 interview-books 聚合保存事项、证据、去重回执和站内提醒，使用 revision CAS 原子更新，避免并发吞掉变更或留下旧提醒。模拟邮件通过正常 sample 邮箱和 Worker 路径处理，不另造页面假结果。提醒目前为页面内状态，不发送邮件、创建日历或系统推送；人工确认应用更改的界面另做。

模型读取采用有限摘要，完整证据保存在数据库并可从页面打开。独立临时数据库测试验证重启、幂等、并发和账号隔离，不接触运行中的 .openfuse。

## D007 · 2026-11-23 · 先测能力缺口，再决定后续二开顺序

用户要求先测试“最应该改什么”。使用内存 sample 数据库直接检查实际事项、提醒和审批结果，不修改功能来掩盖基线。评估脚本保留每项期望与观察，独立于回归测试；不得把定向探针的符合数当作模型正确率或真实账号效果。明确区分上游已有保护、新面试模块未接入的能力和故障模拟边界。报告建议优先普通邮件候选抽取与确认，其次有范围的偏好；事项版本审批必须在真实日历写入前完成，后端面试可优先做它。


## D008 · 2026-11-24 · 创作空间使用独立页面与业务状态

用户用 Muse 截图明确要求创建空间。复用现有账号、存储及模型工具入口，持久化自包含 HTML 小应用；页面代码和应用数据分开保存，各自 revision CAS，避免模型改样式直接丢失数据。Web 用无同源权限 sandbox iframe 和预注入 CSP，父页面验证消息来源，认证 token 不进入预览。模型读取现有页面和数据后更新，不用长期记忆代替应用数据。首版不开放网络、外部资源和第三方写入权限；原生预览及版本回退后续再做。

## D009 · 2026-12-09 · 动态由明确订阅驱动

用户在设置或会话中选择关注主题后，由现有 Worker 执行公开检索。发现卡片保留来源摘录和日期，公开搜索仅使用关注词与域名。每账号单一检索任务，配置与反馈采用 CAS 写入，运行期间改订阅则放弃旧结果。行动卡片按条目创建幂等研究任务，限制模型工具到检索与报告。

## D010 · 2026-12-21 · 采用三层记忆、演进式冲突更新与两阶段预算化上下文

为补齐 B1 基线的 M1–M3 偏好缺口与跨会话个性化决策能力，向后兼容扩展 `AgentMemory` 为 `profile`（长期画像/默认，半衰期 180 天）、`episodic`（情景与实体例外，半衰期 14 天）和 `task_state`（活跃任务快照，半衰期 3 天）三层。写入支持 LLM 结构化提取并在无模型/异常时降级至确定性双语规则提取，旧版平面记录在读取时惰性归一化。同作用域同键冲突不硬覆盖，标记旧记录 `superseded` 并建立 `supersededBy / supersedes` 演进链；不同作用域（全局默认 vs 实体例外）并存，读取按实体精确度高于全局默认解析，确保改期保留当次例外而新轮次回退默认。召回融合可选 OpenAI 兼容 Embedding 余弦相似度与双语词法/同义词得分，叠加分层时间衰减与重要性，经两阶段配额分配在硬 Token 上限内输出上下文及可观测 `ContextBuildTrace`，同时接入聊天与后台任务并保持公开研究任务隐私隔离。

## D011 · 2026-12-21 · 以四级权限策略、业务资源版本守护与只读对账补齐权限治理

在上游 `ActionService` 已有参数 Hash 绑定、原子抢占幂等与 `outcome_unknown` 基础上，新增声明式四级工具权限策略（`read_only / local_write / external_write / destructive`）及运行时校验；引入 `ActionResourceGuard` 并将其纳入 `proposal.hash` 摘要，使高风险日历提案与面试版本或日历内容指纹强绑定，并通过「面试变更主动 CAS 失效 + 审批放行前实时核验（409）」双重门禁消除基线缺口 A1。针对外部写入回执丢失导致的 `outcome_unknown` 死锁，坚持执行路径与恢复路径分离，通过 `POST /api/actions/:id/reconcile` 只读核对外部日历与已发送邮件，已落地直接补回执收敛为 `succeeded`（0 重复写），未截断且确认未落地时安全收敛为 `failed` 解锁重提。

## D012 · 2026-12-21 · 以双触发统一事件 Loop 贯通 Proactive Agent、分层记忆与权限治理

将原本分散在 `service.ts` 中的孤立轮询改造为统一的四阶段 Proactive Agent Loop（`Perceive → Normalize → Context-Aware Triage → Safe Dispatch`）。实时事件推入（`POST /api/proactive/events`）与基于 `TaskWorker` 租约的周期差分拉取（邮件、自媒体/兴趣动态、日历增删改快照差分）共用规范化 `ProactiveEvent` 与 SHA-256 `fingerprint` 幂等去重空间。裁决层直接消费 T2 分层记忆与日历重叠/早间免排会约束，输出 `ignore / digest / notify / act_plan` 四级分流以防止提醒疲劳；主动规划出的外部写入动作强制路由至 T3 `ActionService.propose` 生成带 `resourceGuard` 的待审提案，实现感知、记忆与权限治理三大中台的端到端闭环。

## D013 · 2026-12-21 · 零重依赖适配国产大模型网关、国内 IMAP/SMTP 邮箱与 RSS/Atom 资讯源

通过声明式国产模型注册表（DeepSeek / 通义千问 / 豆包 / 智谱 / Kimi / 硅基流动）与 `createOpenaiChatCompletions` 显式传参，实现各厂商 API Key 与 `baseURL` 独立隔离（不再强制要求 `OPENAI_API_KEY`），并支持可选国产 Embedding 自动解析。国内邮箱采用原生 Node TLS/TCP 实现轻量 RFC 3501 IMAP（内置网易 163/126 强制 RFC 2971 `ID` 握手与 UTF-8/GBK MIME 解码）和 RFC 5321 SMTP，授权码复用 `vault.ts` AES-256-GCM 加密存储，收信接入 Proactive Loop、发信强制走 T3 `ActionService` 人工审批门禁。国内自媒体资讯通过标准 RSS 2.0 / Atom 1.0 适配器接入并强制校验 SSRF 私有网段与云元数据拦截，保持合规且无第三方重依赖。

## D014 · 2026-12-21 · 采用 Prefix-Stable 布局实现每轮时间感知并保护 KV Cache

为解决多轮跨天对话缺乏时间锚点、同时避免每轮变动时钟和动态召回记忆击穿 LLM 前缀缓存（Prompt Caching），将 `ConversationAgent` 的 `basePrompt` 严格保持 100% 静态（仅包含角色、安全规则、工具定义与客户端透传的静态 `userTimeZone`）；为每条用户消息按 `threadId + messageId` 持久化冻结不可变 `[Sent: ...]` 本地时间戳；仅在最新一条用户消息尾部挂载 `<turn_context data_only="true">` 注入当前本地时间与带 `[YYYY-MM-DD]` 日期标签的预算化记忆。10 轮跨 4 天离线评测将后续轮次前缀缓存命中率从 1.5% 提升至 85.5%。

## D015 · 2026-12-21 · 引入三层长程上下文压缩、Pre-Compaction Flush、隐式记忆门控与 Agent 自编辑工具

对标 Claude Code / OpenClaw / Mem0 / Letta 补齐长会话上下文与记忆闭环：在 `ConversationAgent` 组装记忆与时间戳之前执行三层压缩——先将超出保护尾窗的大体积旧 `tool` 输出按 `owner` 隔离卸载至 `tool-offloads` 并替换为确定性指针（支持 `read_offloaded_output` 可逆回查），再优先复用 `thread-compactions` 冻结摘要锚点以 100% 保护 C1 KV Cache，仅在仍超预算时同步触发 `onPreCompactFlush` 抢救关键偏好入库并推进新锚点；同时在 `RUN_FINISHED` 挂载受 `hasImplicitMemoryCue` 门控与 `turnKey` 幂等保护的静默隐式记忆挖掘，并开放受 T3 `local_write` 策略约束的 `update_memory` / `forget_memory` 自编辑工具。24 轮压测将上下文从 16,801 压缩至 966 tokens（-94.3%），早期 4 条偏好留存由 0% 提升至 100%，压缩后下一轮前缀重合度保持 100%。

## D016 · 2026-12-21 · Fail-Closed 自然语言面试抽取、四源内部事件总线联动与签名 Webhook 外推

为关闭 B1 基线最后 1 个缺口（N1）并打通真正的端到端主动管家闭环：① 在 `interviews/natural.ts` 中严格区分结构化模板邮件与自由文本邮件，仅在公司、轮次、操作、绝对日期时间范围与合法 IANA 时区全部明确时自动入账（无编号同线程邮件按 `(from, threadId, company, round)` 生成稳定引用 `NL-<hash>`），模糊/非法邮件一律落入 `book.issues` 并附带 `candidate` 预填草稿，提供 `/api/interviews/issues/:id/confirm` 人工转正，B1 基线达成 10/10（0 gaps）；② 将 `InterviewService`、`FeedService`、`Monitor` 与 `ActionService`（`onExecuted`）四大内部事件源自动接入 `ProactiveService`，复用与 `poll()` 相同的 SHA-256 `fingerprint` 避免重复触发；③ 新增 `china-webhook.ts` 与 `ProactiveDeliveryService`，支持飞书/企业微信/钉钉/通用 Webhook 实时外推，统一落实 HMAC 签名、`vault.ts` AES-256-GCM 加密存储、SSRF 防护、Quiet Hours 静默时段与高危冲突（`importance >= 0.9`）突破及故障隔离。

## D017 · 2026-12-21 · 集成四页签双语管家控制台并以真实 DeepSeek 服务端实证验证核心指标

为使全部个人中台能力可在 Web/Mobile 端直观演示与操作，在 `apps/mobile` 新增 `console` 视图（`console.tsx`），以统一设计系统与 L1 中英双语体系串联记忆预算模拟器、Proactive 循环与飞书/企微/钉钉 Webhook 渠道管理、四级工具权限矩阵与外部对账、国产大模型与国内邮箱网关；同时在 `memory/extractor.ts` 补齐 `schedule.no_meeting_before_hour` 与 `communication.tone` 的 LLM Prompt 标准键契约，并通过 `tests/evals/live-deepseek-smoke.ts` 在冷启动首行 nonce 隔离条件下直连真实 `api.deepseek.com`（`deepseek-chat`）实测，验证了 LLM 多候选提取（3/3）、LLM 压缩（-91.6%）与服务端真实 `prompt_cache_hit_tokens`（Naive 0% vs C1 77.6%/75.2%）。

## D018 · 2026-12-21 · 采用 3 页极简 Agent 观测台：真模型实测与工程护栏严格分层，兼容 OTel / Langfuse 导出

对比 Langfuse（多容器过重）、Promptfoo（缺少嵌入式运行时 Trace）与 OTel+Phoenix（外置运维开销）后，采用「应用内建 3 页极简 Eval 大屏 + 真模型实测与工程护栏严格分层 + 标准 OTLP/Langfuse 导出契约」路线：
- **去冗余原则**：首页「实网遥测」只保留 4 张正交动态 KPI（合并 TTFT/E2E、合并 TPS/TPOT、合并 KV-Cache/成本、合并 Judge/Pass^3）、2 张核心曲线与 7 列实网明细表；移除与 `8081` 主控台重复的记忆/权限页，收敛为 `实网遥测 / 链路瀑布流 / 评测与安全` 3 页结构。
- **诚实分层原则**：将工具调用与红队安全升级为**真模型 `deepseek-chat` 实测**（6 项实网 Function Calling 含无工具克制 + 2 项实网间接注入工具/输出劫持），并在 API 与 UI 中显式区分 `model_eval`（真模型实测）与 `ci_guardrail`（确定性代码护栏回归），杜绝“把代码单测包装成模型准确率”。

## D019 · 2026-12-21 · 彻底移除 `@copilotkit/*` 与 `@ag-ui/*` 依赖，实现 100% 自主可控的本地 SSE 与多会话架构

在排查海外 CopilotKit Intelligence 云端 WebSocket 批处理中转导致本地流式回复整段弹出后，决定执行彻底解耦（方案 B）：
- 删掉全部 6 个 `@copilotkit/*` 与 `@ag-ui/*` 包及必填的 `CPK_INTELLIGENCE_API_KEY`，消除云端中转与外发 SDK 遥测。
- 保留 AG-UI 兼容的轻量化事件契约（自研 `packages/domain/src/chat.ts`），服务端直连 MIT 开源的 `@tanstack/ai` 流式引擎并经 Hono 原生 `streamSSE`（`POST /api/chat/stream`）直推前端，多步工具循环收口为单一 `RUN_STARTED ... RUN_FINISHED` 流。
- 多会话（主会话 + 侧边会话、自动标题、重命名、归档、恢复）全部落入自有 PGlite / PostgreSQL（`apps/server/src/threads.ts`），前端自研 `chat-client.tsx`（`fetch` + `ReadableStream` SSE 增量解析 + 工具卡片注册表）。
- `memory/`、`governance/`、`proactive/`、`localization/`、`interviews/`、`evals/` 等核心中台代码零业务逻辑改动，验证了核心 Agent 能力与聊天框架彻底解耦。

## D020 · 2026-12-22 · 采用极简 2 容器 Docker Compose（`api` + `nginx` 同源反代）与可参数化镜像源

面向零 Docker 基础实战与共享实验室服务器（`/` 仅剩 `15G`、运行着 Dify 11 容器、`/home-nv1` 剩 `153G`）约束，采用最小入侵容器化架构：
- **双容器同源架构**：`api`（多阶段 `node:24-alpine`，`pnpm install --filter .` 排除 Expo/Playwright 保持精简，内置 PGlite 与 task worker，仅内网暴露 `8787`）+ `web`（复用宿主机已缓存 `nginx:latest` 或默认 `nginx:alpine`，对外只开 `8081`，同源反代 `/api/*` 与 `/eval-dashboard` 并关闭 `proxy_buffering` 保护 SSE 流式输出）。
- **免重打包跨地址访问**：在 `apps/mobile/src/api.ts` 支持显式 `EXPO_PUBLIC_API_URL=same-origin`，同一份静态包可无缝服务局域网、Tailscale 或后续 HTTPS 域名，不破坏本地 `8081 → 8787` 开发默认行为。
- **存储与权限隔离**：数据通过 `OPENFUSE_DATA_DIR` 挂载至 `/home-nv1/2024ldk/openfuse-data`，容器 UID/GID 通过 `APP_UID:APP_GID` 对齐宿主机避免 `EACCES`；通过 `NODE_IMAGE`/`NPM_REGISTRY`/`NGINX_IMAGE` 参数化规避旧加速源超时，不修改共享机器的 `/etc/docker/daemon.json` 或 `/etc/environment`。

## D021 · 2026-12-22 · 以「可选 LLM Wiki 编译型知识库插件」替代重向量库 RAG

遵循 Andrej Karpathy 的 LLM Wiki（`SCHEMA.md` + 只读 `raw/` + 编译 `wiki/`）模式落地个人知识库（W2），而非直接引入外部向量库容器：
- **与 Memory 清晰分层**：Memory（T2/C2）承载高频轻量个人偏好、任务状态与时间衰减召回；LLM Wiki 承载低频高复利领域知识、论文笔记与项目复盘，仅在启用且 Agent 主动调用工具时按 `wiki/index.md` 导航按需读取，不常驻挤占上下文窗口。
- **零重依赖与 Obsidian 兼容**：纯 Markdown 文件按 `owner` 哈希目录隔离落盘 `${DATA_DIR}/wiki/`，零额外容器、人类可直接用 Obsidian 审计修改，并落实 `assertSafeWikiPath` + `realpath` 越界防护、SHA-256 幂等去重、冲突告警保留（不静默覆盖旧结论）与 `untrustedData: true` 防注入标记。
- **可选插件边界**：默认关闭（`enabled: false`），通过控制台「知识库」页签随时启停；T3 策略中 `wiki_search / wiki_read / wiki_lint` 归为 `read_only`，`wiki_ingest` 归为 `local_write`。
