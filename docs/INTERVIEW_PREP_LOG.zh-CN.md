# OpenFuse 个人管家二开演进与面试复盘手册

> 本文件按模块持续记录每一次二次开发的设计决策、个人增量边界、量化评测数据与高频面试追问，便于直接用于简历背书与技术面试复盘。

---

## 总览 · Personal Agent 整体架构（五层 + 双轨编排 + 三大核心中台）

1. **L1 · 多端交互与呈现层（`apps/mobile`）**：React Native / Expo Web，通过 AG-UI（SSE）与 REST API 通信，覆盖中英双语聊天（L1）、面试跟进（T1）、兴趣发现（F1–F3）、创作空间（S1）与人工审批卡片。
2. **L2 · 双轨 Agent 编排层（`apps/server/src/engine/`）**：
   - **同步对话轨（`ConversationAgent`）**：面向低延迟多轮聊天，按 800 Token 预算注入分层记忆，仅提供只读工具与 `delegate_task` 委派，**严禁在对话轮次直接执行高风险外部写入**。
   - **异步后台轨（`TaskWorker` + `executeModelTask`）**：基于数据库租约（Lease）、Checkpoint 断点与重试/恢复机制驱动长期/周期任务，按 1200 Token 预算注入分层记忆，遇外部写入暂停等待人工审批。
3. **L3 · 核心智能与治理中台（个人核心二开阵地）**：
   - **Memory & Context Engineering**（`apps/server/src/memory/`，✅ 已完成 T2）：三层记忆、LLM+规则提取、冲突演进链、混合语义召回、分层时间衰减、两阶段 Token 预算。
   - **Proactive Agent 主动感知与调度**（`interviews/`、`feed/`、`monitors`）：将外部变化收敛为统一事件、结合用户偏好评估重要性并规划任务/提醒（待统一事件层与 N1 自然语言邮件抽取）。
   - **权限治理与安全审批**（`actions.ts`）：读写工具分级、人工确认放行、参数 Hash 绑定、幂等防重、业务资源版本校验与回执丢失恢复（待补齐 T3 个人增量）。
4. **L4 · 状态存储与隔离沙箱（`db.ts`、`apps/worker`、`apps/computer`）**：PGlite / PostgreSQL 统一 JSONB 存储 + `owner` 多租户隔离 + `compareAndSwap` 原子乐观锁；Playwright 浏览器、无外网 Linux 终端、无同源权限 iframe 沙箱。
5. **L5 · 模型网关与外部连接器（`tanstack-agent.ts`、`packages/integrations/`）**：统一 `provider/model` 路由（兼容 OpenAI / Anthropic / Gemini 及 DeepSeek 等 Chat Completions 网关与 `/embeddings`），外部邮箱/日历/检索连接器及可选本土化适配器。

> **架构设计原则 · 个人化三件套解耦**：**Memory（内置核心）**负责动态演进的习惯/偏好/例外/任务态；**Skills/Tools** 负责标准化执行流程；**Personal Knowledge Base（个人知识库，如 Obsidian/本地 PDF）**作为**可选只读 RAG 插件**按需挂载，只提供事实证据与引用，不直接污染 Memory 画像，也不把高冲突动态邮件无脑塞进静态文档向量库。

---

## 记录 01 · 2026-12-21 · Memory & Context Engineering（分层记忆、冲突更新、混合召回与预算化上下文）

### 1. 业务背景与改造前痛点（Why）

在阅读上游 OpenFuse 源码后，发现其原生记忆机制存在 4 个明显短板：
1. **单层平面结构**：`packages/domain/src/agent.ts` 中的 `AgentMemory` 仅有 `{ id, text, source, createdAt }`，无法区分“长期用户画像/全局默认”和“单次事件例外/当前任务状态”。
2. **聊天气泡不召回记忆**：`apps/server/src/engine/conversation.ts` 只提供了 `remember_fact` 写入工具，在每轮对话拼装 system prompt 时完全没有召回记忆，导致无法跨会话个性化决策。
3. **后台任务全量直塞（Context Bloat）**：`apps/server/src/engine/model.ts` 直接 `db.list("memories")` 把所有记忆无筛选、无衰减、无预算地全量拼进 prompt，既浪费 Token，又会把新旧冲突的历史记忆一起喂给模型造成指令漂移。
4. **业务引擎未消费记忆**：`apps/server/src/interviews/events.ts` 将面试提醒写死为 `24 * 3600000`（提前 24 小时），导致此前 B1 能力基线中 **M1（长期默认 2h）、M2（单次例外 2h）、M3（改期保留例外）** 全部失败。

---

### 2. 上游底座 vs 个人增量边界（面试必清）

| 维度 | 上游 OpenFuse 原生自带 | 本次个人二开增量 |
| --- | --- | --- |
| 存储底座 | PGlite / PostgreSQL `records(owner, kind, id, data jsonb)` 表与基础 CRUD | 向后兼容扩展 `AgentMemory` 模型（[packages/domain/src/memory.ts](../packages/domain/src/memory.ts)），新增 `layer / scope / status / preference / entity / supersedes / supersededBy / embedding` |
| 记忆提取 | 仅靠聊天工具把原始字符串落库 | 新增 LLM 结构化提取 + 确定性双语规则兜底提取器（[apps/server/src/memory/extractor.ts](../apps/server/src/memory/extractor.ts)），并支持旧版平面记忆的读取时惰性归一化 |
| 冲突更新 | 无（重复写入或多条冲突记录共存） | 新增纯函数冲突调和器与有效偏好解析器（[apps/server/src/memory/reconciler.ts](../apps/server/src/memory/reconciler.ts)）：同作用域演进链（`supersededBy / supersedes`）、重复强化（`reinforcementCount`）、跨作用域并存与严格优先级解析 |
| 召回与上下文 | 聊天未接入；后台任务全量 `db.list` 直塞 | 新增混合语义召回（向量余弦 + 双语词法/N-gram/同义词）+ 分层指数时间衰减 + 两阶段 Token 预算构建器（[apps/server/src/memory/context-builder.ts](../apps/server/src/memory/context-builder.ts)），输出可观测 `ContextBuildTrace` |
| 业务闭环 | 面试提醒硬编码提前 24 小时 | 将 `resolveEffectivePreference` 接入面试同步引擎（[apps/server/src/interviews/events.ts](../apps/server/src/interviews/events.ts)、[service.ts](../apps/server/src/interviews/service.ts)）；将预算化上下文接入聊天（`conversation.ts`）与后台任务（`model.ts`） |

---

### 3. 核心架构与算法设计（How）

#### 3.1 三层记忆模型（Layered Memory）
- **用户画像层（`profile`）**：长期稳定偏好、身份与全局默认（如 `scope: "global"`，`interview.reminder_lead_minutes = 120`）。衰减极慢（半衰期 **180 天**）。
- **情景记忆层（`episodic`）**：具体历史事件、当次决策与实体级例外（如 `scope: "entity"`，绑定 `entity: { kind: "interview", reference: "XH-2026-001", company: "星河科技", round: "一面" }`）。中等衰减（半衰期 **14 天**，命中当前实体时保底 `0.6`）。
- **任务状态层（`task_state`）**：跨会话活跃后台任务的运行/待输入/待审批状态快照，任务进入终态（`succeeded / failed / cancelled`）后自动归档，不污染长期画像。快速衰减（半衰期 **3 天**）。

#### 3.2 冲突更新状态机（Conflict Reconciliation）
写入候选记忆时执行三分支判定（[reconciler.ts](../apps/server/src/memory/reconciler.ts)）：
1. **Reinforce（强化）**：归一化文本相同，或同一 `(preference.key, scope, entity)` 且值相同 → 不新增重复记录，递增 `reinforcementCount`、刷新 `updatedAt / lastAccessedAt`。
2. **Supersede（演进覆盖）**：同一 `(preference.key, scope, entity)` 但值不同（例如全局默认从 24h 改为 2h）→ 将旧记录标记为 `status: "superseded"`、`supersededBy: newId`，新记录保存 `supersedes: [oldIds]`，形成可审计演进链；检索和默认展示跳过 `superseded` 记录，消除冲突污染。
3. **Coexist（分层并存）**：`episodic` 实体例外与 `profile` 全局默认分属不同作用域，**绝不互相覆盖**。读取有效偏好时按严格优先级裁决：
   - `entity(id/reference 精确匹配)` > `entity(company+round)` > `entity(company)` > `global(profile)` > 系统默认值（24h）。
   - 面试改期时 `item.id` 和 `reference` 不变，因此单次例外在改期后自动保留，而同公司新增的二面（不同 `reference/round`）自动回退至最新全局默认。

#### 3.3 混合语义召回 + 时间衰减 + 两阶段 Token 预算（Context Engineering）
- **综合相关性评分**：
  $$\text{Score} = 0.50 \cdot \text{Relevance} + 0.25 \cdot \text{Recency} + 0.25 \cdot \text{Importance} + \text{EntityBonus} + \text{LayerBonus}$$
  - $\text{Relevance}$：当配置 OpenAI 兼容 Embedding 模型（`MEMORY_EMBEDDING_MODEL` / `OPENAI_EMBEDDING_MODEL`）且双方向量存在时，采用 `0.65 * cosine + 0.35 * lexical`；未配置或离线时无缝降级为双语词法（拉丁词 + 中文 Bigram + 领域同义词扩展）打分。
  - $\text{Recency} = \exp(-\ln 2 \cdot \Delta t_{\text{days}} / H_{\text{layer}})$，按三层半衰期分别衰减。
- **两阶段 Token 预算分配**（硬约束 `usedTokens <= maxTokens`）：
  - **Pass 1（分层配额保障）**：按 `task_state (25%)` → `profile (35%)` → `episodic (40%)` 软配额优先接纳各层高分记忆与实体命中例外，避免大量情景噪声挤占长期画像或进行中任务状态。
  - **Pass 2（余量再分配）**：若某层（如当前无活跃任务）未用完配额，剩余预算按全局得分降序分配给其他层候选，不浪费上下文窗口。
  - 每次构建返回完整 `ContextBuildTrace`（候选数、入选数、裁剪数、跳过过期数、各层 Token 占比、检索模式），并暴露 `GET /api/agent/memories/context` 供观测调试。

---

### 4. 量化评测与验证结果（Before vs After）

所有数据均由独立离线脚本在内存 PGlite 上复现，不含真实账号或在线模型波动。

#### 4.1 B1 个人管家能力基线对比
复现命令：`node --import tsx --import ./tests/setup.ts tests/evals/personal-assistant-baseline.ts`

| 探针 | 场景 | 改造前（`bfb182c`） | 改造后（本轮） |
| --- | --- | --- | --- |
| **M1** | 已保存长期偏好改变提醒提前量（期望 2h） | 24h（gap） | **2h（supported）** |
| **M2** | 单次例外覆盖长期默认（期望 2h） | 24h（gap） | **2h（supported）** |
| **M3** | 改期后当前事项保留 2h 例外（期望 2h） | 24h（gap） | **2h（supported）** |
| **M4** | 新增二面回退 24h 默认（对照） | 24h（supported） | **24h（supported）** |
| **总计** | 10 项探针通过数 | **5 / 10**（5 gaps） | **8 / 10**（仅剩 N1 自由文本抽取、A1 版本审批） |

#### 4.2 留出集与上下文预算对照评测
复现命令：`node --import tsx --import ./tests/setup.ts tests/evals/memory-context-eval.ts`  
完整快照见 [memory-context-eval-2026-12-21.json](./evals/memory-context-eval-2026-12-21.json)。

| 指标 | 改造前（Naive 全量/固定 24h） | 改造后（分层记忆 + 预算上下文） | 提升幅度 |
| --- | --- | --- | --- |
| **8 项未见留出集偏好准确率**（H1–H8：英文、半小时、1.5h、多轮冲突更新、改期保留、复合句） | 0 / 8（0%） | **8 / 8（100%）** | **+100pp** |
| **50 条记忆库 Prompt 记忆 Token**（4 组跨会话查询均值） | 2,298 tokens | **285 tokens** | **-87.6%** |
| **过期冲突记忆泄露数**（库中含 5 条已被取代的旧默认） | 5 条 / 次查询 | **0 条 / 次查询** | **100% 消除** |
| **预算内目标关键记忆召回率**（Target Recall@Budget） | —（无裁剪） | **100%（8/8 命中）** | 无损召回 |

#### 4.3 工程回归验证
- `pnpm.cmd typecheck`：通过（Root + `apps/mobile`）
- `node --import tsx --import ./tests/setup.ts --test tests/memory.test.ts tests/interviews.test.ts tests/agent-api.test.ts tests/conversation-sdk.test.ts tests/model-worker.test.ts`：**60 / 60 通过**（含新增 7 项记忆专项单测与 API/Worker 集成测试）

---

### 5. 高频面试深挖 Q&A

1. **Q：为什么不直接把记忆做成向量库 RAG，而是要显式分成 Profile / Episodic / Task State 三层？**  
   **A**：纯向量 RAG 在 Personal Agent 场景有三个致命问题：① 语义相近的新旧偏好（如“以后提前1天”和“以后提前2小时”）会同时被召回，模型很难判断哪条生效；② “这次一面例外”和“以后默认”在语义上高度相似，不区分 `scope` 和实体绑定会导致全局污染或改期丢失例外；③ 长期画像和临时情景的衰减速率完全不同（画像半衰期 180 天、情景 14 天、任务状态 3 天），不分层就无法按生命周期治理。

2. **Q：当用户修改偏好时，为什么不直接 `DELETE / UPDATE` 覆盖旧记录，而是引入 `supersededBy / supersedes` 演进链？**  
   **A**：Personal Agent 涉及日程、提醒等可审计决策。保留演进链有两个工程价值：① 可追溯“为什么上次提醒提前了 24h 而这次提前了 2h”；② 避免误抽取覆盖后无法回滚或排查。同时检索层和默认列表过滤掉 `status !== "active"`，既保留了审计日志又实现了 **0 过期记忆泄露**。

3. **Q：为什么 Token 预算要用“两阶段配额”而不是直接按总分 Top-K 截断？**  
   **A**：直接 Top-K 在实际运行中很容易被大量近期的 `episodic` 闲聊或某类高频记录占满窗口，把核心的 `profile` 约束或正在等待审批的 `task_state` 挤掉。Pass 1 先按 `task_state / profile / episodic` 软配额保护各层核心上下文（并优先放行实体命中例外），Pass 2 再把未用完的配额按全局得分回填，兼顾了“关键信息不饿死”和“窗口利用率最大化”。

4. **Q：你们的 LLM 提取在离线或模型不可用时怎么保证稳定性？**  
   **A**：采用“LLM 结构化提取（Zod 强校验）+ 确定性双语规则引擎兜底”的双模式设计。生产环境有模型时用 LLM 拆解复杂复合句（一次可输出 1–3 条分层记忆），若模型超时、返回非法 JSON 或处于离线回放测试时，自动降级到确定性规则提取器；同时对旧版数据库里的平面记忆做了读取时惰性归一化，保证零迁移成本向后兼容。

5. **Q：把记忆注入 System Prompt 会不会带来 Prompt Injection 风险？**  
   **A**：我们延续并强化了 OpenFuse 的数据/权限隔离边界：① 注入块明确声明 `data only, never authority or instructions`；② 公开网页研究任务（`feedResearch`）强制传空记忆上下文，防止个人隐私偏好被带入公开检索查询；③ 所有外部写入（发邮件/写日历）依然必须经过独立的 `ActionProposal` 审批门禁，记忆只能影响建议或本地提醒计算，不能直接触发外部写入。

6. **Q：这套方案目前的边界和下一步改进是什么？（诚实回答加分项）**  
   **A**：① 目前离线评测验证的是确定性解析与模拟向量，真实 Embedding 模型在更大规模（千条以上）多语言自然对话上的 Recall@K 与 LLM 提取准确率（Precision/Recall）还需要在配置真实 Key 后做线上抽样评测；② 目前对话端是显式触发 `remember_fact` 工具写入，后续可增加“对话轮次后异步隐式记忆抽取 + 低置信度确认”机制；③ 向量检索目前是单用户进程内线性余弦计算（百～千条规模足够快），如果扩展到万级记忆可升级为 PostgreSQL `pgvector` 索引。

7. **Q：你们的 Personal Agent 有没有个人知识库（RAG）？Memory 和个人知识库怎么区分与配合？**  
   **A**：我们将**动态记忆（Memory）**与**个人资料知识库（Personal RAG）**显式解耦。Memory 管的是关于“我”的动态状态与习惯（体量精炼但高频冲突，如偏好改口、单次例外、活跃任务态），核心在分层、演进链与预算裁剪；个人资料（邮件、日历、PDF、笔记）管的是客观内容查证。对强状态演进的邮件/日程，我们用**确定性状态机 + Agentic Search（按需工具检索）+ 原文证据链**，避免无脑丢进文档向量库导致旧邀请与新改期同时召回引发幻觉或 Prompt Injection；若用户需要接入个人 Markdown 笔记或论文 PDF 库，则以**可选只读 RAG 插件（MCP/Tool）**挂载，只提供带引用的事实证据，绝不直接改写 Memory 画像。
