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
| C2 | 长程上下文压缩、旧工具输出卸载、Pre-Compaction Flush 与自编辑记忆 | Antigravity | 完成 | apps/server/src/engine/compaction.ts、memory/implicit.ts、memory/service.ts、engine/conversation.ts、engine/routes.ts、governance/policy.ts、tests/compaction-memory.test.ts、tests/evals/compaction-eval.ts | 三层可逆压缩（24 轮 Token 16,801→966 降 94.3%）、Pre-Compaction Flush（早期 4 偏好 100% 留存）、Turn 25 锚点复用 100% 保 KV Cache、隐式门控 10/10、Letta 自编辑工具接入治理策略且 27 项测试通过 |
| P2 | 端到端主动闭环（N1 自然语言抽取 + 四源内部联动 + 飞书/企微/钉钉 Webhook） | Antigravity | 完成 | apps/server/src/interviews/{natural,events,service,routes}.ts、packages/integrations/src/china-webhook.ts、apps/server/src/proactive/{delivery,service,routes}.ts、feed/service.ts、engine/service.ts、actions.ts、app.ts、tests/proactive-e2e.test.ts | B1 基线 10/10（0 gaps）、N1 10 封对照 10/10（0 误放行）、4 源自动联动（poll 重复 0）、本地真实 HTTP 飞书卡片 HMAC 验签 5/5、Quiet Hours + SSRF 4/4、全仓 157/157 通过 |
| W1/L3 | Web 个人管家控制台与真实 DeepSeek 实网冒烟/KV-Cache 实测 | Antigravity | 完成 | apps/mobile/src/console.tsx、apps/mobile/App.tsx、agent-ui.tsx、locales/zh-CN.ts、packages/domain/src/index.ts、apps/server/src/memory/extractor.ts、tests/evals/live-deepseek-smoke.ts | 4 页签中英双语控制台通过 i18n AST 测试与 Expo Web 打包；真实 DeepSeek 实测 LLM 提取 3/3、压缩 -91.6%、冷启动服务端 KV-Cache 命中 0%→77.6%/75.2% |
| E1 | 内建 Agent 评测实验室与 18 项通用指标全链路观测大屏 | Antigravity | 完成 | packages/domain/src/evals.ts、apps/server/src/evals/{live-runner,service,routes,dashboard}.ts、engine/conversation.ts、tests/evals/{tool-trajectory,redteam-injection}-eval.ts、tests/evals-workbench.test.ts、apps/mobile/src/eval-lab.tsx | 11 套回归 + 18 项通用指标（TTFT/TPOT/TPS/KV-Cache/Pass^3/LLM-as-a-Judge/工具轨迹/步数效率/红队防注入/恢复率/审批率/触达延迟）+ Langfuse 亮暗大屏 + OTel/Langfuse 导出，15 项测试与实网 DeepSeek 验证全过 |
| D1 | 彻底去 CopilotKit / 去 AG-UI SDK 重构（纯本地 SSE + 多会话持久化） | Antigravity | 完成 | packages/domain/src/chat.ts、apps/server/src/{config,agent,threads,app,workspace}.ts、engine/{tanstack-agent,conversation,model,compaction,temporal}.ts、demo/{entry,model}.ts、apps/mobile/{App.tsx,index.js,src/chat-client.tsx,src/chat.tsx,src/threads.tsx}、package.json、apps/mobile/package.json | 彻底删除 6 个 `@copilotkit/*` 与 `@ag-ui/*` 包，去掉 `CPK_INTELLIGENCE_API_KEY`，直连 `@tanstack/ai` + Hono `streamSSE` + 自有 PGlite/PG 多会话，128/128 测试、tsc、Biome 与实网 SSE E2E 全过（已提交 `fedada1`） |
| D2 | Docker 容器化（api + Nginx SSE 反代）与 `192.168.5.7` 首版部署 | Antigravity | 完成 | .dockerignore、Dockerfile、deploy/nginx.conf、docker-compose.yml、.env.docker.example、apps/mobile/src/api.ts | 本地 Docker 文件与同源打包已通过并提交（`4e87e5c`、`c69aa60`）；`192.168.5.7` 双容器已上线 `healthy`，`/api/health`、`WEB=200`、`EVAL=200` 及容器内 DeepSeek 直连均已验证 |
| W2/W3 | 可选 `LLM Wiki` 编译型知识库插件（多步编译 + 双向反链 + 外部 Vault 同步） | Antigravity | 完成 | packages/domain/src/wiki.ts、apps/server/src/wiki/{service,routes}.ts、engine/{service,conversation}.ts、governance/policy.ts、app.ts、apps/mobile/src/{wiki-panel,console}.tsx、locales/zh-CN.ts、tests/wiki.test.ts | 默认关闭可选开关、三层 Markdown 目录、多步关联读页 + 交叉编译 + 自动双向反链 + stub 自愈 + `WIKI_EXTERNAL_VAULT_DIR` 安全同步、SHA-256 去重、路径穿越防护、T3 权限登记、控制台「知识库」页签；tsc（根+mobile）、Biome 与 16/16 测试通过 |
| U1 | Muse 风格桌面 Web 布局与私有 `SOUL.md` / `MEMORY.md` 上线 | Antigravity | 完成 | apps/mobile/App.tsx、src/{companion-panel,desktop-threads-drawer,settings-modal,chat}.tsx、locales/zh-CN.ts | 默认收起右侧面板 + 56px 左侧细栏 + 可展开会话/搜索抽屉 + 两栏设置弹窗 + 右栏 4 页签（动态/批准/身份/邮件）+ 修复 `PUT /api/persona/:kind`；23/23 测试、tsc、Biome 全过；已部署至 `192.168.5.7:8081` 并私密导入用户 `SOUL.md`/`MEMORY.md` |
| U2 | 左侧悬停气泡/快捷键与 Muse 1:1 两栏 `资源库`（移除旧桌面 `应用` 页） | Antigravity | 完成 | apps/mobile/App.tsx、src/library-screen.tsx、locales/zh-CN.ts | 全图标白底悬停气泡 + `Ctrl+J`/`Ctrl+K`/`Ctrl+,`/`Esc` 快捷键 + 非聊天页左上角头像回归 + 两栏 `资源库`（方案 B）；Biome、tsc（根+mobile）、i18n 6/6 全过；已热更新上线 `192.168.5.7:8081` |
| P3 | 主动简报直插主聊天流（天气/AQI/日程/邮件到期） | Antigravity | 完成 | packages/domain/src/proactive.ts、apps/server/src/{threads,engine/service}.ts、proactive/{service,routes}.ts、apps/mobile/src/settings-modal.tsx、tests/persona-proactive.test.ts | `appendToMainChat` 幂等注入 + `notify`/`act_plan`/`flushDigest` 同步主聊天 + `POST /api/proactive/briefing/send` 真实数据每日简报 + 设置一键触发；29/29 测试、tsc、Biome 全过（天气/AQI 源随 I1 外部接入） |
| M2 | `MEMORY.md` 全量注入与对话后自动整理提议 | Antigravity | 完成 | apps/server/src/persona/{service,routes}.ts、engine/conversation.ts、apps/mobile/src/companion-panel.tsx、tests/persona-proactive.test.ts | 20K 智能注入完整保留 13.7K `MEMORY.md`（超限按节置顶与词法排序）+ 对话后去重生成提案 + 右栏 `身份` 页 `采纳/忽略` 写回磁盘；29/29 测试全过 |
| I1 | 真实连接器与多模态扩展（邮箱/浏览器/生图） | Antigravity | 受阻 | apps/server/src/localization/、docker-compose.yml、apps/mobile/src/library-screen.tsx | 需用户提供 QQ/163/Gmail 授权或 OAuth、确认是否在 `192.168.5.7` 启动浏览器 worker（占用 `/` 空间需挂 `/home-nv1`）、以及图片生成 API 配置（后续用 Expo 推进 iOS 端） |
| R1 | 多模型路由与兜底（Cascade / Fallback / 熔断） | 待认领 | 待认领 | apps/server/src/localization/llm-providers.ts、apps/server/src/engine/tanstack-agent.ts、apps/server/src/evals/ | 按任务复杂度路由主/备模型（简单摘要走便宜小模型），主模型超时/429/5xx 自动切换备用与熔断，切换前后跑 E1 回归保证工具调用不退化 |
| L3 | 极简统一三层 Loop 内核（`engine/loop/`） | Antigravity | 完成 | apps/server/src/engine/loop/{types,core,subagents,schedules}.ts、tanstack-agent.ts、model.ts、service.ts、conversation.ts、governance/policy.ts、proactive/service.ts、tests/three-layer-loop.test.ts | 4 文件各 ≤130 行、零新依赖：KV-Cache `<turn_context>` 修复 + 运行时重复调用熔断 + 读写并串行 + 4 角色子智能体与 `depth<=2` + 幂等过期检测 `HandoffCard` + `schedule_reminder` + IANA 时区简报；全套回归、`tsc`、Biome 全过（3 笔本地提交，待确认推送与部署） |
| A2 | BYOK（方案 A）+ 管理员非敏感用量看板 + Altare 邀请码门禁 | Antigravity | 完成 | apps/server/src/llm/user-config.ts、apps/server/src/engine/{tanstack-agent,service,conversation,model}.ts、apps/server/src/{wiki/service,feed/translation,feed/service,app}.ts、apps/mobile/src/{settings-modal,locales/zh-CN}.ts、tests/byok-and-admin.test.ts | `AES-256-GCM` 加密存用户 Key、仅管理员兜底服务器 Key（`wiki/feed/chat/tasks` 全链路封堵）、SSRF 校验、`GET/PUT/DELETE/test /api/auth/llm-key`、管理员账号用量统计看板、Altare 启用 `SIGNUP_INVITE_CODE`；34/34 测试、根+移动 `tsc`、Biome 全过 |
| A1 | Altare 单端口静态托管（`WEB_DIST_DIR`）与 `SESSION_SIGNING_KEY` | Antigravity | 完成 | apps/server/src/{config,auth,app}.ts、tests/single-port-hosting.test.ts、.env.example、.gitignore、AGENTS.md | 单 Node 进程同时提供 Web 静态资源 + `/api/*` + `/eval-dashboard`（`immutable` 缓存、SPA fallback、防穿越），`SESSION_SIGNING_KEY` 去本地密钥文件依赖；12/12 测试、`tsc`、Biome 全过（待用户确认推送 GitHub 并在 Altare 配置 `cloudflared`） |
| M3 | 多用户账号注册管控 + 移动端登录/动态服务器地址 + TrollStore 构建流 | Antigravity | 完成 | apps/server/src/{auth,config,app}.ts、apps/mobile/{App.tsx,app.json,src/{api,auth-storage,auth-storage.web,auth-screen,settings-modal,eval-lab,screens}.tsx,src/locales/zh-CN.ts}、.github/workflows/build-ios-ipa.yml、tests/multi-user-auth.test.ts | `scrypt` 密码哈希、并发安全首位管理员、每账号独立 `owner` 租户、邀请码/`ALLOW_SIGNUP`、禁用即吊销会话、管理员后台、移动端持久化会话与动态服务器地址、iOS ATS 放行与 TrollStore 无签名 IPA workflow；33/33 测试、根+移动 `tsc`、Biome 全过（macOS IPA 打包待推 GitHub 后实跑） |
| S2b | TaskWorker 与 maintenance 自适应退避（Neon Scale-to-Zero） | Antigravity | 完成 | apps/server/src/{config,app}.ts、apps/server/src/engine/{worker,service}.ts、tests/{engine,config}.test.ts、.env.example、.env.docker.example | 托管 Postgres 默认 30m 空闲退避与维护周期（预估 `~30 CU-h/月`），PGlite 保持 1s/60s，本进程入队/审批 `wake()` 即时唤醒、`maintain()` 轻戳不重置退避、定时任务精准休眠；56/56 测试、`tsc`、Biome 全过 |
| S2 | 托管 PostgreSQL (pgvector) + Redis 迁移 | Antigravity | 完成 | apps/server/src/{redis,db,config,rate-limit,agent,app}.ts、scripts/{migrate-db,check-cloud-db}.ts、tests/redis-and-pg.test.ts、package.json、.env.example、.env.docker.example | 零依赖 `redis://`/`rediss://` 客户端、Neon PG SSL 严格校验、Lua CAS 分布式会话锁、Lua 原子限流、Pub/Sub `stop()` 广播、`DIRECT_URL` 迁移（已安装 `pgvector 0.8.7` 与 `records` 表）及实网 `db:check` 全绿（PG 热连接 488ms、Redis TLS 热连接 477ms） |
| T4 | 固定时间的面试事件回放（首版） | Codex | 完成 | tests/interviews.test.ts | 邀请、改期、重复、乱序、多轮与取消及 API/Worker/重启验证；成本、模型抽取正确率等完整评测留待后续 |
| B1 | 测试当前个人管家能力缺口，确定二开优先级 | Codex | 完成 | tests/evals/、docs/、交接文件 | 10 个独立 sample 探针：5 项符合目标，5 项暴露缺口；未修改生产功能，结论与边界见基线报告 |

T0 完成后推进 T1，从第一条事件序列开始配套 T4。随后完成 T2、T3。T4 的具体文件名由实现者按现有测试结构确定。

## 已完成

S2 · 2026-12-25，Antigravity 在 `liudongkun/seahare` 完成托管 PostgreSQL（Neon）与 Redis（Upstash）代码接入并释放负责人：新增零依赖 `node:net`/`node:tls` RESP2 客户端 `apps/server/src/redis.ts`（支持 `redis://` 与 `rediss://` TLS、`AUTH`、鉴权失败自动关 socket、Lua CAS `releaseLock`、Lua 原子单命令 `incrWithWindow` 节省 Upstash 额度、独立 socket 懒订阅 Pub/Sub）、Neon SSL 严格校验与连接池调优（`apps/server/src/db.ts`）、跨实例会话并发锁与 `stop()` 广播（`apps/server/src/agent.ts`）、Redis 限流及断连降级内存桶（`apps/server/src/rate-limit.ts`）、`/api/health` 暴露非敏感 `database`/`redisConfigured` 字段，并新增 `scripts/check-cloud-db.ts` 与 `tests/redis-and-pg.test.ts`。Biome、`tsc --noEmit` 与 5 套 43 项测试全部通过（真实 Neon/Upstash 实网连测与 `pgvector` 开启待用户填 `.env` 执行）。

D1 · 2026-12-21，Antigravity 在 `liudongkun/seahare` 完成方案 B 彻底去 CopilotKit / 去 AG-UI SDK 重构并释放负责人。删除全部 6 个 `@copilotkit/*` 和 `@ag-ui/*` 依赖及 `CPK_INTELLIGENCE_API_KEY` 强制依赖，自研 `packages/domain/src/chat.ts`、`apps/server/src/threads.ts`、直连 `@tanstack/ai` 的 `tanstack-agent.ts`、Hono 原生 `streamSSE` 网关与前端 `chat-client.tsx`。16 套 128 项测试、tsc（根+mobile）、Biome 全过，实网 DeepSeek SSE 首字 403ms / 22 增量帧。

E1 · 2026-12-21，Antigravity 在 `liudongkun/seahare` 完成内建 Agent 评测实验室与 18 项通用指标全链路观测大屏（`GET /eval-dashboard`）并释放负责人。整合 11 套回归套件（新增工具选择/Schema/步数效率与 8 向量红队防注入）、实时流式 TTFT/TPOT/TPS/KV-Cache/成本遥测、Pass@1/Pass^3 实测与批量 DeepSeek LLM-as-a-Judge 忠实度打分、运行时冗余调用监测、故障恢复/审批采纳/主动触达延迟统计，以及 3 栏甘特瀑布流与 OTel/Langfuse 导出。实网 3 轮压测 Pass^3 100%、Judge 5.0/5（0% 幻觉）、红队 8/8 拦截；15 项测试、tsc 与 Biome 全过。复盘见 `docs/INTERVIEW_PREP_LOG.zh-CN.md`。

W1/L3 · 2026-12-21，Antigravity 在 `liudongkun/seahare` 完成 Web 个人管家控制台（4 页签双语可视化管理记忆/主动推送/权限治理/本土化网关）与真实 DeepSeek 实网评测并释放负责人。i18n 6/6、memory 7/7、tsc 与 Expo Web 打包全过；真实 `deepseek-chat` 实测 LLM 提取 3/3、LLM 压缩 -91.6%、服务端真实 `prompt_cache_hit_tokens` 从 Naive 0% 升至 77.6%（Turn 2）/ 75.2%（Turn 3）。复盘见 `docs/INTERVIEW_PREP_LOG.zh-CN.md`。

P2 · 2026-12-21，Antigravity 在 `liudongkun/seahare` 完成端到端主动闭环并释放负责人：新增双语自然语言面试邮件抽取器与人工确认接口使 B1 基线达到 10/10（0 gaps）；打通 Interview/Feed/Monitor/Calendar Action 四源内部事件总线自动联动 Proactive Loop；落地飞书/企微/钉钉/通用 Webhook 实时外推（HMAC 签名、AES-256-GCM 密文存储、SSRF 防护、Quiet Hours 与高危突破）。全仓 18 套 157 项回归测试全过，P2 评测 10/10 + 4/4 + 5/5。复盘见 `docs/INTERVIEW_PREP_LOG.zh-CN.md`。

C2 · 2026-12-21，Antigravity 在 `liudongkun/seahare` 完成长程上下文压缩、旧工具输出卸载、Pre-Compaction Memory Flush、回合后隐式记忆挖掘与 Letta 风格自编辑记忆并释放负责人。27 项测试与类型检查通过；24 轮长会话基准上下文 Token 由 16,801 降至 966（-94.3%），早期 4 条关键偏好 100% 留存，Turn 25 锚点复用前缀重合度 100%，隐式记忆门控 10/10。复盘见 `docs/INTERVIEW_PREP_LOG.zh-CN.md`。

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
