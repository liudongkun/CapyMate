# OpenFuse Personal Agent（个人管家二次开发版）

> 本项目基于开源项目 **[CopilotKit/openfuse](https://github.com/CopilotKit/openfuse)**（MIT 协议）深度二次开发。  
> 原版完整英文说明见 [README.upstream.md](./README.upstream.md)；个人二开变更明细与工程复盘见 [CHANGES_FROM_UPSTREAM.zh-CN.md](./docs/CHANGES_FROM_UPSTREAM.zh-CN.md) 与 [INTERVIEW_PREP_LOG.zh-CN.md](./docs/INTERVIEW_PREP_LOG.zh-CN.md)。

---

## 一、项目定位

围绕 **「24/7 异步主动感知 · 分层记忆与上下文工程 · 强权限治理与幂等对账 · 国产模型与国内生态 · 全链路观测评测 · 零云端依赖自主可控部署」** 六个方向，将 OpenFuse 改造为可私有化部署的 Personal Agent 工程底座（首个端到端业务闭环为**面试邀约持续跟进、改期、冲突识别、提醒与取消**）。

> **取舍声明**：通用 OS 级实时 GUI 操作（如连续视频流桌面控制）属于基础模型厂与操作系统的主场，本项目主动保持可选 `COMPUTER_ENABLED=false`，将工程精力集中在模型厂不会替业务兜底的 **异步状态演进、跨天记忆治理、外部写入幂等恢复与量化评测** 上。

---

## 二、上游底座 vs 个人二开增量

| 里程碑 | 能力模块 | 上游已有 | 本次个人二开增量 | 核心实测 / 回归结果 |
| :--- | :--- | :--- | :--- | :--- |
| **T1 / T4** | 面试事件跟进与回放 | 通用邮件/日程接口 | 跨邮件关联同一场面试、乱序/重复/改期/取消演进与证据回放 | 22 条事件回放全过 |
| **T2** | 分层记忆与上下文工程 | 简单会话记录 | `profile / episodic / task_state` 三层模型、冲突演进链、混合召回、时间衰减、Token 预算构建器 | 留出集 **8/8 (100%)** · 50 条库 Token **-87.6%** · 过期泄露 **0** |
| **T3** | 权限治理与恢复对账 | 基础人工审批 | 四级工具权限策略、`ActionResourceGuard` 版本守护（改期失效 + 409 拦截）、`outcome_unknown` 只读核对恢复 | 治理专项评测 **8/8** · 重复写入 **0** |
| **P1** | Proactive Agent Loop | 单次定时任务 | Push + 租约 Pull 双触发、统一事件总线、记忆驱动 4 级分流（`ignore/digest/notify/act_plan`） | 关键召回 **5/5 (100%)** · 即时打扰 **-64.3%** |
| **P2 / N1** | 端到端主动闭环与推送 | 结构化样例 | 双语自然语言面试抽取（Fail-Closed + 人工转正）、4 源内部联动、飞书/企微/钉钉 HMAC Webhook + Quiet Hours + SSRF 防护 | B1 基线 **10/10 (0 gaps)** · 全仓 **157/157** · 飞书验签 **5/5** |
| **L2** | 国产模型与国内服务 | 海外 OpenAI/Gmail/MCP | 6 家国产大模型独立密钥路由、原生 TLS/TCP IMAP/SMTP（含网易 163 RFC 2971 `ID` 握手 + GBK 解码 + AES-256-GCM）、国内 RSS/Atom + SSRF | **34/34** 回归 · **7/7** 专项评测 |
| **C1** | KV-Cache 友好型时间戳 | 无轮次时间戳 | 静态 System Prompt + 冻结 `[Sent: ...]` 历史时间戳 + 尾部 `<turn_context>` + IANA 时区与记忆日期标签 | 离线 10 轮前缀命中 **1.5% → 85.5%** · 实网 DeepSeek 冷启动 **0% → 77.6% / 75.2%** |
| **C2 + Fix** | 长程上下文压缩与协议守卫 | 无 | 三层可逆卸载与冻结锚点、Pre-Compaction Memory Flush、隐式记忆门控、Letta 自编辑工具；默认 `96K`（128K 的 75%，可 `.env` 覆盖）；**原子工具组切分 + 单点 `normalizeMessagesForModel` 守卫 + 脏锚点自愈** | 24 轮压测 Token **16,801 → 966 (-94.3%)** · **500 组随机 Fuzz 零违规（35ms）** |
| **W1 / L1** | 双语界面与管家控制台 | 英文主界面 | 全量中英双语切换 + 4 页签控制台（记忆预算模拟器 / 主动推送与 Webhook / 四级权限矩阵 / 国产网关） | i18n AST 测试通过 |
| **E1** | 内建评测实验室与观测台 | 无 | `GET /eval-dashboard` 3 页亮/暗极简大屏（`实网遥测 / 链路瀑布流 / 评测与安全`），覆盖 18 项通用指标（TTFT/TPOT/TPS/KV-Cache/Pass^3/LLM-as-a-Judge/真模型 FC/红队注入），兼容 OTel & Langfuse 导出 | TTFT P50 **267ms** · TPS **172.1 tok/s** · Pass^3 **100%** · Judge **5.0/5** · 红队 **8/8** |
| **D1** | 彻底去 CopilotKit / AG-UI | 强绑海外云端中转与遥测 | 删除全部 6 个 `@copilotkit/*` 与 `@ag-ui/*` 包及 `CPK_INTELLIGENCE_API_KEY`，直连 `@tanstack/ai` + Hono 原生 `streamSSE` + 自有 PGlite/PG 多会话 + 前端 `chat-client.tsx` | **128/128** 回归 · 实网首字 **403ms / 22 帧** · 前端包 **5.32 MB → 3.39 MB (-36.3%)** |
| **D2** | 容器化与 Nginx SSE 反代 | 无根 Compose | 4 阶段多阶段 `Dockerfile`（`--filter .` 排除移动端/浏览器重依赖）+ 2 容器 `docker-compose.yml` + Nginx 关闭 `proxy_buffering` 保护 SSE + `EXPO_PUBLIC_API_URL=same-origin` | Linux 实机健康上线 · 容器内直连 DeepSeek 畅通 |

*(此外包含 `feat/creative-spaces` 与 `feat/feed` 系列提交：持久化创意空间与中文发现卡片。)*

---

## 三、系统架构

```mermaid
flowchart TB
  User["Web / Mobile (Expo React Native)<br/>chat-client.tsx 原生 SSE + 4 页签控制台"]
  Nginx["Nginx 同源反代 (:8081)<br/>proxy_buffering off · X-Accel-Buffering no"]

  subgraph API["openfuse-api (Node 24 · Hono · @tanstack/ai)"]
    Chat["SSE 聊天流 & 多会话 (/api/chat/stream, /api/threads)"]
    Ctx["上下文管线<br/>原子压缩 + 工具卸载 → T2 记忆预算 → C1 KV-Cache 时间戳 → 协议不变量守卫"]
    Pro["Proactive Loop<br/>邮件 / 面试 / 日程 / RSS 四源统一事件 → 记忆裁决"]
    Gov["T3 治理与执行<br/>四级策略 · resourceGuard (409) · 幂等键 · outcome_unknown 对账"]
    Loc["本土化网关<br/>DeepSeek/通义/豆包/智谱/Kimi/硅基流动 · 163/QQ IMAP/SMTP · 飞书/企微/钉钉 Webhook"]
    Eval["E1 评测与观测<br/>/eval-dashboard · Trace 瀑布流 · OTel / Langfuse 导出"]
  end

  Store[("PGlite / PostgreSQL<br/>(Bind Mount 独立数据盘)")]
  LLM["国产 / 国际大模型 API"]

  User --> Nginx --> Chat & Eval
  Chat --> Ctx --> LLM
  Ctx --> Store
  Pro --> Gov --> Store
  Loc --> Pro
  Gov --> Loc
  Chat & Pro & Gov --> Eval
```

---

## 四、真实线上排障案例（非 Demo 纸面工程）

1. **流式回复整段蹦出**：实测发现上游 `@copilotkit/runtime` 默认绕道海外云端 WebSocket 并做 32-token 批处理确认 → 执行 **D1** 彻底解耦为直连 Hono `streamSSE`，首字延迟降至 ~400ms，打包体积直降 **36.3%**。
2. **DeepSeek `400 Messages with role 'tool' must be a response to a preceding message with 'tool_calls'`**：长 `web_search` 触发旧版滚动压缩按固定下标硬切，劈开了 `assistant(toolCalls) + tool` 配对 → 新增 `alignCutToToolBoundary` 原子切分、旧脏锚点自动自愈、`normalizeMessagesForModel` 单点协议守卫与 **500 组确定性 Fuzz 回归**。
3. **`@tanstack/ai` v0.59 多步工具循环提前发 `RUN_FINISHED`**：外层流式包装抑制内部每步边界事件，收口为单一 `RUN_STARTED ... RUN_FINISHED`，并清空 `TOOL_CALL_RESULT` 后的过期 `messageId`。
4. **共享 Linux 服务器 Docker 部署排障**：排查并修复 `/etc/environment` 残留失效代理导致的 `dockerd` 匿名 token 超时、`bridge` 构建网桥连镜像站超时（`build.network: host`）、非 root `APP_UID:APP_GID` 挂载权限与客户端代理未绕过内网 IP 等问题，在根分区仅剩 15G 且共存 Dify 11 容器环境下零干扰上线。

---

## 五、快速启动

### 方式 A：Docker Compose 一键部署（推荐）

```bash
# 1. 构建同源前端静态包（兼容任意内网 IP / Tailscale / HTTPS 域名，免重打包）
EXPO_PUBLIC_API_URL=same-origin pnpm build:web

# 2. 准备环境变量（切勿提交 .env）
cp .env.docker.example .env
# 填入模型 Key（如 DeepSeek）、OPENFUSE_ACCESS_KEY（24+位）、TOKEN_ENCRYPTION_KEY（32字节base64）
# 可选覆盖：COMPACTION_MAX_HISTORY_TOKENS=96000  COMPACTION_KEEP_RECENT_MESSAGES=10

# 3. 启动后端 api + Nginx 同源反代 web
docker compose up -d --build
docker compose ps
```

访问：
- 主界面：`http://<host>:8081`
- 评测与遥测看板：`http://<host>:8081/eval-dashboard`

### 方式 B：本地开发

```powershell
pnpm.cmd install --frozen-lockfile
pnpm.cmd dev      # API :8787
pnpm.cmd dev:web  # Web :8081
```

---

## 六、测试与量化评测复现

```bash
# 类型检查与代码风格
pnpm typecheck
pnpm lint

# 协议不变量 + 原子压缩 + 500 组 Fuzz + KV-Cache + 核心 API 回归
node --import tsx --import ./tests/setup.ts --test \
  tests/compaction-memory.test.ts \
  tests/temporal-kvcache.test.ts \
  tests/conversation-sdk.test.ts \
  tests/evals-workbench.test.ts \
  tests/agent-api.test.ts

# 离线专项评测
node --import tsx --import ./tests/setup.ts tests/evals/personal-assistant-baseline.ts
node --import tsx --import ./tests/setup.ts tests/evals/compaction-eval.ts
node --import tsx --import ./tests/setup.ts tests/evals/temporal-kvcache-eval.ts
node --import tsx --import ./tests/setup.ts tests/evals/governance-eval.ts
node --import tsx --import ./tests/setup.ts tests/evals/proactive-e2e-eval.ts
node --import tsx --import ./tests/setup.ts tests/evals/localization-eval.ts

# 实网模型评测（需自行在本地 .env 配置 API Key，无密钥泄露）
node --env-file=.env --import tsx --import ./tests/setup.ts tests/evals/tool-trajectory-eval.ts
node --env-file=.env --import tsx --import ./tests/setup.ts tests/evals/redteam-injection-eval.ts
```

评测快照归档于 [docs/evals/](./docs/evals/)。

---

## 七、当前已知边界（诚实清单）

- **邮箱协议验证**：IMAP/SMTP 完整协议流程已在本地真实 TCP Mock 服务端验证（含 163 RFC 2971 `ID` 握手与 GBK 解码），真实 QQ/163 线上账号端到端收发待填入测试授权码实测。
- **多用户认证**：当前 `live` 模式基于单租户强密钥 `OPENFUSE_ACCESS_KEY` 保护，适合个人自用或私网演示；面向公网多用户注册仍需补充账户登录与配额限制。
- **浏览器 / 云电脑外设**：默认关闭（`BROWSER_WORKER_URL` 未启、`COMPUTER_ENABLED=false`），不影响全部核心 Personal Agent 功能。

---

## 八、目录速览

```text
packages/domain/src/        # 领域契约：chat.ts(协议守卫) / memory.ts / governance.ts / proactive.ts / evals.ts
packages/integrations/src/  # 原生零重依赖适配器：china-mail.ts / china-feeds.ts / china-webhook.ts / vault.ts
apps/server/src/            # Hono 服务端：engine/(compaction/temporal/tanstack-agent) / memory / governance / proactive / localization / evals / threads.ts
apps/mobile/src/            # Expo React Native + Web：chat-client.tsx(原生SSE) / console.tsx / eval-lab.tsx / locales/zh-CN.ts
deploy/nginx.conf           # 同源反代与 SSE 无缓冲配置
Dockerfile                  # 4 阶段精简后端镜像
docker-compose.yml          # api + web 双容器编排
docs/                       # 变更清单、面试复盘手册与量化评测快照
```

## License

MIT（保留并遵循上游 [LICENSE](./LICENSE)）。
