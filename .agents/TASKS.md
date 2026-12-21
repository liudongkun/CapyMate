# 任务与负责人

状态使用待认领、进行中、待验收、受阻、完成。任务开始前登记 owner 与实际涉及文件，交接时释放或转交。下表路径是候选范围，接手者读代码后调整。

| ID | 任务 | Owner | 状态 | 涉及文件 | 验收条件 |
| --- | --- | --- | --- | --- | --- |
| T0 | 原版 Web 验收 | 用户手动验收，Codex 记录 | 完成 | 本地 .env、服务进程、.agents/STATE.md | 用户已确认聊天成功，Finance 样例完成并刷新可查 |
| L1 | 全应用中文与英文界面及 Language 设置 | Codex | 完成 | apps/mobile/、浏览器控制台语言参数、相关测试及交接文件 | Web 实测中英切换与刷新保留，38 项前端测试、类型检查、改动源码检查及 Web 导出通过，原生实机待验证 |
| T1 | 跨邮件关联同一场面试，处理改期和取消 | Codex | 完成 | packages/domain/、apps/server/src/interviews/、现有任务入口、apps/mobile/、tests/interviews.test.ts | 同公司两场面试仅更新正确的一场，重复和乱序通知有正确结果，旧提醒失效 |
| T2 | 偏好范围与有效上下文 | Antigravity | 完成 | packages/domain/src/memory.ts、apps/server/src/memory/、engine/model.ts、engine/conversation.ts、interviews/、tests/memory.test.ts、tests/evals/memory-context-eval.ts | 这次与以后产生不同结果，改期保留当次例外（B1 M1–M4 全过），留出集 8/8 正确，50 条记忆库 Token 下降 87.6% 且过期泄露为 0 |
| T3 | 事项版本审批与外部写入恢复 | Antigravity | 完成 | packages/domain/src/governance.ts、apps/server/src/governance/、apps/server/src/actions.ts、workspace.ts、interviews/service.ts、app.ts、tests/governance.test.ts、tests/evals/governance-eval.ts | 权限四级策略、旧审批自动失效与 409 拦截（B1 A1 通过，9/10）、outcome_unknown 只读核对恢复（0 重复写）、治理评测 8/8 通过 |
| P1 | Proactive Agent Loop 架构改造（双触发感知 + 统一事件 + 记忆裁决） | Antigravity | 完成 | packages/domain/src/proactive.ts、apps/server/src/proactive/、engine/service.ts、app.ts、tests/proactive.test.ts、tests/evals/proactive-loop-eval.ts | 统一邮件/动态/日程事件，支持 Push+租约 Pull 双触发、记忆驱动 4 级分流与冲突检测、100% 经 T3 审批门禁，评测 5/5 召回与 64.3% 降噪 |
| L2 | 国产大模型接口与国内互联网服务本土化适配 | Antigravity | 完成 | apps/server/src/localization/、packages/integrations/src/china-mail.ts、china-feeds.ts、tanstack-agent.ts、agent.ts、memory/tokens.ts、app.ts、tests/localization.test.ts、tests/evals/localization-eval.ts | 6 家国产模型独立密钥路由、QQ/163(含 RFC 2971 ID)/企业邮 IMAP/SMTP + AES-256-GCM 加密 + T3 审批发信、国内 RSS/Atom + SSRF 防护直连 Proactive Loop，34 项测试与 7/7 评测通过 |
| C1 | KV-Cache 友好型每轮时间戳与跨天时间感知 | Antigravity | 完成 | apps/server/src/engine/temporal.ts、conversation.ts、model.ts、memory/context-builder.ts、apps/mobile/src/chat.tsx、tests/temporal-kvcache.test.ts、tests/evals/temporal-kvcache-eval.ts | System Prompt 100% 静态化、历史轮次时间戳冻结、最新轮次尾部挂载动态时钟与记忆，10 轮跨天评测后续轮次前缀缓存命中率由 1.5% 提升至 85.5% |
| T4 | 固定时间的面试事件回放（首版） | Codex | 完成 | tests/interviews.test.ts | 邀请、改期、重复、乱序、多轮与取消及 API/Worker/重启验证；成本、模型抽取正确率等完整评测留待后续 |
| B1 | 测试当前个人管家能力缺口，确定二开优先级 | Codex | 完成 | tests/evals/、docs/、交接文件 | 10 个独立 sample 探针：5 项符合目标，5 项暴露缺口；未修改生产功能，结论与边界见基线报告 |

T0 完成后推进 T1，从第一条事件序列开始配套 T4。随后完成 T2、T3。T4 的具体文件名由实现者按现有测试结构确定。

## 已完成

C1 · 2026-12-21，Antigravity 在 `liudongkun/seahare` 完成 KV-Cache 友好型每轮时间戳与跨天时间感知并释放负责人。静态化 System Prompt、持久化冻结每轮 `[Sent: ...]` 时间戳、将动态时钟与带日期记忆后置到最新轮次尾部 `<turn_context>`，并透传客户端 `userTimeZone`。25 项测试通过，10 轮跨天压测后续轮次 KV Cache 前缀命中率从 1.5% 升至 85.5%（估算 DeepSeek 输入成本降 72.6%）。复盘见 `docs/INTERVIEW_PREP_LOG.zh-CN.md`。

L2 · 2026-12-21，Antigravity 在 `liudongkun/seahare` 完成国产大模型接口与国内互联网服务本土化适配并释放负责人。新增 6 家国产模型网关独立路由、原生 IMAP/SMTP 国内邮箱客户端（含 163 RFC 2971 ID 握手、UTF-8/GBK 解码与 AES-256-GCM 凭据加密）及国内 RSS/Atom 源（含 SSRF 防护），全链路接入 Proactive Loop 与 T3 审批门禁。34 项回归测试与 7/7 评测通过。复盘见 `docs/INTERVIEW_PREP_LOG.zh-CN.md`。

P1 · 2026-12-21，Antigravity 在 `liudongkun/seahare` 完成 Proactive Agent Loop 架构改造并释放负责人。构建 Event-Driven Push + TaskWorker 租约 Pull 双触发循环，统一邮件/自媒体动态/日程变化事件模型，接入 T2 分层记忆与冲突检测做 4 级决策分流，高风险规划强制经 T3 权限门禁。42 项测试与类型检查通过，14 事件流评测关键召回 100%、即时打扰降 64.3%、重复与越权直写均为 0。复盘见 `docs/INTERVIEW_PREP_LOG.zh-CN.md`。

T3 · 2026-12-21，Antigravity 在 `liudongkun/seahare` 完成权限治理增量并释放负责人。新增四级工具权限策略表、跨模块业务资源版本守护（自动绑定 + 改期失效 + 放行前实时 409 拦截）以及 `outcome_unknown` 外部写入只读核对恢复闭环。64 项测试通过，B1 基线由 8/10 升至 9/10（A1 通过），治理专项评测 8/8 通过。复盘见 `docs/INTERVIEW_PREP_LOG.zh-CN.md`。

T2 · 2026-12-21，Antigravity 在 `liudongkun/seahare`（已对齐 `feat/creative-spaces`）完成分层记忆与上下文工程并释放负责人。新增三层记忆模型、LLM+规则提取、冲突演进链、混合语义召回、分层时间衰减、两阶段 Token 预算上下文构建器，接入面试提醒/聊天/后台任务/API。60 项回归测试与类型检查通过，B1 基线由 5/10 升至 8/10（M1–M4 全过），留出集 8/8 准确且平均 Token 节省 87.6%。复盘手册见 `docs/INTERVIEW_PREP_LOG.zh-CN.md`。

F3 · Codex 已完成并释放负责人。加入按内容分类的图标和简体中文动态摘要，浏览器确认 4 条旧动态可读到译文，原文仍可查看。

F2 · Codex 已完成并释放负责人。重做发现信息流布局与来源摘录展示，Web 窄屏和已读筛选实测通过。

F1 · 2026-12-09，Codex 已完成代码与后端验证并释放负责人。新增兴趣动态、定时发现、反馈及任务联动。真实检索与 34 项相关测试已通过，浏览器点击和真实模型研究任务尚待验收，见 STATE。

S1 · 2026-11-24，Codex 完成并释放负责人。新增持久化空间、侧栏入口、隔离预览和聊天生成／修改工具。31 项回归、类型检查、改动源码 Biome、Web 构建通过；UI 验证创建、改名、编辑和刷新后数据保留，实际模型成功创建及修改空间。范围与边界见 STATE 和 docs/CREATIVE_SPACES.zh-CN.md。

H1 · 2026-11-23，Codex 已完成 `docs/HARNESS_WALKTHROUGH.zh-CN.md`，对照源码说明聊天运行、模型工具循环、后台委派、租约与恢复、MCP、记忆与审批，并串联面试二开路径。29 个本地链接检查通过，Worker 与审批 22 项测试通过。

2026-11-23，Codex 初始化四份协作文件，核对本地配置、服务监听和健康检查。原有未提交改动已记录在 STATE。

2026-11-23，用户确认聊天和 Finance 示例任务及刷新后的记录均验收通过，T0 完成。下一项为 T1，待认领。

2026-11-23，Codex 按用户新要求完成 L1。翻译实现与验证结果见 STATE，下一项功能开发仍为 T1，需用户安排后认领。

2026-11-23，用户要求实现第 2、3 项，Codex 在 feat/interview-tracking 完成 T1 与 T4 首版。新增面试页、样例邮件入口、后台周期跟进、证据与提醒更新、22 条回放及接口测试。自然语言抽取、人工确认应用更改、真实日历写入和推送不在本版范围内。交接后按用户安排继续 T2/T3 或完善面试抽取与确认。

2026-11-23，用户要求先测试最值得二开的方向，Codex 完成 B1。新增可重复运行的能力基线脚本、逐项 JSON 结果和报告；建议先打通自然语言邮件候选抽取与确认，再接入有效偏好，真实日历写入前完成事项版本审批。后端岗位可提前版本审批。未修改生产逻辑，未调用真实模型或外部服务。
