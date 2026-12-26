import "./config.ts";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { extname, isAbsolute, join, relative, resolve } from "node:path";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import {
  type BaseEvent,
  createThreadSchema,
  EventType,
  messageSchema,
  runAgentInputSchema,
  updateThreadSchema,
} from "../../../packages/domain/src/chat.ts";
import {
  actionResourceGuardSchema,
  calendarRangeSchema,
  emailDraftSchema,
  proposalSchema,
} from "../../../packages/domain/src/index.ts";
import { ActionService } from "./actions.ts";
import { agentConfigured, createLocalChatRuntime } from "./agent.ts";
import { createAuth } from "./auth.ts";
import { BrowserService } from "./browser.ts";
import { ComputerService, type DockerRunner, resolveComputerDeployment } from "./computer.ts";
import { computerRoutes } from "./computer-routes.ts";
import { assertApiDeploymentConfig, type Config } from "./config.ts";
import type { Store } from "./db.ts";
import { agentRoutes } from "./engine/routes.ts";
import { AgentService } from "./engine/service.ts";
import { AppError } from "./errors.ts";
import { renderEvalDashboardHtml } from "./evals/dashboard.ts";
import { evalRoutes } from "./evals/routes.ts";
import { feedRoutes } from "./feed/routes.ts";
import { Files } from "./files.ts";
import { GoogleAuth } from "./google-auth.ts";
import { verifyProposalResourceGuard } from "./governance/guards.ts";
import { governancePolicySummary } from "./governance/policy.ts";
import { interviewRoutes } from "./interviews/routes.ts";
import { localizationRoutes } from "./localization/routes.ts";
import { personaRoutes } from "./persona/routes.ts";
import { proactiveRoutes } from "./proactive/routes.ts";
import { rateLimit } from "./rate-limit.ts";
import { createRedisFromUrl } from "./redis.ts";
import { spacesRoutes } from "./spaces/routes.ts";
import { ThreadService } from "./threads.ts";
import { wikiRoutes } from "./wiki/routes.ts";
import { WorkspaceService } from "./workspace.ts";

export async function createApp(
  db: Store,
  config: Config,
  options: { docker?: DockerRunner } = {},
) {
  assertApiDeploymentConfig(config);
  await resolveComputerDeployment(config);
  const auth = await createAuth(db, config),
    files = new Files(db, config, auth),
    google = new GoogleAuth(db, config),
    workspace = new WorkspaceService(db, config, files, google);
  let agent!: AgentService;
  const actions = new ActionService(db, {
    execute: async (owner, input, connectionId, targetVersion) => {
      if (input.kind === "email.send") {
        const chinaMail = await agent.localization.mailStatus(owner);
        if (chinaMail.connected) {
          return agent.localization.sendApprovedMail(owner, input.data);
        }
      }
      return workspace.execute(owner, input, connectionId, targetVersion);
    },
    prepare: (owner, input, connectionId) => workspace.prepare(owner, input, connectionId),
    verifyGuard: (owner, proposal) => verifyProposalResourceGuard(db, owner, proposal, config.mode),
    reconcile: (owner, proposal) => workspace.reconcile(owner, proposal),
    onExecuted: (owner, proposal) =>
      agent.proactive.onCalendarActionExecuted(owner, proposal).then(() => undefined),
    connected: async (owner) =>
      (await workspace.connected(owner)) || (await agent.localization.mailStatus(owner)).connected,
    connection: async (owner) => {
      const googleConn = await workspace.connection(owner);
      if (googleConn) return googleConn;
      const chinaMail = await agent.localization.mailStatus(owner);
      return chinaMail.connected
        ? { id: `china-mail:${chinaMail.provider}`, account: chinaMail.email }
        : null;
    },
  });
  const browser = new BrowserService(db, config, auth, files);
  const computer = new ComputerService(db, config, options.docker);
  agent = new AgentService(db, config, workspace, files, actions, browser, computer);
  const threads = new ThreadService(db);
  const redis = createRedisFromUrl(config.redisUrl);
  const chatRuntime = createLocalChatRuntime(config, agent, redis);
  const app = new Hono<{ Variables: { owner: string } }>();
  const origins = new Set([...config.allowedOrigins, new URL(config.publicUrl).origin]);
  app.use("*", async (c, next) => {
    const origin = c.req.header("origin");
    if (origin && !origins.has(origin)) return c.json({ error: "Origin is not allowed" }, 403);
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    await next();
    if (!c.res.headers.has("Cache-Control")) c.header("Cache-Control", "no-store");
  });
  app.use(
    "*",
    cors({
      origin: (origin) => (origins.has(origin) ? origin : undefined),
      allowHeaders: ["Content-Type", "Authorization"],
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      credentials: true,
    }),
  );
  app.use(
    "*",
    bodyLimit({
      maxSize: 12 * 1024 * 1024,
      onError: (c) => c.json({ error: "Request is too large; PDFs must be 10 MB or smaller" }, 413),
    }),
  );
  app.use("/api/*", rateLimit(Boolean(config.trustProxy), { redis }));
  app.onError((error, c) => {
    if (error instanceof z.ZodError)
      return c.json({ error: error.issues.map((i) => i.message).join("; ") }, 422);
    if (error instanceof AppError) return c.json({ error: error.message }, error.status);
    if (error.name === "PdfError" || error.name === "RecurringEventError")
      return c.json({ error: error.message }, 422);
    if (error instanceof SyntaxError) return c.json({ error: "Invalid request data" }, 400);
    // Provider and document errors are useful, but raw stack traces and token-bearing responses are not.
    console.error(`[OpenFuse] ${error.name}`);
    return c.json(
      {
        error:
          error.name === "PdfError" || error.name === "GoogleApiError"
            ? error.message
            : "Request failed. Check the server setup and try again.",
      },
      502,
    );
  });
  app.get("/api/health", (c) =>
    c.json({
      ok: true,
      mode: config.mode,
      agentConfigured: agentConfigured(config),
      browserConfigured: Boolean(config.workerUrl && config.workerToken),
      database: config.databaseUrl ? "postgres" : "pglite",
      redisConfigured: Boolean(redis),
    }),
  );
  app.get("/eval-dashboard", (c) => {
    const webAppUrl = config.allowedOrigins[0] ?? "http://localhost:8081";
    return c.html(renderEvalDashboardHtml({ webAppUrl }));
  });
  let loginWindow = 0,
    loginAttempts = 0;
  const checkLoginLimit = () => {
    if (Date.now() - loginWindow > 60000) {
      loginWindow = Date.now();
      loginAttempts = 0;
    }
    if (++loginAttempts > 30)
      throw new AppError("Too many sign-in attempts. Try again in a minute.", 429);
  };
  const initUserWorkspace = async (owner: string) => {
    await workspace.ensureSample(owner, actions);
    await agent.ensure(owner);
    if (config.mode === "sample") await agent.refreshIdeas(owner);
  };
  app.get("/api/auth/config", async (c) => c.json(await auth.authConfig()));
  app.post("/api/auth/register", async (c) => {
    checkLoginLimit();
    const body = z
      .object({
        username: z.string().min(3).max(64),
        password: z.string().min(8).max(200),
        displayName: z.string().max(64).optional(),
        inviteCode: z.string().max(128).optional(),
      })
      .parse(await c.req.json());
    const result = await auth.register(body);
    await initUserWorkspace(result.user.userId);
    return c.json(result, 201);
  });
  app.post("/api/auth/login", async (c) => {
    checkLoginLimit();
    const body = z
      .object({
        username: z.string().min(1).max(64),
        password: z.string().min(1).max(200),
      })
      .parse(await c.req.json());
    const result = await auth.login(body);
    await initUserWorkspace(result.user.userId);
    return c.json(result);
  });
  app.post("/api/session", async (c) => {
    checkLoginLimit();
    const body = z.object({ accessKey: z.string().optional() }).parse(await c.req.json());
    const session = await auth.session(body.accessKey);
    await initUserWorkspace("local-user");
    return c.json(session);
  });
  app.get("/api/google/callback", async (c) => {
    if (c.req.query("error"))
      return c.html("<h1>Google connection cancelled</h1><p>You can return to OpenFuse.</p>", 400);
    const state = c.req.query("state"),
      code = c.req.query("code");
    if (!state || !code) throw new AppError("Google callback is incomplete");
    await google.callback(state, code);
    return c.html(
      "<h1>Google is connected</h1><p>Return to OpenFuse and refresh your workspace.</p>",
    );
  });
  app.use("/api/*", async (c, next) => {
    // A signed URL grants only the requests its page makes: reads, and the console's input.
    const method = c.req.method === "HEAD" ? "GET" : c.req.method;
    const signedRoute =
      (method === "GET" &&
        /^\/api\/files\/[^/]+\/content$|^\/api\/browsers\/[^/]+\/(?:preview|console)$/.test(
          c.req.path,
        )) ||
      (method === "POST" && /^\/api\/browsers\/[^/]+\/console$/.test(c.req.path));
    const owner =
      signedRoute && c.req.query("signature")
        ? auth.verify(new URL(c.req.url))
        : await auth.owner(c.req.header("authorization"));
    c.set("owner", owner);
    await next();
  });
  app.delete("/api/session", async (c) => {
    await auth.revoke(c.req.header("authorization"));
    return c.json({ ok: true });
  });
  app.get("/api/auth/me", async (c) => c.json(await auth.identity(c.req.header("authorization"))));
  app.post("/api/auth/change-password", async (c) => {
    const body = z
      .object({
        currentPassword: z.string().min(1).max(200),
        newPassword: z.string().min(8).max(200),
      })
      .parse(await c.req.json());
    return c.json(
      await auth.changePassword(
        c.req.header("authorization"),
        body.currentPassword,
        body.newPassword,
      ),
    );
  });
  app.get("/api/admin/users", async (c) => {
    await auth.requireAdmin(c.req.header("authorization"));
    const users = await auth.listUsers();
    const enriched = await Promise.all(
      users.map(async (u) => {
        const [threadList, taskList, memoryList, fileList, llmStatus, usage] = await Promise.all([
          threads.list(u.userId, { includeArchived: true, limit: 200 }),
          db.list(u.userId, "tasks"),
          db.list(u.userId, "memories"),
          db.list(u.userId, "files"),
          agent.userLlm.status(u.userId),
          agent.userLlm.getUsage(u.userId),
        ]);
        return {
          ...u,
          stats: {
            threads: threadList.length,
            tasks: taskList.length,
            memories: memoryList.length,
            files: fileList.length,
            hasOwnKey: llmStatus.source === "byok",
            llmProvider: llmStatus.source === "byok" ? llmStatus.provider : null,
            llmModel: llmStatus.source === "byok" ? llmStatus.model : null,
            requests: usage.requests,
            promptTokens: usage.promptTokens,
            completionTokens: usage.completionTokens,
            lastUsedAt: usage.lastUsedAt ?? null,
          },
        };
      }),
    );
    return c.json({ users: enriched });
  });
  app.get("/api/auth/llm-key", async (c) => c.json(await agent.userLlm.status(c.get("owner"))));
  app.put("/api/auth/llm-key", async (c) => {
    const body = z
      .object({
        provider: z.string().min(1).max(40),
        model: z.string().max(160).optional(),
        baseUrl: z.string().max(400).optional(),
        apiKey: z.string().max(400).optional(),
      })
      .parse(await c.req.json());
    return c.json(await agent.userLlm.save(c.get("owner"), body));
  });
  app.delete("/api/auth/llm-key", async (c) => c.json(await agent.userLlm.remove(c.get("owner"))));
  app.post("/api/auth/llm-key/test", async (c) => {
    const body = z
      .object({
        provider: z.string().min(1).max(40),
        model: z.string().max(160).optional(),
        baseUrl: z.string().max(400).optional(),
        apiKey: z.string().max(400).optional(),
      })
      .parse(await c.req.json());
    return c.json(await agent.userLlm.testConnection(c.get("owner"), body));
  });
  app.post("/api/admin/users", async (c) => {
    await auth.requireAdmin(c.req.header("authorization"));
    const body = z
      .object({
        username: z.string().min(3).max(64),
        password: z.string().min(8).max(200),
        displayName: z.string().max(64).optional(),
        role: z.enum(["admin", "user"]).optional(),
      })
      .parse(await c.req.json());
    const user = await auth.createUserByAdmin(body);
    await initUserWorkspace(user.userId);
    return c.json({ user }, 201);
  });
  app.patch("/api/admin/users/:username", async (c) => {
    const admin = await auth.requireAdmin(c.req.header("authorization"));
    const body = z
      .object({
        status: z.enum(["active", "disabled"]).optional(),
        role: z.enum(["admin", "user"]).optional(),
        displayName: z.string().max(64).optional(),
        password: z.string().min(8).max(200).optional(),
      })
      .parse(await c.req.json());
    return c.json({
      user: await auth.updateUserByAdmin(c.req.param("username"), body, admin.owner),
    });
  });
  app.get("/api/workspace", async (c) => {
    const [snapshot, reachable] = await Promise.all([
      workspace.snapshot(c.get("owner"), c.req.query("q")),
      browser.reachable(),
    ]);
    snapshot.browsers = snapshot.browsers.map((s) => browser.decorate(c.get("owner"), s));
    // A configured worker that does not answer is offline, not ready.
    snapshot.connections = snapshot.connections.map((connection) =>
      connection.id === "browser" && connection.status === "connected" && !reachable
        ? { ...connection, status: "unavailable" }
        : connection,
    );
    return c.json(snapshot);
  });
  app.route("/api/agent", agentRoutes(agent));
  app.route("/api/interviews", interviewRoutes(agent));
  app.route("/api/spaces", spacesRoutes(agent.spaces));
  app.route("/api/feed", feedRoutes(agent.feed));
  app.route("/api/proactive", proactiveRoutes(agent.proactive));
  app.route("/api/localization", localizationRoutes(agent.localization));
  app.route("/api/evals", evalRoutes(agent.evals));
  app.route("/api/wiki", wikiRoutes(agent.wiki));
  app.route("/api/persona", personaRoutes(agent.persona));
  app.route("/api/computer", computerRoutes(computer, files));
  app.get("/api/calendars", async (c) => c.json(await workspace.calendars(c.get("owner"))));
  app.get("/api/calendar/events", async (c) => {
    const query = z
      .object({
        calendarId: z.string().min(1).max(1024).optional(),
        timeMin: z.iso.datetime({ offset: true }).optional(),
        timeMax: z.iso.datetime({ offset: true }).optional(),
      })
      .parse(c.req.query());
    if (query.timeMin && query.timeMax) calendarRangeSchema.parse(query);
    return c.json(await workspace.events(c.get("owner"), query));
  });
  app.get("/api/mail/threads/:id", async (c) =>
    c.json(await workspace.thread(c.get("owner"), c.req.param("id"))),
  );
  app.get("/api/governance/policy", (c) => c.json(governancePolicySummary()));
  app.post("/api/actions", async (c) => {
    const raw = (await c.req.json()) as Record<string, unknown>;
    const resourceGuard =
      raw && typeof raw === "object" && "resourceGuard" in raw && raw.resourceGuard !== undefined
        ? actionResourceGuardSchema.parse(raw.resourceGuard)
        : undefined;
    const input = proposalSchema.parse(raw);
    if (input.kind === "email.send")
      for (const id of input.data.attachmentIds) await files.get(c.get("owner"), id);
    return c.json(
      await actions.propose(c.get("owner"), input, undefined, undefined, resourceGuard),
      201,
    );
  });
  app.post("/api/actions/:id/decide", async (c) => {
    const body = z
      .object({ hash: z.string(), decision: z.enum(["approve", "deny"]) })
      .parse(await c.req.json());
    const result = await actions.decide(
      c.get("owner"),
      c.req.param("id"),
      body.hash,
      body.decision,
    );
    agent.worker.wake();
    return c.json(result);
  });
  app.post("/api/actions/:id/reconcile", async (c) =>
    c.json(await actions.reconcile(c.get("owner"), c.req.param("id"))),
  );
  app.get("/api/drafts", async (c) => c.json(await db.list(c.get("owner"), "drafts")));
  app.post("/api/drafts", async (c) => {
    const body = emailDraftSchema
      .extend({ id: z.string().uuid().optional() })
      .parse(await c.req.json());
    const existing = body.id
      ? await db.get<{ createdAt: string }>(c.get("owner"), "drafts", body.id)
      : null;
    if (body.id && !existing) throw new AppError("Draft not found", 404);
    return c.json(
      await db.put(c.get("owner"), "drafts", {
        ...body,
        id: body.id ?? randomUUID(),
        createdAt: existing?.createdAt ?? new Date().toISOString(),
      }),
      201,
    );
  });
  app.get("/api/main-thread", async (c) => c.json(await threads.ensureMainThread(c.get("owner"))));
  app.get("/api/threads", async (c) => {
    const query = z
      .object({
        includeArchived: z.enum(["true", "false"]).optional(),
        limit: z.coerce.number().int().min(1).max(200).optional(),
      })
      .parse(c.req.query());
    const list = await threads.list(c.get("owner"), {
      includeArchived: query.includeArchived === "true",
      limit: query.limit,
    });
    return c.json({ threads: list });
  });
  app.post("/api/threads", async (c) => {
    const raw = await c.req.text();
    const body = createThreadSchema.parse(raw ? JSON.parse(raw) : {});
    const created = await threads.getOrCreate(c.get("owner"), body.id ?? randomUUID(), body.name);
    return c.json(created, 201);
  });
  app.get("/api/threads/:id", async (c) => {
    const thread = await threads.get(c.get("owner"), c.req.param("id"));
    if (!thread) throw new AppError("Conversation not found", 404);
    return c.json(thread);
  });
  app.put("/api/threads/:id/messages", async (c) => {
    const body = z.object({ messages: z.array(messageSchema).max(1000) }).parse(await c.req.json());
    const summary = await threads.saveMessages(c.get("owner"), c.req.param("id"), body.messages);
    return c.json({ ok: true, thread: summary });
  });
  app.patch("/api/threads/:id", async (c) => {
    const body = updateThreadSchema.parse(await c.req.json());
    const updated = await threads.update(c.get("owner"), c.req.param("id"), body);
    return c.json(updated);
  });
  app.delete("/api/threads/:id", async (c) => {
    await threads.remove(c.get("owner"), c.req.param("id"));
    return c.json({ ok: true });
  });
  app.get("/api/conversation", async (c) =>
    c.json((await db.get(c.get("owner"), "conversations", "default")) ?? { messages: [] }),
  );
  app.put("/api/conversation", async (c) => {
    const body = await c.req.json();
    const messages = z.array(messageSchema).max(1000).parse(body.messages);
    await db.put(c.get("owner"), "conversations", { id: "default", messages });
    return c.json({ ok: true });
  });
  app.post("/api/files", async (c) => {
    const data = await c.req.parseBody();
    const file = data.file;
    if (!(file instanceof File)) throw new AppError("Choose a PDF or image file");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const saved = file.type.startsWith("image/")
      ? await files.importImage(c.get("owner"), file.name, bytes, "Uploaded by you")
      : await files.import(c.get("owner"), file.name, bytes, "Uploaded by you");
    return c.json(saved, 201);
  });
  app.get("/api/files/:id/content", async (c) => {
    const file = await files.get(c.get("owner"), c.req.param("id"));
    c.header("Content-Type", file.mimeType || "application/pdf");
    c.header("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`);
    return c.body(await files.bytes(c.get("owner"), file.id));
  });
  app.post("/api/files/:id/fill", async (c) => {
    const body = z
      .object({ fields: z.record(z.string(), z.union([z.string(), z.boolean()])) })
      .parse(await c.req.json());
    return c.json(await files.fill(c.get("owner"), c.req.param("id"), body.fields), 201);
  });
  app.post("/api/mail/import-attachment", async (c) => {
    const body = z.object({ reference: z.string() }).parse(await c.req.json());
    return c.json(await workspace.importAttachment(c.get("owner"), body.reference), 201);
  });
  app.post("/api/google/connect", async (c) => {
    const body = z.object({ capability: z.enum(["read", "write"]) }).parse(await c.req.json());
    if (config.mode === "sample") {
      await db.put(c.get("owner"), "settings", {
        id: "google",
        enabled: true,
        connectionId: randomUUID(),
      });
      return c.json({ url: null, connected: true });
    }
    return c.json(await google.connect(c.get("owner"), body.capability === "write"));
  });
  app.post("/api/google/disconnect", async (c) => {
    if (config.mode === "sample")
      await db.put(c.get("owner"), "settings", { id: "google", enabled: false });
    else await google.disconnect(c.get("owner"));
    return c.json({ ok: true });
  });
  app.post("/api/browsers", async (c) => {
    const body = z.object({ url: z.url().max(4096) }).parse(await c.req.json());
    return c.json(await browser.create(c.get("owner"), body.url), 201);
  });
  app.get("/api/browsers/:id", async (c) => {
    const owner = c.get("owner");
    return c.json(browser.decorate(owner, await browser.get(owner, c.req.param("id"))));
  });
  app.post("/api/browsers/:id/navigate", async (c) => {
    const body = z.object({ url: z.url().max(4096) }).parse(await c.req.json());
    return c.json(await browser.navigate(c.get("owner"), c.req.param("id"), body.url));
  });
  app.post("/api/browsers/:id/close", async (c) =>
    c.json(await browser.close(c.get("owner"), c.req.param("id"))),
  );
  app.get("/api/browsers/:id/read", async (c) =>
    c.json(await browser.read(c.get("owner"), c.req.param("id"))),
  );
  app.post("/api/browsers/:id/reopen", async (c) => {
    const raw = await c.req.text();
    const body = z.object({ url: z.url().max(4096).optional() }).parse(raw ? JSON.parse(raw) : {});
    return c.json(await browser.reopen(c.get("owner"), c.req.param("id"), body.url));
  });
  app.post("/api/browsers/:id/import-downloads", async (c) =>
    c.json(await browser.imports(c.get("owner"), c.req.param("id"))),
  );
  app.get("/api/browsers/:id/preview", async (c) => {
    const response = await browser.preview(c.get("owner"), c.req.param("id"));
    c.header("Content-Type", "image/png");
    return c.body(await response.arrayBuffer());
  });
  app.get("/api/browsers/:id/console", async (c) => {
    await browser.get(c.get("owner"), c.req.param("id"));
    c.header(
      "Content-Security-Policy",
      "default-src 'self'; img-src 'self' blob:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'",
    );
    return c.html(browser.console(c.get("owner"), c.req.param("id"), c.req.query("lang")));
  });
  app.post("/api/browsers/:id/console", async (c) => {
    await browser.input(c.get("owner"), c.req.param("id"), await c.req.json());
    return c.json({ ok: true });
  });
  app.get("/api/chat/info", (c) =>
    c.json({
      mode: "sse",
      provider: config.agentBackend,
      configured: agentConfigured(config),
      model: config.model ?? null,
    }),
  );
  app.post("/api/chat/stop/:threadId", (c) => {
    const stopped = chatRuntime.stop(c.get("owner"), c.req.param("threadId"));
    return c.json({ ok: true, stopped });
  });
  app.post("/api/chat/stream", async (c) => {
    const owner = c.get("owner");
    if (config.agentBackend === "model") {
      const llmTarget = await agent.userLlm.resolveForOwner(owner);
      if (!llmTarget) {
        return c.json(
          {
            error: "Please configure your own LLM API key in Settings → Account before chatting.",
            code: "byok_key_required",
          },
          400,
        );
      }
      if (llmTarget.source === "server" && !agentConfigured(config)) {
        throw new AppError(
          "Configure a model and provider API key, or add your own API key in Settings → Account.",
          503,
        );
      }
    } else if (!agentConfigured(config)) {
      throw new AppError(
        "Configure a model and provider API key, or a valid AG-UI endpoint, to start chat",
        503,
      );
    }
    const input = runAgentInputSchema.parse(await c.req.json());
    const acquired = chatRuntime.tryAcquire
      ? await chatRuntime.tryAcquire(owner, input.threadId, input.runId)
      : !chatRuntime.isRunning(owner, input.threadId);
    if (!acquired) {
      return c.json(
        { error: `Thread ${input.threadId} is locked`, code: "agent_thread_locked" },
        409,
      );
    }
    // Persist the incoming user turn locally right away so reloads never lose the prompt.
    await threads.saveMessages(owner, input.threadId, input.messages);
    c.header("X-Accel-Buffering", "no");
    return streamSSE(c, async (stream) => {
      const eventStream = chatRuntime.run(owner, input, c.req.raw.signal);
      let queue: BaseEvent[] = [];
      let done = false;
      let notify: (() => void) | undefined;
      const wake = () => {
        if (notify) {
          const fn = notify;
          notify = undefined;
          fn();
        }
      };
      const subscription = eventStream.subscribe({
        next: (event) => {
          queue.push(event);
          wake();
        },
        error: (err) => {
          queue.push({
            type: EventType.RUN_ERROR,
            threadId: input.threadId,
            runId: input.runId,
            message: err instanceof Error ? err.message : String(err),
          });
          done = true;
          wake();
        },
        complete: () => {
          done = true;
          wake();
        },
      });
      stream.onAbort(() => {
        subscription.unsubscribe();
        chatRuntime.stop(owner, input.threadId);
        done = true;
        wake();
      });
      while (true) {
        if (queue.length > 0) {
          const batch = queue;
          queue = [];
          for (const ev of batch) {
            await stream.writeSSE({ data: JSON.stringify(ev) });
          }
          continue;
        }
        if (done) break;
        await new Promise<void>((resolve) => {
          notify = resolve;
        });
      }
      subscription.unsubscribe();
    });
  });
  const webIndex = config.webDistDir ? join(config.webDistDir, "index.html") : undefined;
  if (config.webDistDir && webIndex && existsSync(webIndex)) {
    const distRoot = config.webDistDir;
    const mimeTypes: Record<string, string> = {
      ".html": "text/html; charset=utf-8",
      ".js": "application/javascript; charset=utf-8",
      ".mjs": "application/javascript; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".json": "application/json; charset=utf-8",
      ".svg": "image/svg+xml",
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".webp": "image/webp",
      ".gif": "image/gif",
      ".ico": "image/x-icon",
      ".woff2": "font/woff2",
      ".woff": "font/woff",
      ".ttf": "font/ttf",
      ".wasm": "application/wasm",
      ".txt": "text/plain; charset=utf-8",
      ".map": "application/json; charset=utf-8",
    };
    const serveDist = async (pathname: string, method: string) => {
      if (pathname === "/api" || pathname.startsWith("/api/")) return null;
      let decoded: string;
      try {
        decoded = decodeURIComponent(pathname);
      } catch {
        return new Response("Bad Request", { status: 400 });
      }
      if (decoded.includes("\0")) return new Response("Bad Request", { status: 400 });
      const candidate = resolve(distRoot, `.${decoded === "/" ? "/index.html" : decoded}`);
      const rel = relative(distRoot, candidate);
      if (rel.startsWith("..") || isAbsolute(rel)) {
        return new Response("Forbidden", { status: 403 });
      }
      let target = candidate;
      let info = await stat(target).catch(() => null);
      if (!info?.isFile()) {
        // SPA client routes (no file extension) fall back to index.html.
        if (extname(decoded)) return null;
        target = webIndex;
        info = await stat(target).catch(() => null);
        if (!info?.isFile()) return null;
      }
      const ext = extname(target).toLowerCase();
      const headers = new Headers({
        "Content-Type": mimeTypes[ext] ?? "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Cache-Control":
          ext === ".html"
            ? "no-store"
            : decoded.startsWith("/_expo/static/")
              ? "public, max-age=31536000, immutable"
              : "public, max-age=3600",
      });
      if (method === "HEAD") return new Response(null, { status: 200, headers });
      return new Response(await readFile(target), { status: 200, headers });
    };
    app.get("*", async (c, next) => {
      const res = await serveDist(c.req.path, "GET");
      if (res) return res;
      await next();
    });
    app.on("HEAD", "*", async (c, next) => {
      const res = await serveDist(c.req.path, "HEAD");
      if (res) return res;
      await next();
    });
  } else {
    app.get("/", (c) =>
      c.json({ name: "OpenFuse", app: "http://localhost:8081", health: "/api/health" }),
    );
  }
  return { app, auth, files, actions, workspace, agent, computer, threads };
}
