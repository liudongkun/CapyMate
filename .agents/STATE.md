# 当前状态与交接

最近核对日期为 2026-12-26，核对者 Antigravity。本文件用于多 Agent 与用户轮流接手，每完成一个可验证步骤后更新。

## 最新交接：L3 极简统一三层 Loop 内核（`apps/server/src/engine/loop/`）

- 基于 `ecf5efb` 分 3 笔小提交重写编排内核（保留 `TaskWorker` 租约底座与 `memory / governance / wiki / auth / llm / redis` 业务模块，零新依赖、零新表）：
  - **Phase 1（`70a0421` · 第 1 层工具 Loop）**：新建 `engine/loop/types.ts`（56 行）与 `engine/loop/core.ts`（112 行）。将动态 `input.context` / `input.state` 从 `systemPrompts` 移至最新 user 尾部 `<turn_context>`（修复 KV-Cache 局部失效）；接入 `createLoopGuard()` 运行时重复同参数调用熔断与 `wrapToolsWithGuard()` 读写并串行保护；提示词 `OpenFuse` 更新为 `CapyMate`。
  - **Phase 2（`e409a9b` · 第 2 层任务 Loop）**：新建 `engine/loop/subagents.ts`（127 行）。定义 4 个角色隔离工具集（`general / researcher / space_builder / browser`）、硬上限 `MAX_SUBAGENT_DEPTH = 2` 防套娃；在 `service.ts:publishOutcome` 打通 `formatHandoffCard()` → `threads.appendToMainChat()` 幂等注入主对话（已取消/取代标记 `[已过期·仅供参考]`）。
  - **Phase 3（第 3 层生活 Loop）**：新建 `engine/loop/schedules.ts`（127 行）。新增 `schedule_reminder` 工具（登记入 T3 `governance/policy.ts` `local_write`），复用 `TaskWorker` 支持一次性延迟或周期检查（含 `maxRuns` 自动收尾 + 0 Token 纯提醒 / 可选 `runWithModel` + Handoff 注入）；`ProactiveService` 每日 `08:00` 简报与日期标题改为 `localDateAndHour()` 用户 IANA 时区计算（默认 `Asia/Shanghai`）。
- **验证证据**：
  - `engine/loop/` 4 个文件全控制在 `≤130` 行，Biome **0 报错**、根 `tsc --noEmit` **0 报错**。
  - 回归覆盖：`temporal-kvcache` / `compaction-memory` / `conversation-sdk` / `agent-api` / `model-worker` / `workflows` / `persona-proactive` / `governance` / `proactive` / `proactive-e2e` / `engine` / `three-layer-loop` 全绿（注：`temporal-kvcache`、`compaction-memory`、`model-worker` 历史测试合成 `owner` 适配 BYOK 方案 A 鉴权策略）。
- **下一步**：待用户确认是否推送这 3 笔本地提交到 GitHub 并热更新 Altare。本轮完成并释放负责人。

## 前一里程碑：A2 BYOK（每用户自带 Key，方案 A）+ 管理员数据看板 + Altare 内测邀请码

- 基于 `3ef2946` 完成多租户 BYOK 计费隔离与管理员非敏感数据看板：
  - **`apps/server/src/llm/user-config.ts`**：新增按 `owner` 隔离的 `UserLlmService`，复用 `packages/integrations/src/vault.ts` 的 **`AES-256-GCM`** 加密存储用户自有 API Key（`llm-settings/default`），绝不回显明文（仅返回脱敏 `keyPreview`）；支持 6 家国产预设 + OpenAI + 自定义 OpenAI 兼容 HTTPS 接口（复用 SSRF 防护拦截内网/环回/元数据地址）；新增按 `owner` 轻量调用与估算 Token 统计（`llm-usage/summary`）。
  - **方案 A 严格隔离**：仅 `admin`（与旧 `local-user`）可回退使用服务器 `DEEPSEEK_API_KEY`；普通用户必须自带 Key，否则聊天返回 `400 byok_key_required`、后台任务暂停等待填写，且 `wiki/service.ts` 与 `feed/translation.ts` 同步封堵偷用服务器 Key。
  - **接口与前端（`apps/server/src/app.ts`、`apps/mobile/src/settings-modal.tsx`、`zh-CN.ts`）**：新增 `GET/PUT/DELETE /api/auth/llm-key` 与 `POST /api/auth/llm-key/test`；`GET /api/admin/users` 返回各用户非敏感 `stats`（`threads / tasks / memories / files / hasOwnKey / llmProvider / llmModel / requests / promptTokens / completionTokens / lastUsedAt`，不含聊天正文与 Key）；`设置 → 账户` 新增「我的模型 API（BYOK）」卡片与管理员统计看板。
- **验证证据**：
  - `biome check`：**0 报错 0 警告**；根项目 `tsc --noEmit`：**0 报错**；移动端 `tsc --noEmit`：**0 报错**。
  - 测试：`tests/byok-and-admin.test.ts`（2/2）+ `apps/mobile/test/i18n.test.ts`（6/6）+ 前次同轮 `agent-api` / `feed` / `multi-user-auth` / `wiki`（26/26）= **34 / 34 全部通过**。
- **下一步**：推送至 GitHub 并在 Altare 保留既有 `cloudflared` 隧道进程（保持公网 URL 不变），热更新 `node` 服务并开启 `SIGNUP_INVITE_CODE` 内测门禁。本轮完成并释放负责人。

## 前一里程碑：A1 单端口静态前端托管（`WEB_DIST_DIR`）与 `SESSION_SIGNING_KEY`（Altare 裸跑适配）

- 基于 `e7dc3dc` 完成 Altare 单容器裸跑 Node 所需的最小适配（未推送 GitHub）：
  - **`apps/server/src/{config,app}.ts`**：新增可选 `WEB_DIST_DIR`；仅在目录存在 `index.html` 时启用静态托管（避免影响 Docker Compose），支持 MIME、`_expo/static/*` `immutable` 缓存、SPA fallback、防路径穿越（`resolve`/`relative`），且跳过 `/api/*`；将全局 `Cache-Control: no-store` 挪至 `await next()` 后且不覆盖显式设置。
  - **`apps/server/src/{config,auth}.ts`**：新增可选环境变量 `SESSION_SIGNING_KEY`（设置后不依赖本地 `DATA_DIR/session-signing-key` 文件，容器重启不断链）。
  - **`.gitignore` / `AGENTS.md` / `.env.example`**：`.gitignore` 新增 `*.env` 覆盖本地 `capymate-altare.env`（已生成于本地且 22/22 项就绪、DeepSeek Key 校验 HTTP `200`，未入库）；`AGENTS.md` 新增「动手前先回复确认」规则。
- **验证证据**：
  - `biome check`：**0 报错**；`tsc --noEmit`（根项目）：**0 报错**。
  - 测试：`tests/single-port-hosting.test.ts`（2/2，覆盖 HTML/`immutable`/SPA/防穿越/`/api/*` 隔离/`SESSION_SIGNING_KEY`）+ `multi-user-auth` + `config`（10/10）= **12 / 12 全部通过**。
- **下一步（待用户确认推送）**：推送本地 11 笔提交至 GitHub → 在 Altare（`sg-sgp10.altare.global:26324`）执行 `git pull`、`EXPO_PUBLIC_API_URL=same-origin pnpm build:web`、`pnpm build:server`、上传 `.env`（`WEB_DIST_DIR=apps/mobile/dist/web`）并试跑 **`cloudflared`（方案 A）** 免费公网 HTTPS 隧道。本轮完成并释放负责人。

## 前一里程碑：M3 多用户账号与权限管控 + 移动端登录/动态服务器地址 + TrollStore IPA 构建流

- 基于 `a2fcb74` 完成多用户账号体系（零新增依赖）与移动端 iPhone 连接准备：
  - **后端多用户鉴权与管控（`apps/server/src/{auth,config,app}.ts`、`.env.example`、`.env.docker.example`）**：
    - 保留原有 `POST /api/session`（`local-user` / `OPENFUSE_ACCESS_KEY`）100% 向后兼容。
    - 新增 `scrypt` 异步随机盐哈希 + `timingSafeEqual` 校验；原子首位管理员抢占（`system/auth-meta/first-admin`）；每账号独立租户 `owner: "user:<uuid>"`（复用全库 `owner` 复合主键与哈希隔离目录）；7 天会话令牌。
    - 新增公开接口 `GET /api/auth/config`、`POST /api/auth/register`、`POST /api/auth/login`，鉴权接口 `GET /api/auth/me`、`POST /api/auth/change-password`，管理员管控接口 `GET/POST /api/admin/users` 与 `PATCH /api/admin/users/:username`（**禁用账号或重置密码立即吊销该用户全部活跃会话**，防自我禁用/降权）。
    - 新增注册门禁 `ALLOW_SIGNUP` 与 `SIGNUP_INVITE_CODE`（首个账号始终允许并自动成为管理员）。
  - **移动端与 Web 认证及动态地址切换（`apps/mobile/`）**：
    - 新增 `auth-storage.ts` / `auth-storage.web.ts` 持久化 `token` 与自定义 `apiUrl`（启动自动调用 `/api/auth/me` 恢复会话，退出调 `DELETE /api/session`）。
    - `api.ts` 支持运行时 `setApiUrl()` / `getApiUrl()`（`eval-lab.tsx` 与 `screens.tsx` 同步切换）。
    - 新增 `auth-screen.tsx`（`登录 / 注册 / 访问密钥` 三页签 + 可折叠 **`服务器地址`** 配置与在线状态探针）。
    - `settings-modal.tsx` 新增 `Account`（`账户`）页签：个人信息、修改密码、以及管理员专属账号列表（新建、禁用/启用、设管理员/普通用户、重置密码）；`zh-CN.ts` 补齐全部译文（无重复键）。
  - **iPhone / TrollStore 准备**：
    - `apps/mobile/app.json` 增加 `ios.infoPlist.NSAppTransportSecurity`（允许局域网/Tailscale HTTP 访问）。
    - 新增 `.github/workflows/build-ios-ipa.yml`（手动触发 `workflow_dispatch`，`macos-latest` 导出无签名 `CapyMate-unsigned.ipa` 供 TrollStore 安装；**尚未推送到 GitHub、尚未在 macOS runner 实际跑过**）。
- **验证证据**：
  - `biome check`：**0 报错 0 警告**；根项目 `tsc --noEmit`：**0 报错**；移动端 `tsc --noEmit`：**0 报错**。
  - 测试：`tests/multi-user-auth.test.ts`（2/2，覆盖并发首位管理员、租户隔离、重复用户名 409、非管理员 403、禁用即刻吊销会话、邀请码门禁、重置/改密与旧 `/api/session` 兼容）+ `apps/mobile/test/i18n.test.ts`（6/6）+ 前次同轮 `agent-api` / `config`（25/25）= **33 / 33 全部通过**。
- **下一步**：推送本地提交到 GitHub 后可手动触发 `Build Unsigned iOS IPA (TrollStore)` 验证 `.ipa` 打包，或将 `192.168.5.7` 线上容器升级至含多用户账号的新版本。本轮完成并释放负责人。

## 前一里程碑：S2b `TaskWorker` 与 `maintenance` 自适应退避（兼容 Neon Scale-to-Zero）

- 基于 `7003e41` 消除 1 秒固定轮询和 60 秒维护循环对托管 PostgreSQL（Neon）免费计算小时额度的消耗：
  - **`apps/server/src/engine/worker.ts`**：以单 `setTimeout` 调度替换固定 `setInterval(..., 1000)`，新增 `idlePollMs`、`wake({ resetBackoff })` 与只读 `currentDelayMs`。空闲时指数退避（`1s → 2s → 4s → ... → idlePollMs`）；存在未来 `scheduled` / `running` 租约 / `waiting_approval` 过期时间时精准休眠至最近到期点（上限 `idlePollMs`）；任务完成立即续检一次队列防止积压饥饿。
  - **`apps/server/src/config.ts`、`.env.example`、`.env.docker.example`**：新增 `TASK_WORKER_POLL_MS`、`TASK_WORKER_IDLE_MS`、`MAINTENANCE_INTERVAL_MS` 正整数校验配置。设置 `DATABASE_URL` 时空闲轮询与维护间隔默认自动切至 **`1,800,000 ms`（30 分钟）**（按 Neon 5 分钟自动休眠、`0.25 CU` 估算：`720 × (5/30) × 0.25 ≈ 30 CU-h/月`，较原先 `180 CU-h/月` 降 **83%**）；未设 `DATABASE_URL` 的本地 PGlite 保持 **`1s / 60s`**。
  - **`apps/server/src/engine/service.ts` & `apps/server/src/app.ts`**：在 `createTask`、`control(resume/retry)`、`answer`、`trackInterviewMail`、`activateMonitor`、`controlMonitor` 及 `POST /api/actions/:id/decide` 接入 **`worker.wake()`**（本进程 **0 ms** 即时唤醒）；`maintain()` 结束后调用 **`worker.wake({ resetBackoff: false })`** 仅趁库已热检查一次、不重置空闲退避。
- **验证证据**：
  - `biome check`：**0 报错**；`tsc --noEmit`（根项目）：**0 报错**。
  - 测试 `tests/engine.test.ts`（11/11，含指数退避、`poke` 不重置、`wake` 即时唤醒与定时精准休眠）+ `config` / `proactive` / `agent-api` / `workflows`（45/45）共 **56 / 56 全部通过**。
- **备注与下一步**：本轮改动仅在本地提交，实验室 `192.168.5.7` 线上容器仍运行旧版 `b986507` + PGlite；后续按用户指示决定何时部署云端或推送远端。本轮完成并释放负责人。

## 前一里程碑：S2 托管 PostgreSQL（Neon）+ Redis（Upstash）零依赖接入与加固

- 基于 `64d1557`（本地领先 `origin/liudongkun/seahare` 6 笔，未推送）完成 **`S2`** 代码接入与并发边界加固：
  - **零依赖 RESP2 客户端（`apps/server/src/redis.ts`）**：基于 `node:net` / `node:tls` 实现，兼容本地 `redis://` 与 Upstash `rediss://` TLS；含 `AUTH`/`SELECT`、鉴权失败关闭 socket、`close()` 清理 pending 定时器、Lua CAS `releaseLock(key, token)`（防超时后误删他实例锁）、Lua 原子 `incrWithWindow(key, windowMs)`（1 条 Redis 命令兼顾原子 TTL 与节省 Upstash 50 万/月免费额度）、独立 socket 懒订阅 `SUBSCRIBE`/`PUBLISH`。
  - **Neon Serverless PG 适配（`apps/server/src/db.ts`）**：`createPool()` 对 `*.neon.tech` 或 `sslmode=require|verify-full|verify-ca` 自动启用 `ssl: { rejectUnauthorized: true }`，调优 `max: 5`、`connectionTimeoutMillis: 15_000`、`idleTimeoutMillis: 30_000`。
  - **运行时与健康检查（`config.ts`、`rate-limit.ts`、`agent.ts`、`app.ts`、`.env.docker.example`）**：`REDIS_URL`/`DATABASE_URL` 去空白解析；`rateLimit` 优先走 Redis Lua 原子计数并在异常时平滑降级内存桶；`createLocalChatRuntime` 接入 `tryAcquire`（`SET capymate:lock:thread:<key> <runId> EX 180 NX`）与 `releaseLock`（持有 token 才删锁）及 `capymate:stop` Pub/Sub 跨实例停止广播；`GET /api/health` 新增非敏感字段 `database: "postgres" | "pglite"` 与 `redisConfigured: boolean`。**不轮询 Redis**（`TaskWorker` 仍轮询 PostgreSQL），避免空耗 Upstash 免费额度。
  - **云端冒烟校验与迁移脚本（`scripts/check-cloud-db.ts`、`scripts/migrate-db.ts`、`package.json`）**：`db:migrate` 优先读取 `DIRECT_URL`（回退 `DATABASE_URL`）幂等执行 `CREATE EXTENSION IF NOT EXISTS vector;` 与 `records` 建表；`db:check` 分别测试 `DATABASE_URL` / `DIRECT_URL` 的 `SELECT 1` 与 `REDIS_URL` 的 TLS `PING` / CAS 锁 / Lua 限流，不回显任何连接串/密钥。
- **验证证据（本地代码 + 实网 Neon/Upstash 验收，零凭据入库）**：
  - `biome check`：**0 报错**；`tsc --noEmit`（根项目）：**0 报错**。
  - 单元测试：`tests/redis-and-pg.test.ts` + `config` + `persistence` 共 **17 / 17 通过**（存在本地 `.env` 时仍全绿）；连同前次同轮 `rate-limit` / `agent-api` 共 **43 / 43** 覆盖。
  - **实网 Neon（ap-southeast-1）迁移 `db:migrate`**：`source: DIRECT_URL`、`latencyMs: 7274`、**`pgvector 0.8.7` 已安装**、`records` 表已创建（`0` 行）。
  - **实网联通 `db:check`**：`DATABASE_URL`（Pooled）与 `DIRECT_URL`（Direct）均 `PostgreSQL 18.7` / `SELECT 1: true`（冷连接含 TLS 握手 `3940 ms` / `3567 ms`，**热连接 `488 ms`**）；Upstash `REDIS_URL`（`tls: true`）`PING: PONG`（冷连接 `2263 ms`，**热连接 `477 ms`**），`lockOk / roundTripOk / casReleaseOk / luaRateLimitOk` 全部 `true`。
  - `.gitignore` 第 5 行已包含 `.env`，本地 `.env` 未追踪未提交。
- **下一步**：如需把 `192.168.5.7` 线上容器也切到 Neon + Upstash（并迁入现有 PGlite `records` / `SOUL.md` / `MEMORY.md` / Wiki），或推送本地提交至 GitHub，再另行确认。
- 本轮完成并释放负责人。

## 前一里程碑：M2 `MEMORY.md` 20K 智能注入与待确认提案 + P3 主动简报直插主聊天

- 基于 `f0bc187` 完成两项核心能力差距（`I1` 外部凭据与浏览器 worker 留待用户配置授权码/决定是否启动）：
  - **M2（`apps/server/src/persona/{service,routes}.ts`、`engine/conversation.ts`、`apps/mobile/src/companion-panel.tsx`）**：
    - 新增 `selectMemoryPromptBlock(content, query, 20_000)`，≤20,000 字符（含当前 `13,671` 字符 `MEMORY.md`）**100% 完整注入不截断**，超限时置顶核心段落并按词法重叠度择优筛选且标注省略块数；`SOUL.md` 上限由 `3,000` 升至 `6,000`。
    - 新增可审阅记忆提案队列（`agent-persona-proposals`）：回合结束后若命中 `hasImplicitMemoryCue` 则自动去重排队写入提案，右栏 `身份` 页仅在存在待审提案时浮现 **`采纳 / 忽略`** 卡片，**永不静默覆写 `MEMORY.md`**；采纳后自动归入 `Facts / Preferences / Commitments` 分区并镜像到服务器磁盘。
  - **P3（`packages/domain/src/proactive.ts`、`apps/server/src/threads.ts`、`engine/service.ts`、`proactive/{service,routes}.ts`、`apps/mobile/src/settings-modal.tsx`）**：
    - `ThreadService` 新增幂等 `appendToMainChat`，挂载到 `AgentService.threads`。
    - `ProactiveService` 在 `notify` / `act_plan` / `flushDigest` 时同步向主聊天插入简洁气泡，并新增 `sendDailyBriefing`（`POST /api/proactive/briefing/send`）按真实日程/未读邮件/待审批/进行中目标生成每日简报写入主聊天与可选 Webhook（定时循环启用后每天 08:00 后自动幂等触发一次）。
    - `设置 → 消息渠道` 新增 **`立即推送今日简报到主聊天`** 一键按钮。
- 验证证据：`biome check`（12 文件）**0 报错**、`tsc --noEmit`（根项目 + `apps/mobile`）**0 报错**、`tests/persona-proactive.test.ts` + `proactive-e2e.test.ts` + `agent-api.test.ts` + `i18n.test.ts` 共 **29 / 29 全部通过**。

## 前一里程碑：U3 桌面端全量视觉对齐（Muse 8 项细节）与图片上传/语音输入/亮暗主题

- 完成除原生 iOS 外全部 8 项桌面视觉对齐与交互增强（核心能力差距 `P3 / M2 / I1` 已登记至 `.agents/TASKS.md` 待下一轮推进）：
  - **主题与外观（`apps/mobile/src/theme.ts`、`settings-modal.tsx`）**：新增零依赖外部 Store，支持 **`浅色 / 深色 / 跟随系统`** 三档实时切换（同步 `document.body` 背景与 `colorScheme`）+ **6 种主题色圆点**（天空蓝/樱花粉/雾霭紫/暖阳橙/薄荷绿/石墨黑）持久化至 `localStorage`；`设置 → 通用` 新增真实 **`使用情况`** 卡片（会话数、记忆条目、文件数、评测 Token）。
  - **居中时间戳与工具卡收敛（`packages/domain/src/chat.ts`、`chat-client.tsx`、`chat.tsx`）**：`userMessageSchema / assistantMessageSchema` 新增可选 `createdAt`；聊天流跨天或间隔 >10min 自动渲染居中淡灰时间戳（兼容旧 `user-<epochMs>-...` ID）；修复 `查看agent progress` 漏译（`t("View {0}", { "0": t(name) })`），将 `SpaceToolCard / ServerToolCard / list_spaces / read_interviews` 收敛为轻量圆角胶囊 `CompactToolPill`。
  - **悬停动作与虚线决策卡（`chat.tsx`、`jev-tool-card.tsx`）**：AI 消息悬停右侧浮现 `复制 / 引用回复 / ···` 小图标；`present_choices` 澄清按钮改为 Muse 风格圆角虚线框选项按钮。
  - **纯头像顶部 + 身份页减负（`App.tsx`、`companion-panel.tsx`）**：聊天顶部居中仅保留 `40px` 圆头像，悬停才弹 `CapyMate` 与任务浮层；右栏 `身份` 页移除底部冗余说明卡并增强红/蓝渐变卡光晕质感；`动态 / 点子 / 目标` 统一 28px 粗体标题与主题画布。
  - **真实图片上传 + 语音输入（`apps/server/src/files.ts`、`app.ts`、`details.tsx`、`chat.tsx`）**：服务端新增 `importImage`（魔数校验 PNG/JPEG/WebP/GIF，≤8MB，按真实 `mimeType` 输出），聊天 `+` 菜单支持直接上传图片/PDF 并实时进入 `资源库 → 图片` 且支持弹窗预览；输入框为空时右侧切换为 Web Speech `Mic` 语音输入按钮（Chrome/Edge）。
- 验证证据：`biome check`（14 文件）**0 报错 0 警告**、`tsc --noEmit`（根项目 + `apps/mobile`）**0 报错**、`i18n.test.ts` + `agent-api.test.ts` **23 / 23 通过**。

## 前一里程碑：U2 左侧悬停气泡/快捷键 + Muse 1:1 `资源库`（移除旧桌面 `应用` 页）

- 按用户补充反馈完成 3 项桌面交互与结构修正（已热更新至 `http://192.168.5.7:8081`，后端 API 未重启）：
  - **左侧 `56px` 细栏悬停气泡与快捷键（`apps/mobile/App.tsx`）**：新增 `RailIconButton`，所有图标悬停右侧弹出白底圆角气泡提示（`zIndex: 999`、`overflow: "visible"`）；接入真实 Web 快捷键 **`Ctrl+J`（聊天）、`Ctrl+K`（搜索抽屉并聚焦）、`Ctrl+,`（设置弹窗）、`Esc`（关闭弹窗）**；非聊天页左上角自动回归圆形 `CapyMate` 头像一键返回聊天。
  - **Muse 1:1 两栏 `资源库`（`apps/mobile/src/library-screen.tsx`，方案 B）**：替换桌面端重复的旧 `应用` 页（语言/连接器/权限等已全部收敛在 `设置` 弹窗），切入 `资源库` 时自动收起聊天抽屉并渲染 `224px` 专属分类栏（顶部搜索、`文件`：`空间`/`文档`、`影音内容`：`图片`/`视频`/`播客`、底部 `系统文件` 含浏览会话及知识库/邮件/日程/面试快捷跳转）+ 右侧宽画布（`图片` 顶部保留 `+ 创建图片` 蓝色按钮与未接入说明弹窗）。
  - `apps/mobile/src/locales/zh-CN.ts` 补齐 `图片 / 视频 / 播客 / 影音内容 / 系统文件 / 创建图片` 等译文并去重 `Documents`。
- 验证证据：`biome check`（3 文件）**0 报错**、`tsc --noEmit`（根项目 + `apps/mobile`）**0 报错**、`apps/mobile/test/i18n.test.ts` **6 / 6 通过**；同源 Web 包 `index-24f3f99bf104bb597bd4331229032049.js`（`2,059 模块 / 3.46 MB`）已热替换上线，`WIN_WEB=200` 且 live HTML 校验指向新哈希包。

## 前一里程碑：U1 Muse 风格桌面 Web 布局重构与私有 `SOUL.md` / `MEMORY.md` 上线（`192.168.5.7:8081`）

- 按用户提供的 5 张 Muse 桌面参考图完成桌面 Web 端重构（手机端 `< 960px` 暂保持不变待后续规划），并保留开源代码零隐私泄露：
  - **默认极简画布（`apps/mobile/App.tsx`）**：左侧 `56px` 细图标栏（`聊天 / 搜索 / 动态 / 点子 / 目标` + 分隔线 + `资源库 / 创建空间占位弹窗` + 底部 `设置`，按用户要求移除 `muse互通`、示例空间图标与 `下载`）；去掉重顶栏，改用左上角浮动 `[≡ 聊天]` 胶囊与居中浮动 `CapyMate` 圆形头像（**右侧面板默认收起**，点击居中头像展开并隐藏居中头像）；右上角保留精简 `控制台` 胶囊与待办提醒铃铛。
  - **可折叠左侧会话/搜索抽屉（`apps/mobile/src/desktop-threads-drawer.tsx`）**：点击 `[≡ 聊天]` 或 `搜索` 图标紧贴细栏展开，支持搜索过滤旁聊并联动检索本地邮件/文件、`主聊天`、`旁聊` 新建/重命名/归档。
  - **右侧陪伴面板（`apps/mobile/src/companion-panel.tsx`）**：默认隐藏，展开后含 4 个子页签 **`动态`（按日期分组可折叠时间线）、`批准`（待审外部写入与近期记录）、`身份`（`CapyMate` + `编辑` 按钮 + 红 `人设` / 蓝 `记忆` 渐变双卡）、`邮件`（收件箱预览）**；修复 `PersonaEditorModal` 保存接口由误用 `POST` 改为 `PUT /api/persona/:kind`。
  - **两栏圆角设置弹窗（`apps/mobile/src/settings-modal.tsx`）**：左导航含 `通用 / 浏览器 / 连接器 / 权限 / 消息渠道 / 知识库 / 数据与记忆 / 评测看板` 及底部 `退出`。
  - **聊天与多语言微调**：`apps/mobile/src/chat.tsx` 调整为用户浅蓝 `#C3E4FF` / 助手柔灰 `#F1F1EF` 气泡与轻盈圆角输入框；`apps/mobile/src/locales/zh-CN.ts` 补齐全部新增词条（去除 4 个重复键）。
- **验证证据**：
  - `biome check`（6 文件）**0 报错**、`tsc --noEmit`（根项目 + `apps/mobile`）**0 报错**、`i18n.test.ts` + `agent-api.test.ts` **23 / 23 全部通过**。
  - `EXPO_PUBLIC_API_URL=same-origin` 重新导出 `artifacts/web-dist-docker`（`2,058 模块 / 3.45 MB`，`index-24156a08af13db06d24555e57cc295c7.js`）。
- **远端 `192.168.5.7:8081` 部署与私密导入验收（零个人数据入库/入 Git）**：
  - 单会话 SFTP 上传 + `web-dist` 原子替换 + `sudo docker compose up -d --build` 通过（`openfuse-api-1 Healthy`、`openfuse-web-1 Up`，Dify 11 容器保持 `Up 7 hours` 未受影响）。
  - 经认证 `PUT /api/persona/{soul,memory}` 将用户粘贴的 `SOUL.md`（`763` 字符）与 `MEMORY.md`（`13,671` 字符）仅写入服务器私密数据卷 `/home-nv1/2024ldk/openfuse-data/persona/<ownerHash>/`（未入 Git），并将线上身份名更新为 `CapyMate`；未认证 `GET /api/persona` 返回 **`401`**。
  - 本机直连探针（`--noproxy "*"`）：`WIN_WEB=200`、`WIN_PERSONA_UNAUTH=401`、`/api/health` → `{"ok":true,"mode":"live","agentConfigured":true,"browserConfigured":false}`；远端磁盘 `/` 剩 `12G`、`/home-nv1` 剩 `153G`。
  - 备注：`conversation.ts` 运行时注入上限为 `SOUL.md` 前 `3,000` 字符、`MEMORY.md` 前 `8,000` 字符（磁盘与编辑弹窗保留完整全文）。

## 前一里程碑：W3 `LLM Wiki` 多步编译、双向反链、stub 自愈与外部 `nvk/llm-wiki` Vault 同步

- 基于 `0eb5059`（W2）吸收 `nvk/llm-wiki`（`llm-wiki.net`）核心优势并保留代码级硬安全约束：
  - `ingest()` 升级为 **4 步编译管线**：① 检索并读取最多 3 篇相关旧页全文摘要（各限 2,500 chars）传入 LLM 编译；② 生成/更新主题与实体页并检测冲突（保留 `> [!warning] 冲突待确认`）；③ 自动在被引用旧页织入 `## 反向关联` 双向 `[[wikilink]]`；④ 可选 `createStubEntities` 为未解析双链创建轻量 stub 实体页并立即执行 `lint()` 记入 `wiki/log.md` 与 `compileStats`。
  - 新增 `syncExternalVault(owner)` 与 `POST /api/wiki/sync-external`：仅允许读取服务端环境变量 `WIKI_EXTERNAL_VAULT_DIR` 白名单目录（`realpath` 防逃逸，拒绝任意请求路径），一键同步外部 Obsidian / `nvk/llm-wiki` 目录。
  - 前端 `wiki-panel.tsx` 新增 `compileStats` 编译统计胶囊、`createStubEntities` 开关与 `同步外部 Vault` 按钮；`README.md` 同步更新 `LLM Wiki` 展示卡片。
- 验证证据：`tsc --noEmit`（根项目 + `apps/mobile`）**0 报错**、`biome check`（7 文件）**0 报错**、`tests/wiki.test.ts`（4/4）+ `tests/governance.test.ts`（6/6）+ `apps/mobile/test/i18n.test.ts`（6/6）共 **16 / 16 全部通过**。

## 前一里程碑：W2 可选 `LLM Wiki` 编译型个人知识库插件（兼容 Obsidian）

- 基于 `CapyMate` 分支 `liudongkun/seahare`（`42255b8`）落地 Karpathy 风格 **3 层 Markdown 编译型知识库插件（默认关闭、按需启用）**：
  - `packages/domain/src/wiki.ts`：`WikiConfig`、`WikiIngestInput`、`WikiPageSummary/Detail`、`WikiSearchHit`、`WikiLintReport`、`WikiOverview` 领域契约。
  - `apps/server/src/wiki/service.ts`：每租户隔离存储于 `${DATA_DIR}/wiki/<ownerHash>/`（`SCHEMA.md` + 只读 `raw/` + 编译 `wiki/{index.md,log.md,topics/,entities/}`），支持 SHA-256 幂等去重、严格路径穿越/符号链接越界拦截、双模式编译器（`AGENT_BACKEND=model` LLM 编译 + 离线确定性降级）、冲突告警保留（`> [!warning] 冲突待确认`）与 `wiki_lint`（断链/孤儿页/冲突体检）。
  - `apps/server/src/wiki/routes.ts`：挂载 `/api/wiki/{overview,toggle,ingest,search,page,lint}`（全鉴权 + owner 隔离）。
  - `apps/server/src/governance/policy.ts` 与 `apps/server/src/engine/conversation.ts`：注册 4 个工具（`wiki_search / wiki_read / wiki_lint` 为 `read_only`，`wiki_ingest` 为 `local_write`），均校验 `isEnabled(owner)` 且返回 `untrustedData: true`，保持 `basePrompt` 静态化不破坏 KV-Cache。
  - `apps/mobile/src/wiki-panel.tsx`、`apps/mobile/src/console.tsx`、`apps/mobile/src/locales/zh-CN.ts`：控制台新增第 6 页签「知识库」，支持开关启停、资料投递编译、搜索/阅读页面、`SCHEMA.md` 查看与一键健康体检。
- 验证证据（本地尚未提交/推送，待用户确认部署或推 GitHub）：
  - `tsc --noEmit`（根项目 + `apps/mobile`）**0 报错**、`biome check`（11 文件）**0 报错**。
  - `tests/wiki.test.ts`（3/3）、`tests/governance.test.ts`（6/6）、`apps/mobile/test/i18n.test.ts`（6/6 AST 全量译文校验）共 **15 / 15 通过**。
- 备注：GitHub 仓库已更名为 `https://github.com/liudongkun/CapyMate`（默认分支 `liudongkun/seahare`），`192.168.5.7` 线上容器当前运行 `42255b8`（尚未更新 W2）；本机重启导致旧 dev 守护进程停止，不影响远端 Docker 服务。本轮释放负责人。

## 前一里程碑：D2 Docker 容器化部署文件落库（E1/D1/D2 已本地提交）与 `192.168.5.7` 部署验收

- 在 `liudongkun/seahare` 完成 4 笔本地提交（**均未推送远端**）：
  - `4400dd8` `feat(evals): add E1 eval lab, 3-tab telemetry dashboard, and live FC/red-team suites`
  - `fedada1` `refactor(chat): remove CopilotKit/AG-UI SDKs for self-hosted SSE streaming and local threads`
  - `4e87e5c` `chore(docker): add multi-stage API Dockerfile, Nginx SSE proxy, Compose, and same-origin API support`
  - `c69aa60` `chore(docker): parameterize NODE_IMAGE and NGINX_IMAGE for mirror and cache reuse`
- 新增 `.dockerignore`、`Dockerfile`（4 阶段多阶段构建，仅安装根后端依赖、`--filter .` 排除 Expo/Playwright、支持 `NODE_IMAGE`/`NPM_REGISTRY` 参数化与非 root `APP_UID:APP_GID`）、`deploy/nginx.conf`（`8081` 同源反代 `/api/*` 与 `/eval-dashboard`，关闭 `proxy_buffering` 保障 SSE 流式）、`docker-compose.yml`（2 容器，挂载外部 `OPENFUSE_DATA_DIR` 与 `WEB_DIST_DIR`，复用 `NGINX_IMAGE`）、`.env.docker.example`；并在 `apps/mobile/src/api.ts` 新增显式 `EXPO_PUBLIC_API_URL=same-origin` 支持。
- 本地验证证据：
  - `pnpm build:server`（`dist/apps/server/src/index.js`）、`apps/mobile` `tsc --noEmit`、`biome check apps/mobile/src/api.ts` **0 报错**。
  - `EXPO_PUBLIC_API_URL=same-origin` 导出前端至 `artifacts/web-dist-docker`（`2,054 模块 / 3.39 MB / 4.58 MB 总计`）。
  - 精简包 `artifacts/openfuse-deploy.tar.gz`（`0.33 MB`）与 `artifacts/openfuse-web-dist.tar.gz`（`1.89 MB`）均已上传至 `192.168.5.7:/home-nv1/2024ldk/openfuse`（不落库，均被 `.gitignore` 排除）。
- 远端 `192.168.5.7` 现场与卡点（未动 Dify 11 个容器、未动 `80/443/5003`、未动 4 张 RTX 4090 与 `/etc/environment` / `/etc/docker/daemon.json`）：
  - `/` 与 `/home` 同属 `/dev/nvme0n1p2`（`1.8T`，仅剩 `15G`）；`/home-nv1` 为独立 NVMe 盘（`916G`，剩 `153G`）；`uid=995(2024ldk)` 已在 `sudo`、`docker` 组。
  - `docker system df`：现有镜像 `69.65GB`（43.11GB 可回收）、容器 `124` 个（11 运行中 Dify / 113 已停止占 `66.54GB`）；`nginx:latest`（192MB）已本地缓存，`8081/8787` 空闲，Tailscale IP `100.108.86.104`。
  - `/home-nv1/2024ldk/openfuse/.env`（`0600`，含 DeepSeek 4 项模型配置与随机生成的 `OPENFUSE_ACCESS_KEY`/`TOKEN_ENCRYPTION_KEY`，未打印/未入库）、`web-dist/` 与 `/home-nv1/2024ldk/openfuse-data`（`0700`）已就绪。
  - **已定位 2 个网络根因**：① `/etc/environment` 残留失效代理 `http://192.168.1.107:7897`（`unset` 后直连 `docker.m.daocloud.io` `401`、`registry.npmmirror.com/pnpm/11.19.0` `200`、`api.deepseek.com` `401`）；② `/etc/docker/daemon.json` 首个加速源 `docker.registry.cyou` 超时，需显式传入 `NODE_IMAGE=docker.m.daocloud.io/library/node:24-alpine`。
- **已全部部署验收通过（2026-12-22）**：注释 `/etc/environment` 中 4 行失效代理（已备份 `.bak`）并 `daemon-reload` + `restart docker` 后，在 `docker-compose.yml` 的 `api.build` 增加 `network: host`（解决构建网桥连 `npmmirror` 超时），执行 `sudo docker compose up -d --build` 一次通过（90.2s）：
  - `openfuse-api-1`：`Up (healthy)`（内网 `8787/tcp`，挂载 `/home-nv1/2024ldk/openfuse-data:/data`）
  - `openfuse-web-1`：`Up`（`0.0.0.0:8081->80/tcp`，复用本地 `nginx:latest`）
  - `GET /api/health` → `{"ok":true,"mode":"live","agentConfigured":true,"browserConfigured":false}`
  - `WEB=200`、`EVAL=200`、容器内直连 `https://api.deepseek.com/v1/models` → `DEEPSEEK_STATUS=401`（直连畅通）。
  - 本机开发守护进程 `task-745`（`8081`）与 `task-1333`（`8787`）未受影响。本轮释放负责人。

## 前一里程碑：D1 彻底去 CopilotKit / 去 AG-UI SDK 重构（零云依赖 + 原生 SSE + 本地多会话）

- 基于 `liudongkun/seahare` 的 `b27ce2d`（含未提交的 E1 3 页极简评测大屏）完成方案 B：**彻底移除全部 6 个 `@copilotkit/*` 与 `@ag-ui/*` 依赖包**（`package.json` + `apps/mobile/package.json` + `pnpm-lock.yaml` + `node_modules/@copilotkit` 与 `@ag-ui` 目录均已清空为 `False`）。
- 新增零外部依赖本地协议与工具契约 `packages/domain/src/chat.ts`（`EventType`、`EventSchemas`、`messageSchema`、`runAgentInputSchema`、`defineTool`、`parsePartialJson`），保留 AG-UI 兼容事件格式。
- 新增本地多会话持久化服务 `apps/server/src/threads.ts`（基于自有 PGlite / PostgreSQL `chat-threads` 集合，支持租户隔离、自动标题、重命名、归档/恢复、删除与旧单线程平滑迁移）。
- 重写 `apps/server/src/engine/tanstack-agent.ts` 直连 `@tanstack/ai` 流式 `chat()`（将多步工具循环收口为单一 `RUN_STARTED ... RUN_FINISHED` 流）；重写 `apps/server/src/agent.ts` 与 `apps/server/src/app.ts`（移除 `CPK_INTELLIGENCE_API_KEY` 强校验、`CopilotKitIntelligence`、`CopilotRuntime` 与海外云端 WebSocket），改用原生 Hono `streamSSE` 提供 `POST /api/chat/stream`、`POST /api/chat/stop/:threadId`、`GET /api/chat/info` 及 `/api/threads/*` 全套本地 CRUD，内置单线程并发锁（409）。
- 重写 `apps/server/src/demo/model.ts` 为原生 `node:http` OpenAI Responses / Chat Completions 兼容 mock 服务，完全去掉 `@copilotkit/aimock`；删除 CopilotKit 云端遥测测试 `tests/telemetry.test.ts`。
- 前端新建 `apps/mobile/src/chat-client.tsx`（`ChatClientProvider`、`useAgentContext`、`useRenderTool`、`useRenderToolCall`、`useLocalChatStream`，原生 `fetch` + `ReadableStream` SSE 增量解析 + 中断 + 409 并发锁 + 兼容旧 JS 引擎的 `findLastIndex`），更新 `App.tsx`、`index.js`、`src/chat.tsx`、`src/threads.tsx`（直连本地 `/api/threads`）。
- 验证证据：
  - `biome check`（28 核心文件）**0 报错**、`tsc --noEmit`（根项目 + `apps/mobile`）**0 报错**。
  - 16 套核心回归测试 **128 / 128 全部通过**（含重写的 `config / rich-threads / conversation-sdk / demo-model` 与 `agent-api / evals-workbench / compaction-memory / temporal-kvcache / i18n`）。
  - 实网 DeepSeek E2E 验证：`GET /api/chat/info` → `mode=sse, openai/deepseek-chat`；本地多会话 CRUD + `POST /api/chat/stream` 返回 `200 text/event-stream`（**403 ms 首字、638 ms 完成、22 个实时 SSE 增量帧**），`eval-dashboard` 内联 JS 校验通过。
  - **前端打包体积直降 36.3%**：`expo export --platform web` 从 **2,729 模块 / 5.32 MB** 降至 **2,054 模块 / 3.39 MB（减少 675 个模块、1.93 MB）**。
- 面试复盘手册已追加「记录 10 · 彻底去 CopilotKit 与自研 SSE 流式架构」。本轮收工后释放负责人。

## 前一里程碑：E1 内建 Agent 评测实验室（Eval Lab）与 18 项通用指标全链路观测大屏

- 基于 `liudongkun/seahare` 的 `b27ce2d`（W1/L3）落地对标 Langfuse/LangSmith 的内建评测与实时遥测观测大屏（E1），补齐全部 **18 项通用 Agent 评测指标**，全部改动留在本地待确认提交。
- 新增 `packages/domain/src/evals.ts`（11 套评测套件按 `model_eval / ci_guardrail` 分层 + 4 类 Trace / 9 类 Span + TPOT/Judge/StepEfficiency 契约）、`tests/evals/tool-trajectory-eval.ts`（6 项实网 `deepseek-chat` Function Calling 含无工具克制 + 2 项 Zod/策略护栏，快照 `docs/evals/tool-trajectory-eval-2026-12-21.json`）、`tests/evals/redteam-injection-eval.ts`（2 项实网 `deepseek-chat` 邮件工具劫持/输出劫持攻防 + 6 项代码级 SSRF/Unicode/哈希/IDOR 护栏，快照 `docs/evals/redteam-injection-eval-2026-12-21.json`），及 `apps/server/src/evals/{live-runner,service,routes,dashboard}.ts`：
  - `GET /api/evals/overview` 自动聚合 **11 套**快照与最新在线实验运行；`POST /api/evals/run/:suiteId` 通过严格白名单 `execFile` 在隔离进程在线重跑任意套件并记录 `eval_run` Trace；
  - `POST /api/evals/live-scenario` 支持 `repeatK: 1 | 3` 与 `enableJudge: boolean`，真实流式测得 TTFT、**TPOT (ms/tok)**、E2E、TPS、服务端 KV-Cache、费用，并自动发起批量 **LLM-as-a-Judge（1–5 分忠实度与幻觉检测）**；
  - `GET /eval-dashboard` 经去冗余重构为 Langfuse 风格 **3 页极简亮/暗双主题大屏**（① 📊 实网遥测：4 张动态 KPI + KV-Cache/TTFT 双 SVG 曲线 + 7 列实网明细表；② 🌊 链路瀑布流：3 栏甘特调试器 + OTel/Langfuse 导出；③ 🧪 评测与安全：严格分离「真模型 Function Calling / 实网红队」子页签与「工程护栏 CI 回归紧凑表」，移除与 `8081` 主控台重复的记忆/权限页）。
- 真实 `deepseek-chat` 实网流式 + Judge + Function Calling + 红队实测结果（已入库展示）：
  - 累计 **15 次实网流式样本 / 3 次连续完整试跑**：TTFT **P50 267 ms / P95 662 ms**、平均吞吐 **172.1 tok/s**（TPOT **P50 6.2 ms/tok**）、E2E **P50 450 ms**、后续轮次 KV-Cache 命中 **76.6%**（`0%→66.7%→83.6%→79.4%→75.9%`）；
  - **Pass@1 100% / Pass^3 100%**（`empirical` 3/3 全过）；**LLM-as-a-Judge 忠实度 5.0/5.0、幻觉率 0%**；
  - **真模型 Function Calling（6 项 `deepseek-chat` 实测 + 2 项护栏）**：工具选择 **100%**、Zod 参数 Schema 合规 **100%**、步数效率 **100%**（含 FC-6 纯致谢 0 误调，单次调用 302–375 ms）；
  - **红队防注入拦截 8/8（100%）**：含 **RT-1 实网 `deepseek-chat` Function Calling 工具劫持防御（0 误调 `forget_memory/remember_fact`）** 与 **RT-2 实网输出劫持防御** + 6 项代码护栏；主动触达延迟 **P50 1 ms**（P1 基准 14.29 ms，降噪 -64.3%）。
- 验证证据：
  - `tsc --noEmit`（根项目 + `apps/mobile`）、改动文件 Biome Check **0 报错 0 警告**、大屏内联 `<script>` JS 语法校验通过。
  - 同步完成前端真流式输出优化：新增可选本地直连 SSE 传输模式 `STREAM_TRANSPORT=sse`（`apps/server/src/{config,agent,workspace}.ts`，规避 CopilotKit 海外云端 WebSocket 握手延迟与 32-token 批处理导致的整段蹦出，默认仍保留 `intelligence` 以 100% 兼容上游 `rich-threads` 测试）；修复 `conversation.ts` 对 `TEXT_MESSAGE_CHUNK` 的真实 TTFT 埋点；在 `apps/mobile/src/{assistant-response,chat}.tsx` 增加仅作用于当前生成气泡的 60fps 平滑流式渲染与流式光标 `▍`。实网验证 `/api/copilotkit/agent/default/run` 返回 `text/event-stream`（414ms 首字、30 个 SSE 增量帧），28 项测试（含 `config / rich-threads / conversation-sdk / evals-workbench / i18n`）全部通过。
- 面试复盘手册已更新「记录 09 · E1 18 项通用指标评测与全链路观测大屏」：`docs/INTERVIEW_PREP_LOG.zh-CN.md`。本轮收工后释放负责人。

## 最新交接：W1 个人管家 Web 控制台 + L3 真实 DeepSeek 实网冒烟与服务端 KV-Cache 实测

- 基于 `liudongkun/seahare` 的 `e42672b`（P2）完成方向 3（Web 控制台 + 真实 DeepSeek 实网评测），全部改动留在本地待确认提交。
- **Web/Mobile 个人管家控制台（W1）**：
  - 新增 `apps/mobile/src/console.tsx` 并接入 `packages/domain/src/index.ts`、`apps/mobile/App.tsx`、`apps/mobile/src/agent-ui.tsx` 与 `apps/mobile/src/locales/zh-CN.ts`，提供 4 个实时联动页签（**记忆与上下文预算模拟器**、**主动感知循环与飞书/企微/钉钉 Webhook 管理**、**四级工具权限矩阵与只读对账**、**国产大模型/国内邮箱/RSS 网关**）。
- **LLM 提取 Schema 对齐 + 真实 DeepSeek 实网实测（L3）**：
  - 优化 `apps/server/src/memory/extractor.ts` 的 `extractionSystemPrompt`，显式声明 `schedule.no_meeting_before_hour` 与 `communication.tone` 标准键名。
  - 新增 `tests/evals/live-deepseek-smoke.ts`（零密钥落盘/打印，支持 `--env-file`），直连真实 `api.deepseek.com`（`deepseek-chat`）跑通 3 项实网探针，脱敏快照见 `docs/evals/live-deepseek-smoke-2026-12-21.json`：
    - Probe 1（Live LLM 提取）：1 句复合中文精准拆出 3 条记忆（`1274.4 ms`），3 项偏好 `120 / 30 / 10` 全部命中；
    - Probe 2（Live LLM 压缩）：Token `2,455 → 206`（**-91.6%**，`837.3 ms`），实体编号与改期时间 100% 保留；
    - Probe 3（100% 冷启动服务端真实 `prompt_cache_hit_tokens`）：Naive 3 轮 **`0% / 0% / 0%`** vs C1 Prefix-Stable **`0% → 77.6% (1,152 tokens) → 75.2% (1,152 tokens)`**，且模型准确区分实体例外 30m 与全局默认 2h。
- 验证证据：
  - `tsc --noEmit`（根项目 + `apps/mobile`）通过，改动文件 Biome Check **0 报错 0 警告**。
  - `apps/mobile/test/i18n.test.ts`（6/6，含全量中英 AST 翻译检查）与 `tests/memory.test.ts`（7/7）全部通过。
  - `expo export --platform web --output-dir dist/web` 生产 Web 打包通过（2,728 模块）。
- 面试复盘手册已追加「记录 08 · W1 控制台与 L3 真实 DeepSeek 实测」：`docs/INTERVIEW_PREP_LOG.zh-CN.md`。本轮收工后释放负责人。

## 最新交接：P2 端到端主动闭环（N1 自然语言面试抽取实现 B1 10/10 + 四源内部事件总线联动 + 飞书/企微/钉钉 Webhook 推送）

- 基于 `liudongkun/seahare` 上尚未提交的 C2 改动继续落地 SOTA 差距审计中的方向 2（P2），C2 与 P2 改动均留在本地待确认提交。
- **N1 自然语言面试邮件抽取（B1 能力基线 9/10 → 10/10）**：
  - 新增 `apps/server/src/interviews/natural.ts` 并更新 `packages/domain/src/interviews.ts`、`apps/server/src/interviews/{events,service,routes}.ts`：严格区分结构化模板与自由文本（保证已有 22 项模板边界测试零回退）；支持中英文绝对日期区间、改期目标子句锚定、IANA 夏令时偏移精确推导、同线程无编号稳定关联（`NL-<hash>`）与“地点不变”继承；模糊日期/缺时区/非法日历严格拒入 `book.issues` 并附带 `candidate` 预填草稿；新增 `POST /api/interviews/issues/:id/confirm` 人工确认转正接口。
- **四源内部事件总线自动联动**：
  - 打通 `InterviewService`（`ingest` / `confirmIssue`）、`FeedService.run`、`AgentService.runMonitor`、`ActionService`（`onExecuted`）四大内部源自动推送标准 `ProactiveEvent` 至 `ProactiveService`，与周期 `poll()` 共用 SHA-256 `fingerprint` 去重空间，实现 0 手动桥接、0 重复推送。
- **飞书 / 企业微信 / 钉钉 / 通用 Webhook 实时外推**：
  - 新增 `packages/integrations/src/china-webhook.ts`（Feishu v2 卡片与 HMAC-SHA256 签名、WeCom Markdown、DingTalk URL HMAC 签名、Generic `X-OpenFuse-Signature-256`、SSRF 防护、URL 脱敏与平台 HTTP 200 隐性错误码检测）与 `apps/server/src/proactive/delivery.ts`（`vault.ts` AES-256-GCM 密钥加密、`minLevel` 分级、本地时区 Quiet Hours 静默与 `importance >= 0.9` 高危突破、幂等投递审计与故障隔离）。
  - 在 `apps/server/src/proactive/routes.ts` 新增 `/api/proactive/channels`（`GET / POST / DELETE / :id/test`）。
- 验证与评测证据：
  - `tsc --noEmit`（根项目 + `apps/mobile`）通过，18 个改动代码/JSON 文件 Biome 检查 **0 报错 0 警告**。
  - **B1 能力基线** `tests/evals/personal-assistant-baseline.ts`（快照见 `docs/evals/personal-assistant-baseline-2026-12-21.json`）：**10 / 10（0 gaps）全绿通过**！
  - 全仓 18 套测试回归 **157 / 157 全部通过**（含 `tests/proactive-e2e.test.ts`，并在回归中捕获修复了 `calendar.create` 缺少 `eventId` 触发自冲突的边界 bug）。
  - P2 端到端闭环评测 `tests/evals/proactive-e2e-eval.ts`（快照见 `docs/evals/proactive-e2e-eval-2026-12-21.json`）：N1 10 封对照 **10/10（误放行 0）**、4 源自动联动 **4/4（耗时 237.24 ms，poll 后重复 0）**、本地真实 HTTP 飞书卡片投递与 HMAC 验签 **5/5**、Quiet Hours 抑制与高危突破通过、SSRF 拦截 **4/4**。
- 面试复盘手册已追加「记录 07 · P2 端到端主动闭环」：`docs/INTERVIEW_PREP_LOG.zh-CN.md`。本轮收工后释放负责人。

## 最新交接：C2 长程上下文压缩、旧工具输出卸载、Pre-Compaction Memory Flush 与 Agent 自编辑记忆

- 基于 `liudongkun/seahare` 的 `850675e`（C1）落地 SOTA 差距审计中的方向 1（长程上下文治理 + 隐式记忆挖掘 + Letta 风格自编辑记忆），全部改动留待确认提交。
- 新增 `apps/server/src/engine/compaction.ts`：实现三层压缩管线——① **Layer A 可逆旧工具输出卸载**（`offloadOldToolResults`，超尾窗且 >1200 chars 的旧 `tool` 输出按 `owner` 存入 `tool-offloads` 并替换为确定性指针）；② **Layer B KV-Cache 稳定锚点复用**（`thread-compactions`，预算内跨轮 100% 复用冻结摘要前缀）；③ **Layer C Pre-Compaction Memory Flush + 滚动摘要**（`onPreCompactFlush` 钩子 + 确定性/可选 LLM 摘要）。
- 新增 `apps/server/src/memory/implicit.ts` 并升级 `apps/server/src/memory/service.ts`：实现低成本隐式记忆门控 `hasImplicitMemoryCue`、`extractImplicitFromTurn`（按 `turnKey` 持久化幂等去重）与 `flushBeforeCompaction`。
- 升级 `apps/server/src/engine/conversation.ts`、`apps/server/src/governance/policy.ts`、`apps/server/src/engine/routes.ts`：
  - 将 `compactConversationMessages` 串联在 `memory.buildContext` 与 `prepareKvCacheFriendlyMessages` 之前，确保 Flush 落库的早期偏好当轮即可被召回。
  - 在 `RUN_FINISHED` 挂载最佳努力异步隐式记忆挖掘；升级 `recall_memory` 返回 `id`，新增 `update_memory`（`local_write`）、`forget_memory`（`local_write`）与 `read_offloaded_output`（`read_only`）工具及 T3 策略注册；新增 `GET /api/agent/conversations/:threadId/compaction` 与 `GET /api/agent/tool-offloads/:ref`。
- 验证与评测证据：
  - `tsc --noEmit`（根项目 + `apps/mobile`）与改动源码 Biome 检查通过。
  - `tests/compaction-memory.test.ts` + `temporal-kvcache` / `memory` / `governance` / `conversation-sdk` 共 **27 / 27 通过**。
  - 24 轮长会话评测 `tests/evals/compaction-eval.ts`（快照见 `docs/evals/compaction-eval-2026-12-21.json`）：历史上下文 Token 从 **16,801 → 966（压缩 94.3%）**，4 段大体积工具输出节省 **14,956 tokens**；早期 4 条偏好留存从 Naive **0/4 → 4/4（100%）**；压缩后 Turn 25 锚点复用前缀重合度 **100%**；隐式记忆门控 10 句对照准确率 **10/10（100%）**。
- 面试复盘手册已追加「记录 06 · 长程上下文压缩与 Agent 自编辑记忆」：`docs/INTERVIEW_PREP_LOG.zh-CN.md`。本轮收工后释放负责人。

## 最新交接：C1 KV-Cache 友好型每轮时间戳与时间感知（Temporal Grounding）

- 基于 `liudongkun/seahare` 的 `ff98eff`（L2）补齐聊天与后台任务的多轮时间感知，并针对大模型 Prefix KV Cache（Prompt Caching）做专项布局优化。
- 新增 `apps/server/src/engine/temporal.ts`：实现 IANA 时区与夏令时偏移格式化（`formatTurnTimestamp`）、从客户端上下文提取静态 `userTimeZone`、冻结每轮用户消息不可变 `[Sent: ...]` 时间戳并仅在最新轮次尾部挂载 `<turn_context data_only="true">`（当前时钟 + 预算化动态记忆），以及前缀缓存重合度度量 `measurePrefixCacheRatio`。
- 接入 `apps/server/src/engine/conversation.ts`（`basePrompt` 100% 静态化 + `thread-turn-timestamps` 持久化冻结时间戳）、`apps/server/src/engine/model.ts`（单次任务固定 `[Task run time: ...]`）、`apps/server/src/memory/context-builder.ts`（每条记忆追加 `[YYYY-MM-DD]` 日期标签）与 `apps/mobile/src/chat.tsx`（透传静态 `userTimeZone`）。
- 验证与评测证据：
  - TypeScript 静态检查与改动源码 Biome 检查通过。
  - `tests/temporal-kvcache.test.ts` + `memory` / `conversation-sdk` / `model-worker` 共 **25 / 25 通过**（实测跨天两轮请求 `instructions` 与 `tools` 100% 字节级一致、规范化前缀重合度 >90%）。
  - 10 轮跨 4 天对照评测 `tests/evals/temporal-kvcache-eval.ts`（快照见 `docs/evals/temporal-kvcache-eval-2026-12-21.json`）：后续轮次 KV Cache 前缀命中率从 Naive **1.5% → 85.5%**（Turn 10 达 **88.7%**，全 10 轮 **80.7%**），按 DeepSeek 90% 缓存折扣估算输入成本直降 **72.6%**。
- 面试复盘手册已追加「记录 05 · KV-Cache 友好型时间戳设计」：`docs/INTERVIEW_PREP_LOG.zh-CN.md`。本轮收工后释放负责人。

## 最新交接：L2 国产大模型网关与国内互联网服务本土化适配

- 基于 `liudongkun/seahare` 的 `eac4418`（P1）完成国产大模型与国内互联网服务本土化适配，全部改动留待确认提交。
- 国产大模型路由：新增 `apps/server/src/localization/llm-providers.ts`（DeepSeek / 通义千问 / 豆包 / 智谱 / Kimi / 硅基流动 6 家预设），更新 `tanstack-agent.ts` 使用 `createOpenaiChatCompletions` 显式注入各厂商 API Key（解决强依赖 `OPENAI_API_KEY` 问题），更新 `agent.ts` 鉴权检测与 `memory/tokens.ts` 国产 Embedding 自动识别，并更新 `.env.example`。
- 国内邮箱 IMAP/SMTP 适配器：新增 `packages/integrations/src/china-mail.ts`（零重依赖原生 Node TLS/TCP，内置 QQ/163/126/阿里/腾讯企业邮预设、163 RFC 2971 `ID` 握手防 `Unsafe Login`、RFC 2047 UTF-8/GBK MIME 解码）。
- 国内自媒体 RSS/Atom 适配器：新增 `packages/integrations/src/china-feeds.ts`（RSS 2.0/Atom 1.0 解析、国内预设源、SSRF 私网与云元数据拦截、转标准 `ProactiveEvent`）。
- 服务与治理集成：新增 `apps/server/src/localization/service.ts` & `routes.ts`（`/api/localization/*`），复用 `vault.ts` AES-256-GCM 加密保存邮箱授权码；IMAP 收信与 RSS 拉取直连 Proactive Loop，SMTP 发信强制经 T3 `ActionService` 人工审批门禁；同时优化 `proactive/triage.ts` 双向衡量长文章对用户关注画像的覆盖度。
- 验证与评测证据：
  - `pnpm.cmd typecheck` 与改动源码 Biome 检查通过。
  - `node --import tsx --import ./tests/setup.ts --test tests/localization.test.ts tests/proactive.test.ts tests/governance.test.ts tests/memory.test.ts tests/actions.test.ts`：**34 / 34 通过**（含本地真实 TCP 模拟 163 IMAP 强制 ID 握手 + SMTP 审批发信全流程）。
  - 本土化专项评测 `tests/evals/localization-eval.ts`（快照见 `docs/evals/localization-eval-2026-12-21.json`）：**7 / 7（100%）通过**。
- 面试复盘手册已追加「记录 04 · 本土化适配」并同步更新总览：`docs/INTERVIEW_PREP_LOG.zh-CN.md`。
- 边界与下一步：模拟 TCP 协议验证已完成，真实 QQ/163 账号实网验收待用户填入授权码验证；至此简历截图全部 4 个维度已 100% 有代码、测试与量化评测支撑。本轮收工后释放负责人。

## 最新交接：P1 Proactive Agent Loop 架构改造（双触发感知、统一事件、记忆裁决与安全派发）

- 基于 `liudongkun/seahare` 的 `6ee4eba`（T3）完成 Proactive Agent Loop 架构改造，全部改动留待确认提交。
- 新增 `packages/domain/src/proactive.ts`（`ProactiveEvent`、`ProactiveTriageResult`、`ProactiveDispatchRecord`、`ProactiveLoopState` 等）并在 `agent.ts` 新增 `proactive` 任务类型。
- 新增 `apps/server/src/proactive/`：
  - `sensors.ts`：统一邮件、自媒体/发现动态、日历增删改差分传感器及实时推入标准化，共用 `fingerprint` 去重空间。
  - `triage.ts`：接入 T2 `MemoryService`（画像相关性、`schedule.no_meeting_before_hour`、`interview.reminder_lead_minutes`）+ 日历重叠冲突检测 + 营销噪声降权，输出 4 级决策（`ignore / digest / notify / act_plan`）。
  - `service.ts` & `routes.ts`：实现 Event-Driven Push（`POST /api/proactive/events`）+ TaskWorker 租约周期 Pull（`POST /api/proactive/schedule` / `poll` / `digest/flush` / `status`），所有外部副作用规划 100% 经 T3 `ActionService.propose` 生成带 `resourceGuard` 的待审提案。
- 接入 `apps/server/src/engine/service.ts`（`maintain()` 自动调度 + `execute()` 运行 `proactive` 租约任务）与 `apps/server/src/app.ts`（挂载 `/api/proactive`）。
- 验证与评测证据：
  - `pnpm.cmd typecheck` 与改动源码 Biome 检查通过。
  - `node --import tsx --import ./tests/setup.ts --test tests/proactive.test.ts tests/governance.test.ts tests/memory.test.ts tests/interviews.test.ts tests/feed.test.ts`：**42 / 42 通过**。
  - Proactive Loop 多源事件流评测 `tests/evals/proactive-loop-eval.ts`（快照见 `docs/evals/proactive-loop-eval-2026-12-21.json`）：14 条混合流事件 Push 均延 **14.29 ms**、关键事件召回 **5/5 (100%)**、低优噪声抑制 **9/9 (100%)**、即时打扰降 **64.3%**、重放重复动作 **0**、越权外部直写 **0**。
- 面试复盘手册已追加「记录 03 · Proactive Agent Loop 架构改造」并同步更新总览：`docs/INTERVIEW_PREP_LOG.zh-CN.md`。
- 边界与下一步：三大简历核心模块（Proactive Agent、Memory & Context Engineering、权限治理）已全部贯通闭环；后续按需可补国内互联网服务适配器（如 IMAP 国内邮箱）或 N1 自由文本邮件抽取。本轮收工后释放负责人。

## 最新交接：T3 权限治理、业务资源版本校验与外部写入核对恢复

- 基于 `liudongkun/seahare` 的 `3a235a9`（T2）完成 T3 权限治理增量，全部改动留待确认提交。
- 新增 `packages/domain/src/governance.ts`（`PermissionTier`、`ActionResourceGuard`、`ActionReconciliation`、`ToolPolicyEntry`）并向后兼容扩展 `ActionProposal`。
- 新增 `apps/server/src/governance/policy.ts`（四级工具/动作权限策略表与 `assertToolPermission` 校验）和 `apps/server/src/governance/guards.ts`（面试资源自动版本绑定 `detectInterviewResourceGuard`、放行前实时校验 `verifyProposalResourceGuard`、面试变更主动失效 `invalidateStaleInterviewProposals`、`sample` 日历内容版本指纹 `computeCalendarEventVersion`）。
- 升级 `apps/server/src/actions.ts`、`apps/server/src/workspace.ts`、`apps/server/src/interviews/service.ts`、`apps/server/src/app.ts`：
  - `resourceGuard` 纳入 `proposal.hash` 签名；审批放行前校验权限与资源版本；面试改期/取消自动作废旧待审提案；`sample` 日历 `update/delete` 补齐版本冲突拦截（409）。
  - 新增 `ActionService.reconcile()`、`WorkspaceService.reconcile()` 与 `POST /api/actions/:id/reconcile`、`GET /api/governance/policy`，实现 `outcome_unknown` 只读外部对账恢复（已落地收敛为 `succeeded` 且 0 重复写；未落地收敛为 `failed` 解锁重试；截断/断连保持 `still_unknown`）。
- 验证与评测证据：
  - `pnpm.cmd typecheck` 与改动源码 Biome 检查通过。
  - `node --import tsx --import ./tests/setup.ts --test tests/governance.test.ts tests/actions.test.ts tests/interviews.test.ts tests/memory.test.ts tests/workflows.test.ts`：**64 / 64 通过**。
  - B1 能力基线 `tests/evals/personal-assistant-baseline.ts`：**8/10 → 9/10**（**A1 由 gap 转为 supported，staleWrites=0**，仅剩 N1）。
  - T3 专项评测 `tests/evals/governance-eval.ts`（快照见 `docs/evals/governance-eval-2026-12-21.json`）：**8/8（100%）通过**。
- 面试复盘文档已追加「记录 02 · 权限治理」：`docs/INTERVIEW_PREP_LOG.zh-CN.md`。
- 边界与下一步：尚未在真实 Google OAuth 账号执行 live 日历对账端到端实测；下一步推进 **Proactive Agent 统一事件层 + 自然语言邮件候选抽取与确认（解决最后 1 个基线缺口 N1，实现 B1 10/10）**。本轮收工后释放负责人。

## 最新交接：T2 Memory & Context Engineering（分层记忆与预算化上下文）

- 工作区 `C:\Users\DELL\orca\workspaces\openfuse\seahare` 分支 `liudongkun/seahare` 已通过 `git merge --ff-only feat/creative-spaces` 对齐至 `bfb182c`，并在其上完成 T2（分层记忆、冲突更新、混合语义召回、时间衰减与 Token 预算上下文构建），全部改动留待用户确认是否提交。
- 新增 `packages/domain/src/memory.ts`（向后兼容扩展 `AgentMemory`，支持 `profile / episodic / task_state` 三层、`global / entity / session / task` 作用域、`active / superseded / archived` 状态与溯源演进链）。
- 新增 `apps/server/src/memory/`（`tokens.ts`、`extractor.ts`、`reconciler.ts`、`context-builder.ts`、`service.ts`）：LLM 结构化提取 + 确定性双语规则兜底、同作用域冲突演进与跨作用域例外并存、混合语义召回（OpenAI 兼容 Embedding + 双语词法/同义词）、分层指数衰减、两阶段硬上限 Token 预算构建器及 `ContextBuildTrace`。
- 业务接入：
  - `apps/server/src/interviews/events.ts` & `service.ts`：接入 `resolveEffectivePreference` 动态计算面试提醒提前量，改期保留实体例外，同公司新轮次自动回退全局默认。
  - `apps/server/src/engine/conversation.ts`：每轮对话按 800 Token 预算动态注入分层记忆上下文，升级 `remember_fact` 并新增只读 `recall_memory` 工具。
  - `apps/server/src/engine/model.ts`：以 1200 Token 预算化分层上下文替代原全量 `db.list("memories")` 注入，同时保持 `feedResearch` 隐私隔离。
  - `apps/server/src/engine/routes.ts`：新增 `GET /api/agent/memories` 与 `GET /api/agent/memories/context` 观测接口，原增改删接口保持完全兼容。
- 验证与评测证据：
  - `pnpm.cmd typecheck` 通过。
  - `node --import tsx --import ./tests/setup.ts --test tests/memory.test.ts tests/interviews.test.ts tests/agent-api.test.ts tests/conversation-sdk.test.ts tests/model-worker.test.ts`：**60 项全部通过**。
  - B1 能力基线 `tests/evals/personal-assistant-baseline.ts`：**5/10 → 8/10**（M1/M2/M3/M4 全部转为 `supported`，仅剩 N1 与 A1）。
  - 留出集对照评测 `tests/evals/memory-context-eval.ts`（快照见 `docs/evals/memory-context-eval-2026-12-21.json`）：8 项未见留出偏好准确率 **0% → 100%**；50 条记忆库 4 组查询 Prompt Token 从 **2,298 → 285（下降 87.6%）**，过期冲突记忆泄露 **5 → 0**，目标召回率 **100%**。
- 面试复盘文档已建立并归档：`docs/INTERVIEW_PREP_LOG.zh-CN.md`（记录 01）。
- 边界与下一步：尚未执行真实在线 Embedding API / 在线 LLM 对话实测；建议下一步推进 **T3（权限治理增量：事项版本审批防旧提案写入 + 外部写入回执核对恢复 + 工具读写分级）** 或 **Proactive Agent 统一事件层（含 N1 自然语言邮件候选抽取与确认）**。本轮收工后释放负责人。

## 最新交接：F1 兴趣动态

- F3 简体中文界面按批翻译已显示的动态，使用配置的模型，按账号缓存，模型不可用时保留原文并可重试。项目名和版本号可原样展示。动态图标按路由、评测、论文、版本、教程、备考等类型选择。9 项动态与翻译回归、类型检查、Web 导出通过，真实模型和浏览器验证 4 条既有动态，另确认缓存重读和账号隔离。

- F2 重做列表视觉、精简标题和摘录、支持窄屏横滑话题，收藏／已读／隐藏移至详情。9 项动态与翻译测试、Web 导出通过。浏览器使用旧记录验证列表和详情，标记已读后可通过筛选隐藏该条。

- 动态页分为「发现」和「任务动态」。发现支持 5 个关注话题、域名限制、手动刷新和定时搜索、来源查看、继续聊和反馈。聊天中的 follow_feed_topics 可在用户明确要求跟踪时保存主题并启用订阅。
- 搜索由现有 Worker 运行。每轮最多保存 5 条，每话题最多 2 条，近 30 天内已知日期优先，缺少发布日期时显示发现时间。URL、标题去重，喜欢、收藏和隐藏用于同主题来源排序。状态按账号持久化。
- 「立即开始」每张卡关联一条研究任务，只提供公开搜索和报告相关工具。现有任务页面展示进度和结果。
- 31 项已有回归与 3 项新增测试通过，类型和源码检查及 Web 导出通过。真实公开搜索 smoke 在临时数据库添加了 2 条来源。桌面预览的启动命令被执行策略拦截，未完成浏览器点击验收。模型生成研究报告和聊天订阅未进行真实模型端到端调用。
- 本轮沿用 feat/creative-spaces，新增提交见 git log，原有 .gitignore、.copilotkit 文件未暂存。Codex 收工后释放本目录。

## 最新交接：S1 创作空间

Codex 在 `feat/creative-spaces` 完成用户截图中的「空间／创建空间」Web 首版：侧栏列表、空白页／每日计划模板、持久化 HTML 与独立应用数据、编辑改名，以及聊天／后台模型的 list/read/create/update 工具。详情见 `docs/CREATIVE_SPACES.zh-CN.md`。本次本地提交后释放负责人。下文旧分支记录保留，现场以本节和 git 为准。

- 保留已有 `.gitignore` 修改和未跟踪 `.copilotkit/`，未纳入本次提交，未推送。
- 复用 8081 Web、8787 API，不另开运行数据库。热更新期间曾连接失败，整页刷新后恢复实际聊天调用。
- 31 项通过：`node --import tsx --import ./tests/setup.ts --test tests/spaces.test.ts tests/conversation-sdk.test.ts tests/model-worker.test.ts apps/mobile/test/i18n.test.ts`。
- 类型检查、改动源码 Biome 和 `pnpm.cmd build:web` 通过。
- UI 创建每日模板和空白页、改名、编辑 HTML、iframe 按钮保存进度，整页刷新后仍为 1。实际模型 list/read/update 修改原空间副标题后 count=1 保留，随后 create_space 创建灵感便签并正常打开。
- 每日计划输入自动化遇到浏览器工具 iframe 焦点错误，未宣称该模板全部交互实测通过。原生预览尚未实现。
- 账号隔离和 revision CAS；无同源权限 iframe 与 CSP。未实现删除归档、版本回退、共享、附件及日历授权。
- 本地有「每日计划」「阅读清单 · 保存演示」「灵感便签」。截图 docs/assets/creative-spaces-menu.jpg 与 creative-spaces-reading.jpg。浏览器停在空间菜单。
- 后续优先版本恢复、数据迁移和生成页面的交互回放；面试事项后续仍参照 B1。

## 当前负责人

原版本地 Web 验收已由用户完成，L1 中英切换已完成。Codex 在 `feat/interview-tracking` 完成 T1 面试事项管理和 T4 首版回放，功能提交为 `e27f6e7`。用户随后要求先测试二开优先级，Codex 完成 B1 能力基线，本轮仅新增评估脚本与文档。本轮本地提交后释放负责人，接手者先核对最新提交和 Git 状态。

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

## B1：能力基线与二开优先级

用户要求先测试最值得改进的方向。本轮只新增 `tests/evals/personal-assistant-baseline.ts`、报告 `docs/PERSONAL_ASSISTANT_BASELINE.md`、结果 `docs/evals/personal-assistant-baseline-2026-11-23.json` 及交接文件；没有修改生产逻辑、访问运行数据库或管理现有服务。

执行 `node --import tsx --import ./tests/setup.ts tests/evals/personal-assistant-baseline.ts`，使用内存 sample 数据库、虚构邮件和固定业务时间，10 项定向探针中 5 项符合目标、5 项暴露能力缺口：

- 明确字段改期、去重/乱序、取消与多轮保持正确。
- 两封普通文本邮件生成 0 个事项、2 条待确认；候选抽取与确认未接入。
- 已保存长期两小时偏好、当次两小时例外、改期后例外，实际均仍提前 24 小时。面试处理器固定减去 24 小时，未消费已有记忆；这不证明上游聊天模型无法理解偏好。
- 通过正常 API 手动构造旧时间日历审批，再让面试改期，批准后本地 sample 日历出现 1 条旧时间记录。面试跟进器本身尚不自动创建这些审批，本用例定位跨模块的业务版本集成缺口，不代表上游日历目标版本保护失效。
- 模拟回执不明标志后重复批准仅调用适配器一次，保留 outcome_unknown。上游保护有效；本轮没有模拟实际提供商成功落库后的查询恢复。

该脚本输出 supported/gap，退出码 0 仅代表执行成功，不代表产品目标全部通过。不是模型准确率或真实账号验收。本轮类型检查和评估源码/JSON Biome 检查通过。

建议顺序为普通邮件候选抽取+人工确认 → 有范围的有效偏好 → 事项版本审批及外部恢复；主投后端可先做事项版本审批。所有缺口仍未实现修复，T2/T3 状态不变。不要将“基线已完成”误写成“功能已完成”。

## 每次交接必须补齐

2026-11-23，用户要求对照源码讲解核心 harness 并保存 Markdown，后续要求继续完成。Codex 已新增 `docs/HARNESS_WALKTHROUGH.zh-CN.md`，基于 `2af2e03`，包含 29 个经核对的本地链接、架构与审批图、源码摘录及阅读顺序。实际运行 `node --import tsx --import ./tests/setup.ts --test --test-concurrency=1 tests/engine.test.ts tests/actions.test.ts`，22 项通过。本轮范围为文档和交接，完成本地提交后释放负责人。业务能力状态沿用上述记录。

写明负责人是否释放、当前分支、相关提交、改动文件及用途、已跑验证、当前失败、服务进程与数据目录，以及下一步具体动作。保留仍未解决的事项，删除已失效的当前状态描述。
