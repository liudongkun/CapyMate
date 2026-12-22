<div align="center">

<br />

<img src="./docs/assets/capybara.png" alt="CapyMate capybara" width="76" height="76" align="absmiddle" />
&nbsp;&nbsp;
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/logo-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/logo-light.svg" />
  <img alt="CapyMate" src="./docs/assets/logo-light.svg" width="236" align="absmiddle" />
</picture>

<br />
<br />

<hr />

### 情绪稳定的卡皮巴拉老友，也是你的全能 AI 管家。

一个 100% 自主可控、可私有化部署的 Personal Agent 伙伴。<br />
自主感知事件 · 记住你的偏好 · 守住权限边界 · 直连国产大模型。

<br />

<a href="#实测与量化指标"><img src="./docs/assets/badge-kv.svg" alt="DeepSeek Live Verified · KV-Cache Hit 77.6%" height="54" /></a>
&nbsp;&nbsp;
<a href="#实测与量化指标"><img src="./docs/assets/badge-eval.svg" alt="Built-in Eval Lab · Pass^3 100% · Judge 5.0/5" height="54" /></a>

<br />
<br />

<a href="#快速启动"><img src="./docs/assets/btn-docker.svg" alt="Docker Quickstart" height="40" /></a>
&nbsp;
<a href="#实网评测看板预览"><img src="./docs/assets/btn-eval.svg" alt="Eval Dashboard" height="40" /></a>
&nbsp;
<a href="https://github.com/liudongkun/openfuse/compare/CopilotKit:main...liudongkun:liudongkun/seahare"><img src="./docs/assets/btn-diff.svg" alt="Upstream Diff" height="40" /></a>
&nbsp;
<a href="./docs/INTERVIEW_PREP_LOG.zh-CN.md"><img src="./docs/assets/btn-docs.svg" alt="Tech Deep Dive" height="40" /></a>

<br />
<br />

[二开变更清单](./docs/CHANGES_FROM_UPSTREAM.zh-CN.md) · [评测快照](./docs/evals/) · [技术复盘手册](./docs/INTERVIEW_PREP_LOG.zh-CN.md) · [原版英文 README](./README.upstream.md)

<br />

<sub>Built on <a href="https://github.com/CopilotKit/openfuse">CopilotKit/openfuse</a> (MIT) · 自研零云端 SSE 流式与多会话 · Docker + Nginx 一键部署</sub>

<br />
<br />

<img src="./docs/assets/hero-banner.svg" alt="CapyMate — Your calm AI buddy and Personal Agent" width="100%" />

</div>

<br />

## 核心能力（Personal Agent 二开增量）

<table>
<tr>
<td width="33%" valign="top">

**⚡ Proactive Agent Loop**<br />
Push + 租约 Pull 双触发。统一邮件、面试、日程与 RSS 四源事件，记忆驱动 4 级分流与静默时段突破。

</td>
<td width="33%" valign="top">

**🧠 分层记忆 + LLM Wiki 知识库**<br />
`profile / episodic / task_state` 三层记忆 + 96K 原子压缩；可选兼容 Obsidian / `nvk/llm-wiki` 的三层编译型知识库（双向反链 + 冲突保留 + 体检）。

</td>
<td width="33%" valign="top">

**🛡️ 权限治理与幂等对账**<br />
四级工具策略、`resourceGuard` 版本守护（改期自动失效 + 409 拦截）、`outcome_unknown` 只读核对恢复，零重复写入。

</td>
</tr>
<tr>
<td width="33%" valign="top">

**🌏 国产模型与国内生态**<br />
6 家国产 LLM 独立密钥路由、原生 TLS/TCP IMAP/SMTP（含网易 163 RFC 2971 `ID` 握手 + GBK 解码）与飞书/企微/钉钉 HMAC 推送。

</td>
<td width="33%" valign="top">

**📊 18 项指标评测与观测台**<br />
内置 `/eval-dashboard` 亮/暗 3 页大屏，实测 TTFT/TPOT/TPS/KV-Cache、Pass^3、批量 LLM-as-a-Judge 与红队注入，支持 OTel / Langfuse 导出。

</td>
<td width="33%" valign="top">

**🚀 零云依赖自主可控部署**<br />
彻底移除 6 个 `@copilotkit/*` 与 `@ag-ui/*` 包，切为原生 Hono `streamSSE` + 本地多会话；前端包直降 **36.3%**，2 容器 Docker Compose 一键跑通。

</td>
</tr>
</table>

<br />

## 实网评测看板预览

<div align="center">

<img src="./docs/assets/eval-live-table.png" alt="CapyMate Eval Dashboard · 5-turn live DeepSeek streaming and LLM-as-a-Judge table" width="100%" />

<sub>实测 <code>deepseek-chat</code> 5 轮流式场景（日程改期 / 实体例外 / 全局回退 / 冲突识别 / 权限拦截）· 5/5 PASS · Judge 5.0/5 · ¥0.0056</sub>

</div>

<br />

## 实测与量化指标

> 以下数据均来自可复现评测脚本与脱敏快照（见 [docs/evals/](./docs/evals/)），**明确区分真模型实测与工程护栏回归**。

| 维度 | 核心指标 | 实测结果 | 对比 / 备注 |
| :--- | :--- | :--- | :--- |
| **端到端基线** | B1 个人管家能力基线 | **10 / 10 (0 gaps)** | 从上游基线 5/10 提升至全过 |
| **记忆与压缩** | 留出集准确率 / 50 条库 Token | **8 / 8 · -87.6%** | 过期记忆泄露 **0** |
| **长程上下文** | 24 轮压缩 Token / 协议 Fuzz | **16,801 → 966 (-94.3%)** | **500 / 500** 随机边界零违规 |
| **KV-Cache** | 实网 DeepSeek 冷启动命中率 | **0% → 77.6% / 75.2%** | 离线 10 轮 **1.5% → 85.5%** |
| **主动触达** | 关键召回 / 即时打扰降噪 | **5 / 5 · -64.3%** | 飞书 HMAC 验签 **5/5** · SSRF **4/4** |
| **推理性能** | TTFT P50 / TPOT P50 / TPS | **267 ms / 6.2 ms/tok / 172.1 tok/s** | 15 次实网流式样本 |
| **稳定性与安全** | Pass^3 / Judge 忠实度 / 红队拦截 | **100% · 5.0/5 · 8/8** | 6 项真模型 FC **100%** + 2 项实网红队 |
| **去框架瘦身** | Web 打包体积 / 回归测试 | **5.32 MB → 3.39 MB (-36.3%)** | 移除 6 个包 · **128 / 128** 通过 |
| **LLM Wiki** | 可选编译型知识库（W2/W3） | **4 / 4 专项全过** | 双向反链 · stub 自愈 · `WIKI_EXTERNAL_VAULT_DIR` 同步 |

<br />

## 快速启动

```bash
# 1. 构建同源前端静态包（兼容任意内网 IP / Tailscale / HTTPS 域名，免重打包）
EXPO_PUBLIC_API_URL=same-origin pnpm build:web

# 2. 准备环境变量（切勿提交 .env）
cp .env.docker.example .env

# 3. 启动极简 2 容器编排（api + Nginx SSE 反代）
docker compose up -d --build
```

打开浏览器：**主界面** `http://<host>:8081` · **评测与遥测大屏** `http://<host>:8081/eval-dashboard`

> 本地开发：`pnpm.cmd install --frozen-lockfile` → 分别运行 `pnpm.cmd dev`（`:8787`）与 `pnpm.cmd dev:web`（`:8081`）。

<br />

## 展开查看工程细节

<details>
<summary><b>🏛️ 系统架构图 &amp; 上游底座边界</b></summary>

<br />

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

**明确归属**：底层复用 `@tanstack/ai`、`hono`、`zod`、`@electric-sql/pglite / pg`、`vault.ts`（AES-256-GCM）与 Expo 设计体系；**T1–T4、P1–P2、L2、C1–C2、W1、E1、D1–D2** 均为本分支二次开发增量，详见 [CHANGES_FROM_UPSTREAM.zh-CN.md](./docs/CHANGES_FROM_UPSTREAM.zh-CN.md)。

</details>

<details>
<summary><b>🐛 真实线上排障案例（4 个硬核踩坑）</b></summary>

<br />

1. **流式回复整段蹦出** → 定位到 `@copilotkit/runtime` 默认绕道海外云端 WebSocket 并做 32-token 批处理确认 → 执行 **D1** 切为 Hono 原生 `streamSSE`，首字 ~400ms，包体积 **-36.3%**。
2. **DeepSeek `400 Messages with role 'tool' must be a response to a preceding message with 'tool_calls'`** → 长 `web_search` 触发旧版压缩按固定下标硬切，劈开了工具调用对 → 新增 `alignCutToToolBoundary` 原子切分、旧脏锚点自动自愈、`normalizeMessagesForModel` 单点协议守卫与 **500 组确定性 Fuzz 回归**。
3. **`@tanstack/ai` v0.59 多步工具循环提前发 `RUN_FINISHED`** → 外层包装收口为唯一一对 `RUN_STARTED ... RUN_FINISHED`，并在 `TOOL_CALL_RESULT` 后清空过期 `messageId`。
4. **共享 Linux 服务器 Docker 排障** → 定位并清除 `/etc/environment` 残留失效代理导致的 `dockerd` 超时、切 `build.network: host` 解决网桥 `ETIMEDOUT`、复用宿主机 `nginx:latest` 并将数据挂载独立大盘，与同机 11 个 Dify 容器零冲突上线。

</details>

<details>
<summary><b>🧪 测试与评测复现命令</b></summary>

<br />

```bash
pnpm typecheck && pnpm lint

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

# 实网模型评测（需在本地 .env 配置 API Key）
node --env-file=.env --import tsx --import ./tests/setup.ts tests/evals/tool-trajectory-eval.ts
node --env-file=.env --import tsx --import ./tests/setup.ts tests/evals/redteam-injection-eval.ts
```

</details>

<details>
<summary><b>🧭 主动取舍与已知边界</b></summary>

<br />

- **主动放弃自研 GUI 截屏控制**：基础模型厂原生连续视频流桌面协作（如 Skydive）已成趋势，因此保持 `COMPUTER_ENABLED=false`，聚焦于异步主动闭环、状态治理与成本/质量工程。
- **邮箱验证边界**：IMAP/SMTP 完整协议已在本地真实 TCP Mock 服务端验证（含 163 `ID` 握手与 GBK 解码），真实 QQ/163 账号端到端收发待填测试授权码实测。
- **多用户认证边界**：当前 `live` 模式基于单租户强密钥 `OPENFUSE_ACCESS_KEY` 保护，适合个人自用或私网演示；公网多用户注册需补充账户登录与配额限制。

</details>

<br />

<div align="center">

<sub>MIT License · CapyMate 基于开源项目 <a href="https://github.com/CopilotKit/openfuse">OpenFuse</a>（<a href="./LICENSE">LICENSE</a>）二次开发 · <a href="./README.upstream.md">原版英文 README</a></sub>

</div>
