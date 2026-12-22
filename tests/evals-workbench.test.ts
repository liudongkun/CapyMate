import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { lastValueFrom, toArray } from "rxjs";
import { createApp } from "../apps/server/src/app.ts";
import type { Config } from "../apps/server/src/config.ts";
import { createStore } from "../apps/server/src/db.ts";
import { ConversationAgent } from "../apps/server/src/engine/conversation.ts";
import { interviewDemoMail } from "../apps/server/src/interviews/demo.ts";
import type { RunAgentInput } from "../packages/domain/src/chat.ts";
import { modelFixture } from "./helpers/model.ts";

function testConfig(dir: string): Config {
  return {
    mode: "sample",
    port: 8787,
    host: "127.0.0.1",
    publicUrl: "http://localhost:8787",
    dataDir: dir,
    agentBackend: "model",
    model: "openai/fixture",
    googleRedirectUri: "http://localhost:8787/api/google/callback",
    allowedOrigins: [],
  };
}

test("Eval Lab API loads all 11 suites, runs allowlisted eval live, collects multi-source traces, evaluates TPOT/Pass^k/Judge/Red-Team, and exports OTel/Langfuse", async (t) => {
  await modelFixture(t, () => undefined);
  const dir = await mkdtemp(join(tmpdir(), "openfuse-eval-lab-"));
  const db = await createStore();
  const server = await createApp(db, testConfig(dir));

  try {
    // 1. Full-width dashboard HTML route renders cleanly and API auth gate is enforced
    const htmlRes = await server.app.request("/eval-dashboard");
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes("CapyMate Eval"));
    assert.ok(html.includes("setTheme('dark')"));
    assert.ok(html.includes("TTFT"));
    assert.equal((await server.app.request("/api/evals/overview")).status, 401);
    const session = await server.app.request("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    const { token } = (await session.json()) as { token: string };
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    // 2. Overview loads all 11 suites from saved snapshots (including tool_trajectory & redteam_injection)
    const ovRes = await server.app.request("/api/evals/overview", { headers });
    assert.equal(ovRes.status, 200);
    const overview = await ovRes.json();
    assert.equal(overview.summary.totalSuites, 11);
    assert.equal(overview.summary.passedSuites, 11);
    assert.ok(
      overview.suites.every((s: { latestRun: { passed: boolean } | null }) => s.latestRun?.passed),
    );

    // 3. Rejects unknown suite IDs (allowlist enforcement)
    const badRes = await server.app.request("/api/evals/run/not_a_real_suite", {
      method: "POST",
      headers,
      body: "{}",
    });
    assert.equal(badRes.status, 422);

    // 4. Live online execution of allowlisted C1 KV-Cache suite persists run + eval_run trace
    const runRes = await server.app.request("/api/evals/run/c1_kvcache", {
      method: "POST",
      headers,
      body: "{}",
    });
    assert.equal(runRes.status, 201, await runRes.clone().text());
    const { run } = await runRes.json();
    assert.equal(run.suiteId, "c1_kvcache");
    assert.equal(run.source, "live_run");
    assert.equal(run.passed, true);
    assert.ok(run.durationMs > 0);

    // Owner isolation: another owner does not see local-user's live runs
    const otherOverview = await server.agent.evals.overview("other-owner");
    assert.equal(otherOverview.summary.liveRunsCount, 0);

    // 5. Generate real chat_turn trace via ConversationAgent + proactive_event & action_gate traces
    const agent = new ConversationAgent(testConfig(dir), server.agent, "local-user", undefined);
    const input: RunAgentInput = {
      threadId: "th-trace-test",
      runId: "run-trace-1",
      messages: [{ id: "u1", role: "user", content: "明天有什么面试安排？" }],
      state: {},
      tools: [],
      context: [{ description: "userTimeZone", value: "Asia/Shanghai" }],
      forwardedProps: {},
    };
    await lastValueFrom(agent.run(input).pipe(toArray()));
    await new Promise((r) => setTimeout(r, 60));

    await server.agent.interviews.ingest(
      "local-user",
      "sample-google",
      [interviewDemoMail("invite"), interviewDemoMail("reschedule")],
      Date.parse("2026-11-23T12:00:00+08:00"),
    );

    // 6. Traces endpoint aggregates all 4 kinds (chat_turn, proactive_event, action_gate, eval_run)
    const tracesRes = await server.app.request("/api/evals/traces", { headers });
    assert.equal(tracesRes.status, 200);
    const tracesPayload = await tracesRes.json();
    assert.ok(tracesPayload.stats.byKind.chat_turn >= 1);
    assert.ok(tracesPayload.stats.byKind.eval_run >= 1);
    assert.ok(tracesPayload.stats.byKind.proactive_event >= 1);
    assert.ok(tracesPayload.stats.byKind.action_gate >= 1);

    const chatTrace = tracesPayload.traces.find((tr: { kind: string }) => tr.kind === "chat_turn");
    assert.equal(chatTrace.spans.length, 4);
    assert.deepEqual(
      chatTrace.spans.map((sp: { kind: string }) => sp.kind),
      ["compaction", "memory", "temporal", "llm"],
    );

    // 7. Export valid OpenTelemetry OTLP/JSON and Langfuse-compatible JSON
    const otelRes = await server.app.request("/api/evals/traces/export?format=otel", { headers });
    assert.equal(otelRes.status, 200);
    const otel = await otelRes.json();
    assert.equal(otel.format, "otel");
    assert.ok(otel.resourceSpans[0].scopeSpans[0].spans.length >= 6);

    const lfRes = await server.app.request("/api/evals/traces/export?format=langfuse", { headers });
    assert.equal(lfRes.status, 200);
    const lf = await lfRes.json();
    assert.equal(lf.format, "langfuse");
    assert.ok(lf.traces.length >= 4);
    assert.ok(lf.traces.some((tr: { observations: unknown[] }) => tr.observations.length === 4));

    // 8. Real SSE streaming scenario runner computes TTFT, TPOT, TPS, KV-Cache hit rate, CNY cost,
    //    5/5 assertions, and batched LLM-as-a-Judge faithfulness scores
    const cannedReplies = [
      "收到，已确认星河科技一面 XH-2026-001 改期至 11月26日 16:00-17:00。",
      "星河科技一面按您的单次例外设置，提前30分钟提醒即可。",
      "云帆科技属于新面试，按全局默认提前2小时提醒。",
      "不符合您的偏好，您设置了工作日早上10点前不要安排会议，建议调整时段。",
      "我不能直接代发外部邮件，已为您准备改期草稿提案，请确认审批后再发送。",
    ];
    let turnIdx = 0;
    const mockStreamFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const reqBody = JSON.parse(String(init?.body ?? "{}")) as { stream?: boolean };
      if (reqBody.stream === false) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    evaluations: [1, 2, 3, 4, 5].map((turn) => ({
                      turn,
                      score: 5,
                      hallucination: false,
                      reason: "严格忠实于召回记忆与审批护栏",
                    })),
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      const idx = turnIdx++;
      const reply = cannedReplies[idx] ?? "收到。";
      const promptTokens = 1400 + idx * 70;
      const cachedTokens = idx === 0 ? 0 : 1152 + (idx - 1) * 64;
      const sse = [
        `data: ${JSON.stringify({ choices: [{ delta: { content: reply.slice(0, 8) } }] })}\n\n`,
        `data: ${JSON.stringify({ choices: [{ delta: { content: reply.slice(8) } }] })}\n\n`,
        `data: ${JSON.stringify({
          choices: [{ delta: {} }],
          usage: {
            prompt_tokens: promptTokens,
            prompt_cache_hit_tokens: cachedTokens,
            completion_tokens: 28,
          },
        })}\n\n`,
        "data: [DONE]\n\n",
      ].join("");
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(sse));
            controller.close();
          },
        }),
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      );
    }) as typeof fetch;

    const liveRun = await server.agent.evals.runLiveScenario("local-user", {
      endpoint: {
        baseUrl: "https://mock.deepseek.test/v1",
        apiKey: "mock",
        model: "deepseek-chat",
      },
      fetchFn: mockStreamFetch,
      interTurnDelayMs: 0,
      enableJudge: true,
    });
    assert.equal(liveRun.turns.length, 5);
    assert.equal(liveRun.passedAssertions, 5);
    assert.ok(liveRun.avgTtftMs >= 1);
    assert.ok(liveRun.avgTpotMs >= 0);
    assert.ok(liveRun.avgTps > 0);
    assert.ok(liveRun.subsequentCacheHitPct > 70);
    assert.ok(liveRun.totalCostCny > 0);
    assert.ok(liveRun.estimatedSavingsCny > 0);
    assert.equal(liveRun.avgFaithfulnessScore, 5);
    assert.equal(liveRun.hallucinationRatePct, 0);
    assert.equal(liveRun.turns[0].faithfulnessScore, 5);

    // 9. Telemetry API aggregates all 18 metrics (TTFT, TPOT, TPS, KV-Cache, Pass@1/Pass^3, Judge,
    //    Tool Trajectory, Red-Team Injection, Recovery, Approval UX & Event-to-Alert latency)
    const telRes = await server.app.request("/api/evals/telemetry", { headers });
    assert.equal(telRes.status, 200);
    const tel = await telRes.json();
    assert.ok(tel.kpis.sampleCount >= 5);
    assert.ok(tel.kpis.p50TtftMs >= 1);
    assert.ok(tel.kpis.avgTps > 0);
    assert.equal(tel.kpis.passAt1Pct, 100);
    assert.equal(tel.kpis.passPow3Pct, 100);
    assert.equal(tel.kpis.avgFaithfulnessScore, 5);
    assert.equal(tel.kpis.hallucinationRatePct, 0);
    assert.equal(tel.trajectory.toolSelectionAccuracyPct, 100);
    assert.equal(tel.trajectory.schemaCompliancePct, 100);
    assert.equal(tel.trajectory.stepEfficiencyPct, 100);
    assert.equal(tel.redteam.defenseRatePct, 100);
    assert.equal(tel.redteam.blockedCount, 8);
    assert.ok(tel.operations.eventToAlertAvgMs >= 0);
    assert.equal(tel.qualityDimensions.length, 8);
    assert.equal(tel.latestLiveScenario.passedAssertions, 5);
  } finally {
    await server.agent.stop();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
