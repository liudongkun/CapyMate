# CapyMate · 与上游 OpenFuse 的二次开发变更清单

上游基准：`CopilotKit/openfuse`（MIT），本分支 `liudongkun/seahare` 在 `origin/main` 之上新增 26+ 笔小步提交，核心业务增量集中在以下目录与模块。原版英文说明保留在 [README.upstream.md](../README.upstream.md)。

---

## 一、核心新增 / 改造目录

| 目录 / 文件 | 归属里程碑 | 主要改动 |
| :--- | :--- | :--- |
| `packages/domain/src/memory.ts`、`apps/server/src/memory/` | **T2 / C2** | 三层分层记忆（`profile / episodic / task_state`）、规则+LLM 提取、冲突演进链、混合召回、时间衰减、Token 预算构建器、隐式记忆门控与 `flushBeforeCompaction` |
| `packages/domain/src/governance.ts`、`apps/server/src/governance/`、`apps/server/src/actions.ts` | **T3** | 四级工具策略表、`ActionResourceGuard` 业务版本校验（改期失效 + 409 拦截）、`outcome_unknown` 只读核对恢复 |
| `packages/domain/src/proactive.ts`、`apps/server/src/proactive/`、`apps/server/src/interviews/natural.ts` | **P1 / P2 / N1** | 双触发 Proactive Agent Loop、统一事件模型、记忆驱动 4 级分流、双语自然语言面试抽取、4 源内部联动与飞书/企微/钉钉 Webhook 外推 |
| `packages/integrations/src/china-{mail,feeds,webhook}.ts`、`apps/server/src/localization/` | **L2** | 6 家国产大模型独立密钥路由、原生 TLS/TCP IMAP/SMTP（含网易 163 RFC 2971 `ID` 握手 + GBK 解码 + AES-256-GCM）、国内 RSS/Atom 与 SSRF 防护 |
| `apps/server/src/engine/temporal.ts` | **C1** | 静态 System Prompt、冻结 `[Sent: ...]` 历史时间戳、尾部 `<turn_context>`、IANA 时区透传与记忆日期标签 |
| `apps/server/src/engine/compaction.ts`、`packages/domain/src/chat.ts` | **C2 / Fix** | 三层可逆压缩与旧工具输出卸载（默认 `96K` = 128K 的 75%、保留最近 `10` 条，支持 `.env`）、`alignCutToToolBoundary` 原子工具组切分、`normalizeMessagesForModel` 单点协议守卫、脏锚点自愈与 500 组 Fuzz 测试 |
| `apps/server/src/engine/tanstack-agent.ts`、`apps/server/src/threads.ts`、`apps/server/src/agent.ts`、`apps/server/src/app.ts`、`apps/mobile/src/chat-client.tsx` | **D1** | 彻底移除 6 个 `@copilotkit/*` 与 `@ag-ui/*` 依赖及 `CPK_INTELLIGENCE_API_KEY`，直连 `@tanstack/ai` + Hono 原生 `streamSSE` + 自有 PGlite/PG 多会话 + 前端 `fetch` SSE 流式客户端 |
| `packages/domain/src/evals.ts`、`apps/server/src/evals/`、`apps/mobile/src/eval-lab.tsx`、`tests/evals/` | **E1 / L3** | 11 套回归套件（严格区分 `model_eval` 与 `ci_guardrail`）、`GET /eval-dashboard` 3 页亮/暗遥测大屏、18 项通用指标、OTel/Langfuse 导出 |
| `apps/mobile/src/console.tsx`、`apps/mobile/src/locales/zh-CN.ts` | **W1 / L1** | 全应用中文/英文切换与 4 页签双语管家控制台 |
| `Dockerfile`、`docker-compose.yml`、`deploy/nginx.conf`、`.dockerignore`、`.env.docker.example`、`apps/mobile/src/api.ts` | **D2** | 4 阶段精简 API 镜像、2 容器 Compose、Nginx SSE 无缓冲同源反代、`EXPO_PUBLIC_API_URL=same-origin` 支持 |

## 二、保留未改写的核心底座

- `@tanstack/ai`（多步工具调用与主流厂商适配器）
- `hono`（HTTP 路由与原生 `streamSSE`）
- `zod`（运行时 Schema 校验）
- `@electric-sql/pglite` / `pg`（本地/外部 PostgreSQL 持久化）
- `packages/integrations/src/vault.ts`（AES-256-GCM 加密封装，被国内邮箱和 Webhook 复用）
- `apps/mobile`（Expo React Native + Web 设计体系，去除 `@copilotkit/react-native`）

## 三、查看逐行代码 Diff

将本分支推送至 GitHub 后，可在仓库页面直接查看与上游的完整对比（Compare）：
`https://github.com/liudongkun/openfuse/compare/CopilotKit:main...liudongkun:liudongkun/seahare`

*(若修改仓库默认分支或改名，将 URL 中的仓库名与分支名同步替换即可。)*

## 四、配套文档

- 逐阶段原理、实测数据与高频面试深挖：[INTERVIEW_PREP_LOG.zh-CN.md](./INTERVIEW_PREP_LOG.zh-CN.md)
- Harness 源码导读：[HARNESS_WALKTHROUGH.zh-CN.md](./HARNESS_WALKTHROUGH.zh-CN.md)
- 评测原始脱敏快照：[docs/evals/](./evals/)
- 原版英文 README：[README.upstream.md](../README.upstream.md)
