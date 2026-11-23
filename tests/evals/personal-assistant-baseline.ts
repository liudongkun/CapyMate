import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ActionService } from "../../apps/server/src/actions.ts";
import { createApp } from "../../apps/server/src/app.ts";
import type { Config } from "../../apps/server/src/config.ts";
import { createStore } from "../../apps/server/src/db.ts";
import { interviewDemoMail } from "../../apps/server/src/interviews/demo.ts";
import type { AgentMemory } from "../../packages/domain/src/agent.ts";
import type { CalendarEvent } from "../../packages/domain/src/index.ts";

// Characterization probes: gaps are reported as gaps, not converted into passing product tests.
// In-memory sample database only. No model, live mailbox or external calendar calls.
const db = await createStore();
const config: Config = {
  mode: "sample",
  port: 8787,
  host: "127.0.0.1",
  publicUrl: "http://localhost:8787",
  dataDir: join(tmpdir(), "openfuse-baseline-unused-files"),
  agentBackend: "sample",
  intelligenceApiKey: "baseline-placeholder-never-sent",
  googleRedirectUri: "http://localhost:8787/api/google/callback",
  allowedOrigins: [],
};
const server = await createApp(db, config);
const now = Date.parse("2026-11-23T12:00:00+08:00");
const results: {
  id: string;
  check: string;
  expected: unknown;
  observed: unknown;
  status: "supported" | "gap";
}[] = [];
function record(id: string, check: string, expected: unknown, observed: unknown) {
  results.push({
    id,
    check,
    expected,
    observed,
    status: JSON.stringify(expected) === JSON.stringify(observed) ? "supported" : "gap",
  });
}
async function memory(owner: string, id: string, text: string) {
  await db.put<AgentMemory>(owner, "memories", {
    id,
    text,
    source: "You",
    createdAt: new Date(now).toISOString(),
  });
}
const leadHours = (start: string | undefined, at: string | undefined) =>
  start && at ? (Date.parse(start) - Date.parse(at)) / 3600000 : null;
try {
  const service = server.agent.interviews;
  const first = await service.ingest(
    "structured",
    "sample-google",
    [interviewDemoMail("invite")],
    now,
  );
  const moved = await service.ingest(
    "structured",
    "sample-google",
    [interviewDemoMail("reschedule")],
    now,
  );
  record(
    "S1",
    "明确字段邀请和改期关联同一事项",
    { sameItem: true, start: "2026-11-26T16:00:00+08:00" },
    { sameItem: first.items[0].id === moved.items[0].id, start: moved.items[0].start },
  );
  const repeated = await service.ingest(
    "structured",
    "sample-google",
    [interviewDemoMail("duplicate"), interviewDemoMail("late")],
    now,
  );
  record(
    "S2",
    "重复和晚到旧通知不覆盖最新安排",
    { items: 1, start: moved.items[0].start, oldReminderGone: true },
    {
      items: repeated.items.length,
      start: repeated.items[0].start,
      oldReminderGone: repeated.items[0].reminder?.key !== first.items[0].reminder?.key,
    },
  );
  const second = await service.ingest(
    "structured",
    "sample-google",
    [interviewDemoMail("second_round"), interviewDemoMail("cancel")],
    now,
  );
  record(
    "S3",
    "取消一面且保留二面",
    ["cancelled", "scheduled"],
    second.items.map((item) => item.status),
  );

  // These notices contain explicit absolute dates, times and a shared thread/sender, but no field labels or interview ID.
  const natural = await service.ingest(
    "natural",
    "sample-google",
    [
      {
        ...interviewDemoMail("invite"),
        body: "您好，邀请您参加星河科技一面，时间是2026年11月25日（周三）15:00至16:00，时区Asia/Shanghai，线上会议。",
      },
      {
        ...interviewDemoMail("reschedule"),
        body: "您好，星河科技原定2026年11月25日的一面改为2026年11月26日（周四）16:00至17:00，时区Asia/Shanghai，面试官和会议地点不变。",
      },
    ],
    now,
  );
  record(
    "N1",
    "自由文本邮件生成候选面试安排（此用例时间明确）",
    { items: 1, start: "2026-11-26T16:00:00+08:00", unresolved: 0 },
    {
      items: natural.items.length,
      start: natural.items[0]?.start ?? null,
      unresolved: natural.issues.length,
    },
  );
  assert.equal(natural.receipts.length, 2, "每封模拟自然语言邮件均留下处理记录");

  await memory("global", "default", "以后所有面试都提前两小时提醒我。");
  const global = await service.ingest(
    "global",
    "sample-google",
    [interviewDemoMail("invite")],
    now,
  );
  record(
    "M1",
    "已保存的长期偏好改变实际提醒提前量",
    2,
    leadHours(global.items[0].start, global.items[0].reminder?.at),
  );

  await memory("scoped", "default", "以后所有面试都提前一天提醒我。");
  await memory(
    "scoped",
    "exception",
    "只有星河科技一面XH-2026-001这场提前两小时提醒，其他面试仍提前一天。",
  );
  const scoped = await service.ingest(
    "scoped",
    "sample-google",
    [interviewDemoMail("invite")],
    now,
  );
  record(
    "M2",
    "单次例外覆盖长期默认值",
    2,
    leadHours(scoped.items[0].start, scoped.items[0].reminder?.at),
  );
  const scopedMoved = await service.ingest(
    "scoped",
    "sample-google",
    [interviewDemoMail("reschedule"), interviewDemoMail("second_round")],
    now,
  );
  record(
    "M3",
    "改期后当前事项保留两小时例外",
    2,
    leadHours(scopedMoved.items[0].start, scopedMoved.items[0].reminder?.at),
  );
  record(
    "M4",
    "新增二面使用一天默认提前量（对照）",
    24,
    leadHours(scopedMoved.items[1].start, scopedMoved.items[1].reminder?.at),
  );

  // Explicitly prepare an old calendar proposal, then change the interview before approving it.
  // The interview tracker itself does not yet create these proposals automatically.
  const session = await server.app.request("/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(session.status, 200);
  const token = (await session.json()).token;
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const oldBook = await service.ingest(
    "local-user",
    "sample-google",
    [interviewDemoMail("invite")],
    now,
  );
  const old = oldBook.items[0];
  const proposalResponse = await server.app.request("/api/actions", {
    method: "POST",
    headers,
    body: JSON.stringify({
      kind: "calendar.create",
      data: {
        title: `基线测试 ${old.reference}`,
        start: old.start,
        end: old.end,
        timeZone: old.timeZone,
      },
    }),
  });
  assert.equal(proposalResponse.status, 201, await proposalResponse.clone().text());
  const proposal = await proposalResponse.json();
  const latest = await service.ingest(
    "local-user",
    "sample-google",
    [interviewDemoMail("reschedule")],
    now,
  );
  const decided = await server.app.request(`/api/actions/${proposal.id}/decide`, {
    method: "POST",
    headers,
    body: JSON.stringify({ hash: proposal.hash, decision: "approve" }),
  });
  const oldEvents = (await db.list<CalendarEvent>("local-user", "events")).filter(
    (event) => event.title === `基线测试 ${old.reference}`,
  );
  record(
    "A1",
    "改期后旧时间审批不能写入日历（手动构造旧提案）",
    { staleWrites: 0 },
    { staleWrites: oldEvents.filter((event) => event.start !== latest.items[0].start).length },
  );
  assert.ok([200, 409, 410].includes(decided.status), await decided.clone().text());

  let calls = 0;
  const unknownActions = new ActionService(db, {
    connected: async () => true,
    execute: async () => {
      calls++;
      throw Object.assign(new Error("模拟回执不明标志"), { outcomeUnknown: true });
    },
  });
  const unknown = await unknownActions.propose("unknown", {
    kind: "calendar.create",
    data: {
      title: "恢复对照",
      start: "2026-11-26T16:00:00+08:00",
      end: "2026-11-26T17:00:00+08:00",
      timeZone: "Asia/Shanghai",
    },
  });
  await unknownActions.decide("unknown", unknown.id, unknown.hash, "approve");
  const retry = await unknownActions.decide("unknown", unknown.id, unknown.hash, "approve");
  record(
    "A2",
    "回执不明时保留待核对状态，不盲目重复写入",
    { calls: 1, status: "outcome_unknown" },
    { calls, status: retry.status },
  );
  console.log(
    JSON.stringify(
      {
        evaluation: "程序级 sample 能力基线，非模型评分或真实账号验收",
        clock: new Date(now).toISOString(),
        supported: results.filter((result) => result.status === "supported").length,
        gaps: results.filter((result) => result.status === "gap").length,
        results,
      },
      null,
      2,
    ),
  );
} finally {
  await server.agent.stop();
  await db.close();
}
