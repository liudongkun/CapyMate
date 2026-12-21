import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Message, RunAgentInput } from "@ag-ui/core";
import { lastValueFrom, toArray } from "rxjs";
import { createApp } from "../apps/server/src/app.ts";
import type { Config } from "../apps/server/src/config.ts";
import { createStore } from "../apps/server/src/db.ts";
import { ConversationAgent } from "../apps/server/src/engine/conversation.ts";
import {
  extractUserTimeZone,
  formatTurnTimestamp,
  measurePrefixCacheRatio,
  prepareKvCacheFriendlyMessages,
} from "../apps/server/src/engine/temporal.ts";
import { buildMemoryContext } from "../apps/server/src/memory/context-builder.ts";
import { modelFixture } from "./helpers/model.ts";

function testConfig(dir: string, overrides: Partial<Config> = {}): Config {
  return {
    mode: "sample",
    port: 8787,
    host: "127.0.0.1",
    publicUrl: "http://localhost:8787",
    dataDir: dir,
    agentBackend: "model",
    model: "openai/fixture",
    intelligenceApiKey: "test-project-key-never-sent",
    googleRedirectUri: "http://localhost:8787/api/google/callback",
    allowedOrigins: [],
    ...overrides,
  };
}

test("formatTurnTimestamp accurately renders timezone offset, DST, and weekday", () => {
  const winterInstant = Date.parse("2026-12-21T10:37:42.000Z");
  assert.equal(
    formatTurnTimestamp(winterInstant, "Asia/Shanghai"),
    "2026-12-21T18:37+08:00 (Mon, Asia/Shanghai)",
  );
  assert.equal(
    formatTurnTimestamp(winterInstant, "America/Los_Angeles"),
    "2026-12-21T02:37-08:00 (Mon, America/Los_Angeles)",
  );
  // Summer daylight saving instant (PDT = -07:00)
  const summerInstant = Date.parse("2026-07-15T18:00:00.000Z");
  assert.equal(
    formatTurnTimestamp(summerInstant, "America/Los_Angeles"),
    "2026-07-15T11:00-07:00 (Wed, America/Los_Angeles)",
  );

  assert.equal(
    extractUserTimeZone([
      {
        description: "env",
        value: JSON.stringify({ section: "chat", userTimeZone: "Asia/Shanghai" }),
      },
    ]),
    "Asia/Shanghai",
  );
  assert.equal(
    extractUserTimeZone(
      [{ description: "env", value: JSON.stringify({ userTimeZone: "Invalid/Zone" }) }],
      "UTC",
    ),
    "UTC",
  );
});

test("prepareKvCacheFriendlyMessages freezes historical turn timestamps and isolates volatile context to the tail", () => {
  const day1 = Date.parse("2026-12-21T09:15:00+08:00");
  const day3 = Date.parse("2026-12-23T16:40:00+08:00");

  const turn1Messages: Message[] = [{ id: "m1", role: "user", content: "明天下午约星河一面" }];
  const turn1 = prepareKvCacheFriendlyMessages(turn1Messages, {
    timeZone: "Asia/Shanghai",
    savedTimestamps: {},
    memoryPromptBlock: "- [2026-12-20] 以后所有面试提前两小时提醒",
    now: day1,
  });
  assert.equal(turn1.changedTimestamps, true);
  assert.equal(turn1.updatedTimestamps.m1, day1);
  assert.ok(
    String(turn1.messages[0].content).startsWith(
      "[Sent: 2026-12-21T09:15+08:00 (Mon, Asia/Shanghai)]",
    ),
  );
  assert.ok(String(turn1.messages[0].content).includes('<turn_context data_only="true">'));

  // Turn 2 arrives two days later with updated recalled memories.
  const turn2Messages: Message[] = [
    ...turn1Messages,
    { id: "a1", role: "assistant", content: "好的，已记录周二下午的安排。" },
    { id: `user-${day3}-abc123`, role: "user", content: "那场面试刚才改期了" },
  ];
  const turn2 = prepareKvCacheFriendlyMessages(turn2Messages, {
    timeZone: "Asia/Shanghai",
    savedTimestamps: turn1.updatedTimestamps,
    memoryPromptBlock: "- [2026-12-22] 只有星河一面XH-2026-001提前30分钟提醒",
    now: day3,
  });

  // Historical Turn 1 keeps its frozen Day-1 timestamp and has NO volatile <turn_context>!
  assert.equal(
    turn2.messages[0].content,
    "[Sent: 2026-12-21T09:15+08:00 (Mon, Asia/Shanghai)]\n明天下午约星河一面",
  );
  // Latest Turn 2 carries Day-3 timestamp + current clock + fresh memories at the tail.
  assert.ok(
    String(turn2.messages[2].content).startsWith(
      "[Sent: 2026-12-23T16:40+08:00 (Wed, Asia/Shanghai)]\n那场面试刚才改期了",
    ),
  );
  assert.ok(
    String(turn2.messages[2].content).includes("Current local time: 2026-12-23T16:40+08:00"),
  );
  assert.ok(String(turn2.messages[2].content).includes("XH-2026-001"));
});

test("memory promptBlock includes compact YYYY-MM-DD date tags while staying inside maxTokens", () => {
  const bundle = buildMemoryContext(
    [
      {
        id: "m-date-1",
        text: "以后所有面试都提前两小时提醒我。",
        source: "You",
        createdAt: "2026-11-23T04:00:00.000Z",
      },
    ],
    {
      query: "面试提醒",
      maxTokens: 200,
      now: Date.parse("2026-12-21T08:00:00.000Z"),
    },
  );
  assert.ok(bundle.promptBlock.includes("[2026-11-23]"));
  assert.ok(bundle.trace.usedTokens <= 200);
});

test("ConversationAgent keeps System Prompt 100% byte-identical across turns (KV Cache prefix stability)", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "openfuse-kvcache-chat-"));
  const db = await createStore();
  const { requests } = await modelFixture(t, () => undefined);
  const server = await createApp(db, testConfig(dir));

  try {
    const owner = "kvcache-user";
    const threadId = "thread-kv-1";
    const agent = new ConversationAgent(testConfig(dir), server.agent, owner, undefined);

    const runTurn = async (messages: Message[], runId: string) => {
      const input: RunAgentInput = {
        threadId,
        runId,
        messages,
        state: {},
        tools: [],
        context: [
          {
            description: "Current OpenFuse screen and environment.",
            value: JSON.stringify({
              section: "chat",
              mode: "sample",
              userTimeZone: "Asia/Shanghai",
            }),
          },
        ],
        forwardedProps: {},
      };
      await lastValueFrom(agent.run(input).pipe(toArray()));
    };

    const t1 = Date.parse("2026-12-21T09:00:00+08:00");
    const t2 = Date.parse("2026-12-22T15:30:00+08:00");

    // Turn 1
    const msg1: Message = {
      id: `user-${t1}-aaa111`,
      role: "user",
      content: "你好，帮我关注星河面试",
    };
    await runTurn([msg1], "run-1");

    // Add a new memory between Turn 1 and Turn 2!
    await server.agent.memory.remember(
      owner,
      { text: "以后所有面试都提前两小时提醒我。", source: "You" },
      { now: t2 - 60_000, useModel: false },
    );

    // Turn 2 (one day later, with new memory in store)
    const msg2: Message = { id: `user-${t2}-bbb222`, role: "user", content: "明天几点提醒我？" };
    await runTurn(
      [msg1, { id: "ast-1", role: "assistant", content: "好的，已开始关注。" }, msg2],
      "run-2",
    );

    assert.equal(requests.length, 2);
    const req1 = JSON.parse(requests[0].body) as {
      instructions?: string;
      tools?: unknown[];
      input?: unknown[];
    };
    const req2 = JSON.parse(requests[1].body) as {
      instructions?: string;
      tools?: unknown[];
      input?: unknown[];
    };

    // 1. System Prompt (instructions) and tool definitions are 100% BYTE-IDENTICAL across turns
    // despite clock advancing 1+ day and new memories being added!
    assert.ok(req1.instructions && req1.instructions.length > 100);
    assert.equal(
      req1.instructions,
      req2.instructions,
      "System Prompt prefix must remain 100% static",
    );
    assert.deepEqual(req1.tools, req2.tools, "Tool schemas prefix must remain 100% static");

    // 2. Historical Turn 1 message keeps its exact frozen Day-1 timestamp in Turn 2!
    const serializedInput2 = JSON.stringify(req2.input);
    assert.ok(serializedInput2.includes("[Sent: 2026-12-21T09:00+08:00 (Mon, Asia/Shanghai)]"));
    assert.ok(serializedInput2.includes("[Sent: 2026-12-22T15:30+08:00 (Tue, Asia/Shanghai)]"));
    assert.ok(serializedInput2.includes('<turn_context data_only=\\"true\\">'));
    assert.ok(serializedInput2.includes("以后所有面试都提前两小时提醒我"));

    // 3. In canonical LLM prompt prefix order (instructions + tools + input), prefix cache hit is >90%!
    const canonical1 = JSON.stringify({
      instructions: req1.instructions,
      tools: req1.tools,
      input: req1.input,
    });
    const canonical2 = JSON.stringify({
      instructions: req2.instructions,
      tools: req2.tools,
      input: req2.input,
    });
    const overlap = measurePrefixCacheRatio(canonical1, canonical2);
    assert.ok(
      overlap.prefixHitRatioOfPrevious > 0.9,
      `Expected >90% canonical LLM prefix cache overlap, got ${overlap.prefixHitRatioOfPrevious}`,
    );
  } finally {
    await server.agent.stop();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
