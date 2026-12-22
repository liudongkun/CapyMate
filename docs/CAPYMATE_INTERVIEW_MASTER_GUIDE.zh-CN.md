# CapyMate 个人 AI 管家 · 全链路开发与面试学习总笔记

> **整理日期**：2026-12-22 ｜ **分支**：`liudongkun/seahare` ｜ **基准提交**：`b986507`
>
> **开源归属说明（面试必清）**：CapyMate 基于 `CopilotKit/openfuse`（MIT）深度二次开发。本笔记**严格区分上游底座与个人二开增量**，所有指标均来自仓库自动化测试或实网 `deepseek-chat` 脱敏快照，不含任何伪造数据或个人隐私。

---

## 0. 一句话定位 & 3 分钟口语陈述稿（直接背）

**一句话定位**：
> 把开源单机 Demo `OpenFuse` 改造成了**零云端依赖、可自托管容器部署、具备 KV-Cache 友好压缩与分层记忆、资源版本乐观锁审批、双触发主动闭环、Obsidian 兼容 LLM Wiki 与 18 项指标评测看板**的个人 AI 管家 **CapyMate**。

**3 分钟口语版（面试开场）**：
1. **为什么做 & 痛点**：我基于 MIT 开源项目 `OpenFuse` 做个人管家场景（首发是面试邀约持续跟进：改期、冲突、提醒、取消）。读完源码后发现原版有五个硬伤：① **强绑海外 CopilotKit 云端**（WebSocket 批处理导致整段蹦出、多会话不在本地库）；② **单层记忆且不进聊天**（提醒写死 24h，新旧偏好混存、全量直塞浪费 Token）；③ **外部写入缺版本锁**（改期后点旧审批仍可能写错，网络抖动易重复写）；④ **只会被动等提问**（没主动感知与带外触达）；⑤ **缺评测观测与本土化适配**（没 TTFT/KV-Cache/红队指标，也不支持国产邮箱与飞书）。
2. **我做了什么（四大核心工程改造）**：
   - **去云端与运行时重构（D1 / D2）**：彻底删掉 6 个 `@copilotkit/*` 与 `@ag-ui/*` 包，自建零依赖事件契约，后端直连 `@tanstack/ai` + Hono `streamSSE` + 本地 PGlite/PG 多会话，**前端包体积直降 36.3%**（`2,729 → 2,054` 模块），并容器化为 `api + Nginx（关 proxy_buffering）` 跑在实验室服务器。
   - **记忆与长程上下文工程（T2 / C1 / C2 / M2）**：把记忆拆成 `profile / episodic / task_state` 三层并引入 `supersedes/supersededBy` 演进链与两阶段 Token 预算（**50 条记忆库 Token -87.6%，过期泄露 0**）；静态化 System Prompt 并冻结历史时间戳，**10 轮跨天 KV-Cache 命中率从 1.5% 提到 85.5%，DeepSeek 实网冷启动达 0% → 77.6% → 75.2%**；实现三层可逆压缩（**24 轮 -94.3%**）并修复了线上抓到的 **`400 tool/tool_calls` 错配 Bug**（`alignCutToToolBoundary` + `normalizeMessagesForModel` + 500 组随机压测），默认阈值合理上调到 **`96K`（128K 的 75%）**；M2 把 curated `MEMORY.md` 注入上限扩至 `20K` 全量生效并加了**可审阅更新提案**。
   - **治理与主动闭环（T3 / P1 / P2 / P3 / N1）**：四级工具权限矩阵 + 业务资源版本号乐观锁（改期自动作废旧审批并实时 `409` 拦截）+ `outcome_unknown` 只读核对恢复（0 重复写）；Push + 租约 Pull 双触发监听邮件/订阅/日程/网页监控，接通飞书/企微/钉钉 HMAC Webhook 与免打扰时段，P3 把每日简报与重要提醒直接写入主聊天时间线。
   - **可观测评测与编译型知识库（E1 / W2 / W3）**：对标 Langfuse 做了 `/eval-dashboard` 18 项指标看板（实网 TTFT P50 `267ms`、TPOT `6.2ms/tok`、TPS `172.1 tok/s`、Pass^3 `100%`、Judge `5.0/5.0`、红队 `8/8`）；并实现 Obsidian 兼容的 4 步编译 **LLM Wiki**（关联读页、交叉综合、冲突保留、双向反链、stub 自愈）。
3. **诚实边界**：项目保留了上游 `@tanstack/ai`、`hono`、`zod`、`pglite/pg` 与 Expo 底座；目前未接真实个人邮箱 OAuth、天气源、线上 Playwright 容器与原生 iOS 客户端。

---

## 1. 上游底座 vs 个人二开边界总表

| 层次 | 保留的上游 OpenFuse 底座 | 个人二开核心增量 |
| :--- | :--- | :--- |
| **前端交互** | Expo React Native / Web 基础组件与主题 | 全应用双语（L1）、控制台（W1）、Muse 风格桌面布局/亮暗主题/悬停动作/图片上传/语音输入（U1–U3）、原生 `fetch` SSE 客户端 `chat-client.tsx`（D1） |
| **流式与会话** | `@tanstack/ai` 工具循环、Hono 路由 | 移除 6 个 `@copilotkit/*` 与 `@ag-ui/*` 包；自建 `packages/domain/src/chat.ts`、`streamSSE`、`ThreadService`（D1） |
| **记忆与上下文** | `records(owner, kind, id, data jsonb)` 存储表 | 三层记忆 + 冲突演进链 + 混合召回 + 两阶段预算（T2）、KV-Cache 冻结时间戳（C1）、三层可逆压缩 + 400 原子边界修复 + 96K 阈值（C2）、`SOUL.md`/`MEMORY.md` 20K 智能注入 + 待确认提案（M2） |
| **安全与治理** | 人工审批卡片雏形、`vault.ts` AES-256-GCM | 四级工具策略表、`ActionResourceGuard` 版本锁 + 409 拦截、`outcome_unknown` 只读对账（T3） |
| **主动与本土化** | `TaskWorker` 租约与基础监控框架 | 双触发 Proactive Loop（P1）、N1 自然语言面试抽取 + 4 源事件总线 + 飞书/企微/钉钉 Webhook（P2）、简报直插主聊天（P3）、6 家国产模型 + QQ/163 IMAP/SMTP + RSS（L2） |
| **知识与评测** | 无 | Obsidian 兼容 4 步编译 LLM Wiki（W2/W3）、18 项指标 `/eval-dashboard` 与 11 套回归（E1） |
| **部署** | 本地开发脚本 | 4 阶段 `Dockerfile`、`docker-compose.yml`、Nginx 无缓冲 SSE 反代、共享服务器排障上线（D2） |

---

## 2. 整体架构图

```mermaid
flowchart LR
  User["Desktop Web / Mobile<br/>(Muse 布局 · 亮暗主题 · SSE)"]
  Nginx["Nginx :8081<br/>(同源反代 · proxy_buffering off)"]
  API["Hono API :8787<br/>(auth · streamSSE · threads)"]
  Conv["ConversationAgent<br/>(静态 Prompt · 96K 压缩 · 20K 记忆)"]
  Worker["TaskWorker<br/>(租约 Pull · 断点恢复 · 周期调度)"]
  Mem["Memory & Persona<br/>(三层记忆 · MEMORY.md 提案)"]
  Wiki["LLM Wiki (W2/W3)<br/>(raw/ + wiki/ · Obsidian)"]
  Pro["Proactive Loop (P1-P3)<br/>(4 级分流 · 主聊天简报 · Webhook)"]
  Gov["T3 Governance<br/>(四级策略 · 409 版本锁 · 对账)"]
  Eval["E1 Eval Lab<br/>(/eval-dashboard · 18 项指标)"]
  DB["PGlite / PostgreSQL<br/>+ /data 私有卷"]
  LLM["DeepSeek / 6 家国产模型"]

  User --> Nginx --> API
  API --> Conv
  API --> Eval
  API --> Wiki
  API --> Gov
  Conv --> Mem
  Conv --> Wiki
  Conv --> LLM
  Worker --> Pro
  Worker --> Gov
  Pro --> DB
  Pro --> API
  Gov --> DB
  Mem --> DB
```

---

## 3. 核心里程碑演进与硬核指标全记录

### 3.1 `D1` · 彻底去 CopilotKit / 去 AG-UI SDK（提交 `fedada1`）
- **痛点**：原版强依赖 `CPK_INTELLIGENCE_API_KEY` 与海外云端 WebSocket（32-token 批处理造成整段蹦出、多会话不在本地库、包体庞大）。
- **方案**：
  - 删除全部 6 个 `@copilotkit/*` 与 `@ag-ui/*` 依赖；
  - 新建零依赖协议契约 `packages/domain/src/chat.ts`；
  - 新建本地多会话服务 `apps/server/src/threads.ts`（owner 隔离、重命名、归档、旧单线程平滑迁移）；
  - `apps/server/src/engine/tanstack-agent.ts` 直连 `@tanstack/ai` 流式 `chat()`，Hono `streamSSE` 提供 `POST /api/chat/stream`（含单线程并发锁 `409`）；
  - 前端 `apps/mobile/src/chat-client.tsx` 用原生 `fetch` + `ReadableStream` 逐帧解析 SSE。
- **实测结果**：
  - 前端 Web 打包：**2,729 模块 / 5.32 MB → 2,054 模块 / 3.39 MB（直降 36.3%）**；
  - 实网 DeepSeek SSE：**403 ms 首字、638 ms 完成、22 个实时增量帧**；16 套 **128 / 128** 测试全过。

### 3.2 `C1` · KV-Cache 友好型时间戳冻结（提交 `850675e`）
- **痛点**：每轮把 `Date.now()` 和最新召回记忆塞进 System Prompt，导致前缀每次都变，KV-Cache 几乎全废（模拟命中率仅 **1.5%**）。
- **方案**（`apps/server/src/engine/temporal.ts`）：
  1. System Prompt 与 `SOUL.md` **跨轮字节 100% 静态不变**；
  2. 每条历史消息的 `[Sent: ...]` 时间戳**持久化冻结**（`thread-turn-timestamps`）；
  3. 动态时钟、召回记忆、curated `MEMORY.md` 统一后置到**最新轮次尾部 `<turn_context data_only="true">`**。
- **实测结果**：
  - 10 轮跨天模拟：后续轮次前缀命中率 **`1.5% → 85.5%`**（估算 DeepSeek 输入成本降 **72.6%**）；
  - 真实 `deepseek-chat` 冷启动 3 轮（读服务端真实 `prompt_cache_hit_tokens`）：Naive **`0% / 0% / 0%`** vs C1 **`0% → 77.6% → 75.2%`**。

### 3.3 `C2 + 线上 400 修复 + 96K 阈值` · 三层可逆压缩与原子边界（提交 `815178b`、`eaef201`、`264ad38`）
- **三层压缩管线**（`apps/server/src/engine/compaction.ts`）：
  - **Layer A**：超尾窗且 `> 1,200 chars` 的旧 `tool` 输出可逆卸载到 `tool-offloads` 并留指针（支持 `read_offloaded_output` 取回）；
  - **Layer B**：缓存友好型冻结摘要锚点（`thread-compactions`），预算内跨轮 100% 复用摘要前缀；
  - **Layer C**：Pre-Compaction Memory Flush + 滚动摘要（24 轮长会话 Token **`16,801 → 966`，下降 94.3%**）。
- **线上真实事故复盘（`400` 报错，极其适合面试讲！）**：
  - **报错**：`400 Messages with role 'tool' must be a response to a preceding message with 'tool_calls'`。
  - **根因**：旧压缩直接按 `length - keepRecent` 下标硬切，刚好把 `assistant(tool_calls)` 切进了摘要区，把成对的 `tool` 响应留在了尾窗开头，破坏了 OpenAI 协议不变量；加上 `TOOL_CALL_RESULT` 未重置 `messageId` 和 `chat-client.tsx` 缺少 `parentMessageId` 守卫。
  - **修复**：新增 `alignCutToToolBoundary`（向前回溯保证成对原子切分）+ `normalizeMessagesForModel`（发模型前单点协议守卫，清除孤儿 `tool` / 未配对 `tool_calls`）+ 脏锚点自愈；补写精确回归与 **500 组确定性随机 PRNG Fuzz 测试**（`tests/compaction-memory.test.ts`）。
  - **阈值调整**：查明 `deepseek-chat` 上下文窗口为 **128K**（并非 1M），把早期过保守的 `6,000 tokens / 保留 6 条` 调整为 **`96,000 tokens`（75%） / 保留 `10` 条**，并支持 `.env` 覆盖。

### 3.4 `T2 + M2` · 分层记忆、演进链与 `MEMORY.md` 20K 智能注入（提交 `3a235a9`、`b986507`）
- **三层记忆（T2）**：
  - `profile`（长期默认，半衰期 **180 天**）、`episodic`（当次例外/实体绑定，**14 天**）、`task_state`（活跃任务快照，**3 天**）。
  - 冲突三分支：`Reinforce`（重复强化）、`Supersede`（同作用域新值取代旧值，保留 `supersedes/supersededBy` 演进链）、`Coexist`（实体例外与全局默认分层并存）。
  - 优先级：`entity(reference)` > `entity(company+round)` > `entity(company)` > `global(profile)` > 系统默认。
  - 两阶段 Token 预算（Pass 1 保底各层 `25%/35%/40%`，Pass 2 余量回填）：**50 条记忆库 Token `2,298 → 285`（-87.6%），过期泄露 0，8 项留出集 8/8（100%）**。
- **M2（`apps/server/src/persona/service.ts`）**：
  - `selectMemoryPromptBlock(content, query, 20_000)`：≤20,000 字符（含实测 `13,671` 字符 `MEMORY.md`）**100% 完整注入零截断**；超限时置顶核心分区并按中英词法重叠度择优筛选且标注省略块数。
  - 回合结束后经 `hasImplicitMemoryCue` 低成本门控去重排队写入 **待确认记忆提案**（`agent-persona-proposals`），在右侧栏 `身份` 页供用户点 **`采纳 / 忽略`**，**永不静默覆写人工整理的长记忆**。

### 3.5 `T3` · 四级工具权限治理与外部写入恢复（提交 `6ee4eba`）
- **四级策略矩阵**：`read_only`、`local_write`、`external_write`、`destructive`。
- **业务资源版本号乐观锁（`ActionResourceGuard`）**：提案生成时绑定目标日程/资源版本号；目标改期或变动后旧审批自动作废，放行瞬间再做实时校验并 **`409` 拦截**。
- **`outcome_unknown` 恢复**：外部写入超时不确定时，**严禁盲目重试写入**，先执行只读对账（`reconcile`）确认远端是否已落库，做到 **0 重复写入**。治理专项评测 **8 / 8** 通过，B1 基线升至 **9 / 10**。

### 3.6 `P1 / P2 / P3 / N1` · 主动感知循环与端到端触达（提交 `eac4418`、`e42672b`、`b986507`）
- **N1 自然语言抽取**：中英文面试邮件抽取 + 模糊日期/缺时区/非法日历拒入 `issues` 附预填草稿 + 人工确认接口 → **B1 个人管家基线 10 / 10（0 gaps）**。
- **双触发 Loop（P1）**：Event-Driven Push + TaskWorker 租约 Pull 共用 SHA-256 `fingerprint` 去重；结合三层记忆与日历冲突做 4 级分流（`ignore / digest / notify / act_plan`）；14 事件评测关键召回 **100%**、即时打扰降 **64.3%**。
- **四源联动 + Webhook 外推（P2）**：打通 `Interview / Feed / Monitor / Calendar Action`；飞书 v2 卡片 / 企微 / 钉钉 / 通用 HMAC 签名 + AES-256-GCM 密文 + SSRF 防护 + 免打扰时段（Quiet Hours）+ 高危突破（`importance >= 0.9`）；全仓 18 套 **157 / 157** 回归全过。
- **主聊天简报（P3）**：`ThreadService.appendToMainChat` 幂等注入；`notify / act_plan / flushDigest` 同步插入主聊天气泡；`POST /api/proactive/briefing/send` 汇总真实日程/未读邮件/待审批/进行中目标（定时循环开启后每日 08:00 后自动幂等发一次）。

### 3.7 `W2 / W3` · Obsidian 兼容 LLM Wiki（提交 `0eb5059`、`7c0662b`）
- 三层 Markdown 目录（`${DATA_DIR}/wiki/<ownerHash>/`）：`SCHEMA.md` + 只读 `raw/`（SHA-256 幂等）+ 编译 `wiki/{index.md,log.md,topics/,entities/}`。
- **4 步编译管线**：① 检索读取最多 3 篇相关旧页全文；② LLM 交叉综合生成/更新并保留矛盾（`> [!warning] 冲突待确认`）；③ 自动在旧页织入 `## 反向关联` 双向 `[[wikilink]]`；④ 可选 `createStubEntities` 补全空实体页并自动跑 `lint()`。
- **实网 DeepSeek 验证（2026-12-22，`CapyMate` 4 篇测试笔记）**：
  - 4 篇 `raw/` 编译为 **8 篇** `wiki/topics/`（共 15 个 `.md` 文件），`relatedPagesRead` `0 → 2 → 3 → 3`，`backlinksAdded` `2 + 3 = 5`；
  - `wiki_lint`：**0 断链、0 孤儿页、1 处冲突自动捕获**（精准抓出 `6,000 → 96,000 tokens` 变更并生成 Obsidian 警告块！）。
- 与 `nvk/llm-wiki` 差异：对方是给编码 Agent 用的 `SKILL.md` 提示词规约包，咱们是**带鉴权 API、路径穿越/`realpath` 硬隔离、T3 工具权限登记和可视化面板的代码级实现**，目录格式完全互通。

### 3.8 `E1` · 内建 18 项指标评测大屏（提交 `4400dd8`）
- `GET /eval-dashboard`（3 页签亮/暗双主题，对标 Langfuse/LangSmith）：实网遥测、3 栏甘特 Trace 瀑布流 + OTel/Langfuse 导出、评测与安全（严格分离 `model_eval` 与 `ci_guardrail`）。
- **真实 `deepseek-chat` 压测指标**：
  - TTFT：**P50 267 ms / P95 662 ms**；TPOT：**P50 6.2 ms/tok**；吞吐：**172.1 tok/s**；E2E：**P50 450 ms**；
  - 后续轮次 KV-Cache：**76.6%**（`0% → 66.7% → 83.6% → 79.4% → 75.9%`）；
  - **Pass@1 / Pass^3**：**100%**（3/3 全过）；**LLM-as-a-Judge**：忠实度 **5.0/5.0**、幻觉率 **0%**；
  - **Function Calling**：选择准确率 **100%**、Zod 参数合规 **100%**、步数效率 **100%**（含纯致谢 0 误调）；
  - **红队防注入**：**8 / 8（100%）**（含 2 项实网工具/输出劫持 + 6 项 SSRF/Unicode/IDOR 护栏）。

### 3.9 `D2` · Docker 容器化与真实运维排障（提交 `4e87e5c`、`c69aa60`）
- **4 阶段 `Dockerfile`**：只装根后端依赖（`--filter .` 排除 Expo/Playwright），参数化 `NODE_IMAGE` / `NGINX_IMAGE` 与非 root `APP_UID:APP_GID`。
- **2 容器编排**：`openfuse-api-1`（健康检查 + 外部 NVMe 数据卷挂载）+ `openfuse-web-1`（复用 `nginx:latest`，`proxy_buffering off` 保障 SSE 流式不卡顿，端口避开同门 Dify 的 `80/443/5003` 放在 `8081`）。
- **实战排障三连（面试加分！）**：
  1. `/etc/environment` 残留失效代理 `192.168.1.107:7897` 导致 `dockerd` 拉镜像超时 → 备份后注释、`daemon-reload && restart docker` 恢复；
  2. Docker 默认 build 网桥连 `npmmirror` `ETIMEDOUT` → 在 `docker-compose.yml` 为 `api.build` 配置 `network: host`；
  3. 共享服务器 `/` 分区只剩 `12G` → 将 `OPENFUSE_DATA_DIR` 定向挂至独立 NVMe `/home-nv1/2024ldk/openfuse-data`（`153G` 可用），全程不动同门 11 个 Dify 容器与 GPU 任务。

### 3.10 `U1 / U2 / U3` · 桌面 Web 产品化与细节打磨（提交 `5661e7c` → `f0bc187`）
- 参考 Muse 桌面设计：56px 左侧细栏（白底悬停气泡 + `Ctrl+J / Ctrl+K / Ctrl+, / Esc` 快捷键）+ 可展开会话/搜索抽屉 + 两栏圆角设置弹窗（`浅色 / 深色 / 跟随系统` + 6 种主题色 + 真实统计卡片）+ 默认收起的右陪伴栏（`动态 / 批准 / 身份 / 邮件`）+ 两栏 `资源库`。
- 聊天体验：居中日期时间戳、`CompactToolPill` 修复 `查看agent progress` 漏译、AI 消息悬停 `复制 / 引用回复 / ···`、虚线决策卡、服务端魔数校验图片上传（PNG/JPEG/WebP/GIF ≤8MB，实时进入 `资源库 → 图片`）+ Web Speech 语音输入。
- 隐私底线：个人 `SOUL.md`、`MEMORY.md` 仅通过认证 `PUT /api/persona/:kind` 写入服务器私有数据卷，每次提交前自动正则扫密钥与隐私词。

---

## 4. 高频刁钻面试追问 12 题（带回答骨架）

1. **Q：为什么去掉 CopilotKit / AG-UI 而不是继续用？**
   - A：开源 Demo 用 CopilotKit 省事，但引入了强海外云端依赖（`CPK_INTELLIGENCE_API_KEY`）、黑盒 WebSocket 批处理（破坏逐帧流式）、多会话不在自有库以及 +36.3% 打包冗余。自建契约 + `@tanstack/ai` + Hono `streamSSE` + 本地 PG 多会话后，数据主权、流式延迟和部署复杂度全部可控。
2. **Q：为什么不用 LangGraph，自己写 Harness 不会有很多坑吗？**
   - A：确实踩过坑（比如压缩切分引发的 `400 tool/tool_calls` 错配）。但个人管家核心难点不在 DAG 编排图，而在**事项状态、记忆范围、版本审批与可靠恢复**；通过**契约单点守卫（`normalizeMessagesForModel`）+ 500 组确定性随机 Fuzz 测试 + 18 项内建评测回归**，把自研 Harness 的脆弱点收口成了可验证不变量。
3. **Q：KV-Cache 命中率为什么能从 1.5% 升到 85.5%？代价是什么？**
   - A：大模型 KV-Cache 依赖严格前缀字节一致。任何每轮变化的内容（当前时间、动态召回记忆）只要放进 System Prompt，就会让整段前缀失效。代价是尾部 `<turn_context>` 会多一点小开销，以及需要维护 `thread-turn-timestamps` 冻结表，但换来 75%–85% 命中率和 ~72% 输入成本下降，非常划算。
4. **Q：线上 `400` 报错你是怎么定位并彻底根治的？**
   - A：按“协议不变量”查：`tool` 消息必须紧跟带 `tool_calls` 的 `assistant` 消息。发现 `compaction.ts` 按固定下标硬切把工具调用和结果拆散了。根治做三层：① 切点对齐 `alignCutToToolBoundary`；② 发模型前统一 sanitizer；③ 脏锚点自愈。最后用 500 组随机序列 Fuzz 回归锁死。
5. **Q：上下文窗口明明标 128K，为什么还要做 96K 压缩和 Layer A 工具卸载？**
   - A：剩下 25%（32K）要留给静态 System Prompt、`SOUL.md`、工具定义、20K `MEMORY.md`、输出空间以及 Token 估算误差。而 Layer A 把历史 >1,200 chars 的网页/邮件工具输出可逆卸载，既省 Token 又减少无关旧数据对模型的干扰（Lost in the Middle），需要时还能按 `ref` 取回。
6. **Q：三层记忆和 `MEMORY.md` 是什么关系？不会重复冲突吗？**
   - A：结构化三层记忆（DB）负责**机器可裁决的精确偏好与例外**（如面试提前量 `120m` vs `30m`，直接被业务引擎调用）；`MEMORY.md` 是**人类可读可编辑的长期笔记**（M2 采用提案制更新，绝不静默覆写）。两者在提示词里都标注为 `data_only="true"`，永不覆盖系统安全与审批边界。
7. **Q：为什么不直接把聊天记录静默自动写入 LLM Wiki？**
   - A：日常闲聊噪声大，静默直写会迅速污染知识库。当前采用**显式投递（API/控制台/工具）+ 关联读页 + 冲突 Callout 保留**；未来可加 `wiki/inbox/` 缓冲层做定时园丁整理。
8. **Q：LLM Wiki 和传统向量 RAG 有什么本质区别？**
   - A：RAG 是**查询时临时拼凑**碎片（易丢跨文档关联和演变冲突）；LLM Wiki 是**摄入时提前编译**成结构化、可人工审计、可双链跳转的 Obsidian Markdown（查询先读 `index.md` 定位），新旧数字矛盾会显式标 `[!warning] 冲突待确认`，适合个人长期知识沉淀。
9. **Q：审批后网络超时（`outcome_unknown`），你怎么防止给 HR 连发两封邮件？**
   - A：绝不盲目自动重试外部写入。把状态置为 `outcome_unknown`，强制走只读对账函数 `reconcile` 去远端核查是否已产生目标记录/消息，确认不存在才允许人工重新发起。
10. **Q：你这套评测 Pass^3 = 100%、Judge = 5.0 不会是题太简单了吗？**
    - A：会主动说明口径边界：当前样本量偏小（3 轮完整试跑 + 6 项实网 FC + 2 项实网红队 + 6 项代码护栏），更适合做**冒烟基线与回归防退化**，而不是宣传绝对能力上限。下一步需要扩充多轮冲突/长尾对抗数据集并引入外部独立 Judge 模型避免同源偏置。
11. **Q：Nginx 在这套部署里起了什么作用？为什么必须关 `proxy_buffering`？**
    - A：Nginx 既托管 Expo Web 静态打包产物，又同源反代 `/api/*` 和 `/eval-dashboard`（消除跨域并隐藏后端 `8787` 端口）。默认情况下 Nginx 会攒满缓冲区再转发响应，导致 SSE 流式打字机失效变回“整段蹦出”，因此必须显式 `proxy_buffering off`。
12. **Q：如果用户数从 1 人变成 1,000 人，第一步要改什么？**
    - A：把单机 PGlite 换成托管 PostgreSQL（开 pgvector），引入 Redis 做分布式限流/并发锁/会话缓存，把文件与 PDF/图片迁到 OSS/TOS 对象存储，再把 TaskWorker 与浏览器沙箱拆成独立可扩缩容器，补上 CI/CD、Sentry 告警与 Prometheus 监控。

---

## 5. 坦诚的工程边界与后续待办（加分项）

- **当前未做 / 受阻（`I1`）**：
  - 真实个人邮箱 OAuth / 授权码（QQ/163/Gmail）与实时天气/AQI 数据源尚未配置；
  - 远端 `192.168.5.7` 暂未启动 Playwright 浏览器 worker（`/api/health` 中 `browserConfigured: false`，若启动需挂载到 `/home-nv1` 保护 `/` 的 `12G` 余量）；
  - 资源库 `视频 / 播客 / + 创建图片` 当前为预留占位；原生 iOS App 暂缓；
  - `liudongkun/seahare` 上 `4167414` → `b986507`（共 5 笔提交）已在本地与远端服务器验证，待确认推送至 GitHub。

---

## 6. 配套源码与原始文档速查

- [docs/INTERVIEW_PREP_LOG.zh-CN.md](./INTERVIEW_PREP_LOG.zh-CN.md)（逐阶段详录 01–13）
- [docs/CHANGES_FROM_UPSTREAM.zh-CN.md](./CHANGES_FROM_UPSTREAM.zh-CN.md)（上游 vs 二开逐文件对照）
- [docs/HARNESS_WALKTHROUGH.zh-CN.md](./HARNESS_WALKTHROUGH.zh-CN.md)（Harness 源码导读）
- [docs/evals/](./evals/)（全部脱敏评测 JSON 快照）
