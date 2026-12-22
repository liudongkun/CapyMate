import assert from "node:assert/strict";
import { test } from "node:test";
import { ConversationQueue } from "../apps/mobile/src/conversation-queue.ts";
import {
  ConversationTurnError,
  replayedRunError,
  runConversationTurn,
  showsRunError,
  threadLocked,
} from "../apps/mobile/src/conversation-run.ts";

test("an emitted run error stops the queue cleanly", async () => {
  let attempts = 0;
  const queue = new ConversationQueue();
  queue.enqueue({ id: "first", text: "First task" });
  queue.enqueue({ id: "second", text: "Second task" });
  await assert.rejects(
    queue.flush(() =>
      runConversationTurn(
        "default",
        async () => {
          attempts++;
        },
        (onError) => {
          onError({ error: new Error("Connection interrupted"), context: { agentId: "default" } });
          return { unsubscribe() {} };
        },
      ),
    ),
    /Connection interrupted/,
  );
  assert.equal(attempts, 1);
  assert.equal(queue.getSnapshot().paused, true);
  assert.deepEqual(
    queue.getSnapshot().pending.map((message) => message.id),
    ["second"],
  );
});

test("a failed turn saved in thread history can be ignored on replay", async () => {
  const connect = (ignore?: string[]) =>
    runConversationTurn(
      "default",
      async () => {},
      (onError) => {
        onError({ error: new Error("Missing Authentication header"), code: replayedRunError });
        return { unsubscribe() {} };
      },
      ignore,
    );
  await assert.rejects(connect(), /Missing Authentication header/);
  await connect([replayedRunError]);
});

test("a turn refused because the thread is locked reports the lock code", async () => {
  const locked = new Error("Thread thread is locked");
  locked.name = "AgentThreadLockedError";
  await assert.rejects(
    runConversationTurn(
      "default",
      async () => {},
      (onError) => {
        onError({ error: locked, code: threadLocked });
        return { unsubscribe() {} };
      },
    ),
    (error: unknown) =>
      error instanceof ConversationTurnError &&
      error.code === threadLocked &&
      error.message === "Thread thread is locked",
  );
});

test("with replayed errors ignored, a lock refusal is still the reported failure", async () => {
  const locked = new Error("Thread thread is locked");
  locked.name = "AgentThreadLockedError";
  await assert.rejects(
    runConversationTurn(
      "default",
      async () => {},
      (onError) => {
        onError({ error: new Error("Saved failure"), code: replayedRunError });
        onError({ error: locked, code: threadLocked });
        onError({ error: new Error("Run failed"), code: "agent_run_failed" });
        return { unsubscribe() {} };
      },
      [replayedRunError],
    ),
    (error: unknown) => error instanceof ConversationTurnError && error.code === threadLocked,
  );
});

test("the error banner hides replayed errors and held lock refusals, but not Retry's lock", () => {
  const replayed = { error: new Error("Saved failure"), code: replayedRunError };
  const locked = { error: new Error("Thread thread is locked"), code: threadLocked };
  const idle = { replaying: false, queuedTurn: false };
  assert.equal(showsRunError(replayed, { ...idle, replaying: true }), false);
  assert.equal(showsRunError(replayed, idle), true);
  assert.equal(showsRunError(locked, { ...idle, queuedTurn: true }), false);
  assert.equal(showsRunError(locked, idle), true, "Retry is not a queued turn, so its lock shows");
  assert.equal(
    showsRunError({ error: new Error("Network down") }, { ...idle, queuedTurn: true }),
    true,
  );
});
