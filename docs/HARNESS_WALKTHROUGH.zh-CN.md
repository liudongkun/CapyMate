# OpenFuse 核心 Harness 源码讲解

阅读基线为本地提交 `2af2e03`，核对日期为 2026-11-23。面向正在基于 OpenFuse 二次开发个人管家的读者。源码位置按此版本记录，后续可用函数名搜索。文中的短代码块是源码摘录，省略部分会另行说明，流程图表达调用关系。

## 1. Harness 在这个项目里负责什么

Harness 指围绕模型建立的运行控制层。它为每次运行组装消息、状态和工具，执行模型提出的工具调用，并管理停止、等待、持久化、恢复及外部审批。

OpenFuse 把这部分职责分布在多个文件中。模型选择下一步动作，服务端函数执行具体操作，TaskWorker 管理长期任务，ActionService 管理审批，Store 保存进度与结果。理解这些模块之间的调用，比只阅读某一段提示词更容易掌握项目。

| 需要回答的问题 | 对应代码 |
| --- | --- |
| 请求进入后创建哪个 Agent | `agent.ts` 的 `makeRuntime` |
| 聊天模型能用哪些工具 | `engine/conversation.ts` 的 `runInternal` |
| 消息如何送入模型，工具结果如何继续运行 | `engine/tanstack-agent.ts` 的 `tanstackAgent` |
| 委派工作如何保存成任务 | `engine/service.ts` 的 `createTask` |
| 任务何时执行，谁有权更新它 | `engine/worker.ts` 的 `tick`、`run` |
| 后台模型如何执行并暂停 | `engine/model.ts` 的 `executeModelTask` |
| 外部写入如何审批 | `actions.ts` 的 `propose`、`decide` |
| 恢复时读取哪些内容 | `model.ts` 的任务上下文、`db.ts` 的记录与 CAS |

## 2. 从启动到两条执行路径

`index.ts` 先读取配置、打开数据库、恢复中断的审批操作，然后构造服务。启用任务 Worker 时调用 `agent.start()`。

```ts
await db.recoverInterruptedActions();
const { app, agent } = await createApp(db, config);
if (config.taskWorkerEnabled) agent.start();
```

启动恢复把残留的 `executing` 审批标记为 `outcome_unknown`，让结果不明的操作保留核对状态。源码见启动入口和数据库恢复函数。[index.ts](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/server/src/index.ts:11) · [db.ts](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/server/src/db.ts:153)

`createApp` 将 WorkspaceService、ActionService、BrowserService、ComputerService 和 AgentService 组装起来。ActionService 的执行回调指向 WorkspaceService，因此审批通过后才会进入具体连接器。`makeRuntime` 创建 CopilotRuntime，并根据配置选择 ConversationAgent 或远程 AG-UI Agent。前端通过 `/api/copilotkit` 与它通信。[app.ts](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/server/src/app.ts:31) · [agent.ts](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/server/src/agent.ts:28)

```mermaid
flowchart TD
    U[用户发送请求] --> F[前端消息与工具卡片]
    F --> R[Hono API / CopilotRuntime]
    R --> C[ConversationAgent]
    C --> Q[查询工具并直接回答]
    C --> D[委派工具]
    D --> DB[(数据库中的 tasks)]
    DB --> W[TaskWorker 领取任务]
    W --> S[专用业务流程]
    W --> M[executeModelTask]
    M --> T[工具执行与检查点]
    T --> M
    M --> A[准备审批或等待输入]
    A --> DB
```

## 3. 沿一次“帮我查面试邮件”追代码

前端给当前线程添加用户消息，然后调用 `copilotkit.runAgent({ agent })`。`useAgent` 绑定线程和服务端的 `default` Agent。界面的 `useRenderTool` 决定邮件、任务等工具结果如何显示。[chat.tsx](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/mobile/src/chat.tsx:249)

ConversationAgent 的 `runInternal` 读取当前输入，根据配置组装工具。它为本次用户消息构造 `requestKey`，再把工具名和参数摘要加入操作键，帮助部分写入型工具在重放时复用记录。[conversation.ts](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/server/src/engine/conversation.ts:44)

工具采用 `defineTool` 注册，包含名称、说明、参数 Schema 和执行函数。下面的调用关系对应 `search_mail` 的实际实现，返回值还有条数限制与截断标记。

```text
search_mail({ query })
  → workspace.searchMail(owner, query)
  → 返回邮件摘要和 threadId
read_mail_thread({ threadId })
  → workspace.thread(owner, threadId)
  → 返回正文
模型根据工具结果回答
```

`owner` 来自服务端身份验证，绑定到 Agent 实例。模型只需提供查询参数，服务端使用已绑定用户访问数据。参数结构和正文长度限制也由代码控制。[邮件搜索工具](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/server/src/engine/conversation.ts:211)

## 4. 模型工具 Loop 真正在哪里

核心适配在 `tanstackAgent`。它创建 CopilotKit `BuiltInAgent`，使用 TanStack factory，把 AG-UI 输入转为 TanStack AI 输入，再发给模型适配器。[tanstack-agent.ts](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/server/src/engine/tanstack-agent.ts:123)

下面是其中几行源码摘录。

```ts
const converted = convertInputToTanStackAI(input);
```

```ts
messages: converted.messages,
systemPrompts: system ? [system] : [],
```

工具通过 `toolDefinition` 配合 `.server(...)` 绑定到执行函数。TanStack AI 负责在一次运行内衔接模型输出、工具调用和工具返回。项目通过 `agentLoopStrategy` 规定循环继续条件。

```ts
agentLoopStrategy: (state) =>
  maxIterations(options.maxSteps)(state) && (options.shouldContinue?.() ?? true),
```

一次典型运行是模型请求 `search_mail`，程序执行并返回结果，模型再请求 `read_mail_thread`，最后生成回答。一次工具循环迭代可能包含多个调用，`maxSteps` 应理解为框架迭代上限。

当前普通聊天上限为 6，`e2b-desktop` 场景为 16。后台通用模型任务上限为 16。后台还有 `shouldContinue` 判断，一旦设置等待或完成结果，后续循环就停止。后台模型运行有五分钟超时，也响应中止信号。[聊天配置](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/server/src/engine/conversation.ts:398) · [后台运行](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/server/src/engine/model.ts:337)

`textOnlyToolResult` 等适配代码处理工具结果与事件的呈现，`reportStepLimit` 在达到迭代上限时补充提示。这些都属于 harness 对模型运行的控制。

## 5. Tool 与 MCP 在代码中怎样连接

聊天模型看到的是项目注册的工具名称与 Schema。工具的执行函数可以访问本地服务、普通 HTTP API，也可以调用 MCP 服务。

当前 `SearchService` 使用 MCP SDK，构造 `Client` 和 `StreamableHTTPClientTransport`，连接 Parallel 搜索服务，然后请求 `tools/call`，工具名为 `web_search`。返回结果经过 Schema 校验、响应体大小限制和正文截断。[search.ts](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/server/src/search.ts:64)

```text
模型的 search_web
  → OpenFuse SearchService
  → MCP Client + Streamable HTTP
  → 外部 web_search
  → 结果校验
  → 返回模型上下文
```

Google 邮件和日历使用 WorkspaceService 与 Google 集成。浏览器操作通过 BrowserService 连接浏览器 Worker。当前搜索 MCP 的地址和调用方式在代码中固定配置，扩展其他 MCP 工具需要增加接入与权限逻辑。

## 6. 沿“交给后台继续办”追代码

聊天中的 `delegate_task` 调用 `AgentService.createTask`。任务记录包含 `id`、`kind`、`status`、`prompt`、`plan`、`state`、`evidence`、`actionId`、租约字段和产物 ID。存在幂等键时，任务 ID 由键的哈希生成，已有记录会被复用。[委派入口](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/server/src/engine/conversation.ts:334) · [任务创建](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/server/src/engine/service.ts:218)

TaskWorker 默认每秒扫描任务，筛选排队任务、已到期的定时任务、租约过期的运行任务，以及需要检查审批结果的任务。当前单个 Worker 的领取批次受最多 3 个在途任务限制。它使用进程定时器和数据库扫描进行调度。[worker.ts](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/server/src/engine/worker.ts:65)

### 租约让多个执行者协调工作

`run` 为一次领取生成新的 `leaseId`，默认租约 60 秒，通过 CAS 把任务改为 `running`。只有记录仍符合预期状态及旧租约时，领取才成功。当前 Worker 大约每 20 秒续租。

`guard()` 在操作前重新读取记录，检查当前 Worker 的租约是否仍有效，任务是否仍为 `running`。`checkpoint()` 写入时再次使用相同租约和状态作为数据库条件。暂停、取消和其他 Worker 接管都会影响旧执行者后续更新的资格。[领取与检查点](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/server/src/engine/worker.ts:123)

```ts
{ leaseId, status: "running" }
```

上面这个条件在检查点写入中很重要。Store 的 CAS 对应一条条件更新 SQL，匹配预期数据才合并补丁并返回记录。

```sql
UPDATE records
SET data=data || $5::jsonb, updated_at=now()
WHERE owner=$1 AND kind=$2 AND id=$3 AND data @> $4::jsonb
RETURNING data
```

它把资格检查与更新放进同一次数据库操作中。[db.ts](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/server/src/db.ts:93)

### 恢复与失败如何处理

进程退出后，运行任务的租约最终过期，后续 Worker 可重新领取并使用保存状态继续执行。丢失租约或收到中止信号时，Worker 尝试按当前租约条件释放任务。一般执行错误会记录错误并将任务置为 `failed`，用户可以重试。Monitor 专用流程另有失败退避与暂停逻辑。

检查点保存了业务数据，但外部请求可能在任意时间完成。对于外部写入，仍需要审批执行记录和结果核对来处理请求成功与本地落库之间的间隙。

## 7. 后台模型的工作上下文怎样组织

`AgentService.execute` 根据任务类型选择处理器。文档、监控、财务和面试有各自分支，通用任务最后调用 `executeModelTask`。因此后台任务的一次调度可能直接执行确定性代码，也可能启动模型工具循环。[service.ts](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/server/src/engine/service.ts:841)

`executeModelTask` 中的工具包装器做了几件具体工作。

1. 用 `serial` 队列串行处理工具，保持检查点更新顺序。
2. 检查 `outcome` 是否已经进入等待或结束状态。
3. 调用 `ctx.guard()`，确认当前任务仍可执行。
4. 保存运行事件，再校验参数并执行工具。
5. 将工具错误变成模型可读取的错误结果。

`cached` 对部分工具用名称和参数生成操作键，把结果写入 `task.state.operations`。后续运行可复用已保存结果。具体适用范围由调用 `cached` 的工具决定。[model.ts](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/server/src/engine/model.ts:43)

工具的控制作用如下。

| 工具 | 对 harness 的影响 |
| --- | --- |
| `set_plan` | 把计划写入检查点 |
| `read_mail_thread` | 返回邮件，同时保存来源证据 |
| `save_artifact` | 保存结构化产物和关联 ID |
| `ask_user` | 设置 `waiting_input` 和待回答问题 |
| `prepare_email` / `prepare_event` | 保存操作提案，设置 `waiting_approval` |
| `finish_task` | 保存报告，调用完成逻辑 |

任务暂停后，Worker 释放本次运行。用户补充答案时，`AgentService.answer` 保存答案并让任务再次排队。下一次运行重新组装上下文。[answer](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/server/src/engine/service.ts:376)

## 8. Memory 和恢复上下文具体怎么接入

后台模型读取长期记忆的实际代码如下。

```ts
const memories = await service.db.list<{ text: string; source: string }>(owner, "memories");
```

系统提示词中的个人上下文包含记忆文本与来源、`task.state`、`task.evidence` 和 `task.artifactIds`。用户消息由任务原始要求与 `taskAnswers(task.state)` 拼成。恢复依赖这些已保存的内容。[model.ts](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/server/src/engine/model.ts:331)

| 内容 | 保存与使用方式 |
| --- | --- |
| 当前会话消息与工具结果 | 作为模型本次运行输入，线程由 CopilotKit/Intelligence 体系管理 |
| 任务工作状态 | 保存计划、操作结果、证据、用户答案与产物，恢复时重新组装 |
| 长期个人记忆 | 按用户保存 text、source、createdAt，后台通用模型任务全量读取 |
| 面试事项当前状态 | 单独保存事项版本、有效时间、历史与提醒 |

`remember_fact` 保存用户明确提供或确认的偏好，设置页提供新增、编辑和删除入口。普通聊天可通过 `agent_status` 读取记忆。当前项目自己实现的记忆选择主要是按用户读取，事项范围、有效期、冲突消解和语义检索仍需要扩展。[remember_fact](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/server/src/engine/conversation.ts:380)

聊天历史的底层存储、截断与摘要策略由所用框架和服务影响。此文核对了仓库中的输入与接入路径，框架内部的完整历史管理策略需要进一步查其实现才能给出保证。

## 9. 审批怎样让执行暂停，再接着运行

`prepare_event` 先调用 `service.prepare`，保存一张日历创建提案。通常会把 `outcome` 设为 `waiting_approval`，让模型循环结束。如果同一操作已有成功回执，则复用结果。[model.ts](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/server/src/engine/model.ts:272)

ActionService 的 `propose` 保存操作内容、内容哈希、账号连接、目标版本及过期时间。用户点击批准后，`decide` 检查所有者、哈希、状态、过期时间、账号连接与相关任务状态，再通过数据库 `claim` 领取操作，之后执行 WorkspaceService 的回调。[actions.ts](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/server/src/actions.ts:39)

```mermaid
sequenceDiagram
    participant M as 后台模型
    participant A as ActionService
    participant D as 数据库
    participant U as 用户界面
    participant W as TaskWorker
    M->>A: prepare_event
    A->>D: 保存 awaiting_review 提案
    M->>D: 任务等待审批
    U->>A: 批准指定提案与哈希
    A->>D: 原子领取为 executing
    A->>A: 调用连接器并保存回执
    W->>D: 检查审批结果
    W->>W: 读取 approvalResult 后继续任务
```

成功操作记为 `succeeded`，明确失败记为 `failed`，回执不明保留 `outcome_unknown`。重复批准通过状态检查和原子领取受到约束。启动恢复也会将中断的 `executing` 改为结果不明。

目前已接入日历目标版本校验。面试事项改期后如何让旧审批失效，仍需把事项 ID 和业务版本接入审批领取与执行路径。现有能力基线通过本地 sample 日历复现了这个集成缺口，细节见基线报告。[能力基线](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/docs/PERSONAL_ASSISTANT_BASELINE.md)

## 10. 浏览器、电脑和 JEV 怎样加入 harness

浏览器 Worker 在 `apps/worker`，负责浏览器会话等能力。TaskWorker 在 API 服务中调度持久任务。ComputerService 及 `computerTools` 为模型提供电脑操作能力，具体可用工具受配置影响。工具调用前同样使用中止信号和任务资格检查。阅读时可以沿 `computerTools` 的注册位置追到后端提供商。[conversation.ts](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/server/src/engine/conversation.ts:149)

JEV 通过可选的 `present_choices` 工具加入聊天。当前适配器决定澄清、比较或普通回答的交互形式，并给准备好的候选项评分。面板、候选集版本和选择状态会保存，后续用户选择还要校验面板版本。面试候选与事项更新可以复用这套交互能力，具体业务连接仍要实现。[JEV 工具](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/server/src/jev/tools.ts:29)

## 11. 用我们新增的面试功能贯穿一次

用户说“持续跟进面试邮件”时，模型可调用 `track_interview_mail`。页面同步按钮也调用同一个任务创建入口。`trackInterviewMail` 按账号连接复用稳定任务，Worker 领取后进入 `kind === "interview"` 分支。[入口](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/server/src/engine/service.ts:82)

```text
trackInterviewMail
  → 创建或恢复 interview 任务
  → TaskWorker 领取并注入 guard / checkpoint / event
  → InterviewService.sync 搜索并读取邮件
  → ingest 读取事项聚合
  → applyInterviewMails 校验、关联、去重、比较新旧
  → CAS 按 revision 保存新状态
  → 返回 scheduled，nextRunAt 设为一分钟后
```

这里复用了上游调度和执行上下文，新增的业务逻辑集中在 `interviews/`。处理器通过明确字段解析邮件，用公司、轮次和编号关联事项，按发送时间判断旧通知。事项、证据、回执和提醒保存在同一聚合内，使用 revision 做 CAS。[同步与保存](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/server/src/interviews/service.ts:66) · [事件应用](C:/Users/DELL/Desktop/02_论文科研/Agent/openfuse/apps/server/src/interviews/events.ts:176)

当前这条面试路径执行确定性业务代码。自由文本抽取、确认后应用变更以及有效偏好读取仍待接入。提醒目前由开始时间减去 24 小时计算，后续应在这一位置应用有效偏好，再保存对应依据。

## 12. 三种循环和各自的停止条件

| 循环 | 控制位置 | 频率或上限 | 等待与停止 |
| --- | --- | --- | --- |
| 模型工具循环 | TanStack AI + `agentLoopStrategy` | 聊天通常 6 次迭代，后台模型 16 次 | 模型结束、达到上限、设置 outcome、中止或超时 |
| 后台任务调度 | TaskWorker | 默认每秒检查一次 | 根据任务状态、租约和运行中任务决定是否领取 |
| 面试业务周期 | interview 处理器返回值 | 每次完成后安排一分钟后再检查 | 暂停、取消、失败或服务停止影响后续运行 |

定时器检查队列时，只有符合条件的任务才会被领取。领取任务之后，由具体处理器决定是否需要模型。

## 13. 对照测试理解可靠性

以下测试可直接帮助理解上述代码。表中列出仓库现有用例，本次文档编写核对了用例与实现，实际重跑范围见文末。

| 测试文件 | 可观察的行为 |
| --- | --- |
| `tests/engine.test.ts` | 多 Worker 领取、取消使旧 Worker 失效、重启后读取检查点、定时与审批等待 |
| `tests/actions.test.ts` | 并发批准、哈希不匹配、过期、账号切换、回执不明 |
| `tests/model-worker.test.ts` | 模型工具调用、产物持久化、已完成审批重放 |
| `tests/prepare-lease-loss.test.ts` | 准备提案期间丢失租约、后续接管复用提案 |
| `tests/step-limit.test.ts` | 模型达到迭代上限后的事件提示 |
| `tests/interviews.test.ts` | 邀请、改期、乱序、去重、取消、聚合并发与重启 |

这些用例使用模拟模型或适配器验证程序行为。真实模型的抽取质量、真实账号的连接器效果需要各自的数据与实测记录。

## 14. 阅读顺序与面试复述

先读 `agent.ts` 的 Runtime 组装，再读 `conversation.ts` 的邮件工具和委派工具，然后进入 `tanstack-agent.ts` 看输入转换、工具绑定和停止条件。接着沿 `createTask → TaskWorker.run → AgentService.execute → executeModelTask` 走一遍后台执行，再看 `ActionService.decide` 和 `Store.compareAndSwap`。

可以用下面这段话复述。

> OpenFuse 通过 CopilotKit Runtime 接收聊天运行，ConversationAgent 注册工具，TanStack AI 负责模型与工具之间的迭代。需要持续处理的工作会保存为任务，由 TaskWorker 通过数据库租约领取。后台处理器使用 guard、检查点和事件记录来管理执行资格、恢复状态与可见进度。通用任务会运行模型，专用业务任务可以直接执行代码。外部写操作先形成审批，批准后原子领取并保存回执。长期个人记忆以文本存储，后台模型任务会读入上下文。我的二开新增了面试事项关联、版本、变更证据与提醒，并复用上游执行机制。

本次交付已核对 29 个本地源码与文档链接，并运行 `tests/engine.test.ts`、`tests/actions.test.ts`，22 项通过。文档中的模型循环说明来自仓库实现与现有测试阅读，框架内部实现及真实外部账号行为仍有各自的验证范围。
