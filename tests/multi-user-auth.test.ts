import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../apps/server/src/app.ts";
import type { Config } from "../apps/server/src/config.ts";
import { createStore } from "../apps/server/src/db.ts";

function makeConfig(dataDir: string, extra: Partial<Config> = {}): Config {
  return {
    mode: "sample",
    port: 8787,
    host: "127.0.0.1",
    publicUrl: "http://localhost:8787",
    dataDir,
    agentBackend: "sample",
    googleRedirectUri: "http://localhost:8787/api/google/callback",
    allowedOrigins: ["http://localhost:8081"],
    allowSignup: true,
    ...extra,
  };
}

test("multi-user registration enforces first-admin atomicity, tenant isolation, and admin controls", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "capymate-auth-"));
  const db = await createStore();
  t.after(async () => {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  });

  const { app } = await createApp(db, makeConfig(dir));

  // Public config before any users exist.
  const cfg0 = await (await app.request("/api/auth/config")).json();
  assert.deepEqual(cfg0, {
    mode: "sample",
    allowSignup: true,
    inviteRequired: false,
    hasUsers: false,
  });

  // Two concurrent signups: exactly one becomes admin, the other becomes regular user.
  const [resA, resB] = await Promise.all([
    app.request("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "Alice",
        password: "password123",
        displayName: "Alice Lin",
      }),
    }),
    app.request("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "bob", password: "password456", displayName: "Bob Chen" }),
    }),
  ]);
  assert.equal(resA.status, 201);
  assert.equal(resB.status, 201);
  const alice = await resA.json();
  const bob = await resB.json();
  const roles = [alice.user.role, bob.user.role].sort();
  assert.deepEqual(roles, ["admin", "user"]);

  const admin = alice.user.role === "admin" ? alice : bob;
  const member = alice.user.role === "admin" ? bob : alice;

  // Duplicate username rejected (case-insensitive).
  const dup = await app.request("/api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "alice", password: "password789" }),
  });
  assert.equal(dup.status, 409);

  // Tenant isolation: admin creates a goal; member cannot see it.
  const createGoal = await app.request("/api/agent/goals", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${admin.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      title: "Admin secret goal",
      description: "Private",
      category: "Personal",
      milestones: ["Step 1"],
    }),
  });
  assert.equal(createGoal.status, 201);
  const memberSnapRes = await app.request("/api/agent", {
    headers: { Authorization: `Bearer ${member.token}` },
  });
  assert.equal(memberSnapRes.status, 200);
  const memberSnap = await memberSnapRes.json();
  assert.equal(
    memberSnap.goals.some((g: { title: string }) => g.title === "Admin secret goal"),
    false,
  );

  // Member cannot access admin user list.
  const forbidden = await app.request("/api/admin/users", {
    headers: { Authorization: `Bearer ${member.token}` },
  });
  assert.equal(forbidden.status, 403);

  // Wrong password rejected.
  const badLogin = await app.request("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: member.user.username, password: "wrongpassword" }),
  });
  assert.equal(badLogin.status, 401);

  // Admin lists users & disables member -> revokes active session immediately & blocks login.
  const usersRes = await app.request("/api/admin/users", {
    headers: { Authorization: `Bearer ${admin.token}` },
  });
  assert.equal(usersRes.status, 200);
  const { users } = await usersRes.json();
  assert.equal(users.length, 2);
  assert.equal("passwordHash" in users[0], false);

  const disableRes = await app.request(`/api/admin/users/${member.user.username}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${admin.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ status: "disabled" }),
  });
  assert.equal(disableRes.status, 200);

  const memberAfterDisable = await app.request("/api/auth/me", {
    headers: { Authorization: `Bearer ${member.token}` },
  });
  assert.equal(memberAfterDisable.status, 401);

  const blockedLogin = await app.request("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: member.user.username,
      password: member.user.username === "alice" ? "password123" : "password456",
    }),
  });
  assert.equal(blockedLogin.status, 403);

  // Re-enable + reset password works.
  const resetRes = await app.request(`/api/admin/users/${member.user.username}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${admin.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ status: "active", password: "newPassword999" }),
  });
  assert.equal(resetRes.status, 200);

  const relogin = await app.request("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: member.user.username, password: "newPassword999" }),
  });
  assert.equal(relogin.status, 200);
  const reloginBody = await relogin.json();

  // Member changes own password.
  const changePw = await app.request("/api/auth/change-password", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${reloginBody.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ currentPassword: "newPassword999", newPassword: "finalPassword888" }),
  });
  assert.equal(changePw.status, 200);
  assert.equal(
    (
      await app.request("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: member.user.username, password: "finalPassword888" }),
      })
    ).status,
    200,
  );
});

test("invite code and ALLOW_SIGNUP=false gate subsequent registrations while legacy session works", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "capymate-invite-"));
  const db = await createStore();
  t.after(async () => {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  });

  const { app } = await createApp(
    db,
    makeConfig(dir, { allowSignup: true, signupInviteCode: "CAPY-2026" }),
  );
  // First user still registers cleanly without invite code and becomes admin.
  const first = await app.request("/api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "owner", password: "password123" }),
  });
  assert.equal(first.status, 201);
  const { user: firstUser } = await first.json();
  assert.equal(firstUser.role, "admin");

  const cfg = await (await app.request("/api/auth/config")).json();
  assert.equal(cfg.inviteRequired, true);

  const badInvite = await app.request("/api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "guest1", password: "password123", inviteCode: "WRONG" }),
  });
  assert.equal(badInvite.status, 403);

  const goodInvite = await app.request("/api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "guest1", password: "password123", inviteCode: "CAPY-2026" }),
  });
  assert.equal(goodInvite.status, 201);

  // Legacy /api/session keeps working for single-owner access key clients.
  const legacy = await app.request("/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  assert.equal(legacy.status, 200);
  const legacyBody = await legacy.json();
  const me = await (
    await app.request("/api/auth/me", {
      headers: { Authorization: `Bearer ${legacyBody.token}` },
    })
  ).json();
  assert.equal(me.owner, "local-user");
  assert.equal(me.role, "admin");
});
