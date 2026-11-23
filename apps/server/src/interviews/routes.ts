import { Hono } from "hono";
import { z } from "zod";
import type { AgentTask } from "../../../../packages/domain/src/agent.ts";
import type { AgentService } from "../engine/service.ts";
import { AppError } from "../errors.ts";
import { interviewDemoMail, interviewDemoScenarios } from "./demo.ts";
import { interviewHash } from "./events.ts";

export function interviewRoutes(agent: AgentService) {
  const app = new Hono<{ Variables: { owner: string } }>();
  app.get("/", async (c) => {
    const owner = c.get("owner");
    const book = await agent.interviews.snapshot(owner);
    const taskId = interviewHash(`task:interviews:${book.connectionId}`);
    const task = await agent.db.get<AgentTask>(owner, "tasks", taskId);
    return c.json({ book, task });
  });
  app.post("/sync", async (c) => c.json(await agent.trackInterviewMail(c.get("owner")), 202));
  app.post("/demo", async (c) => {
    if (agent.config.mode !== "sample")
      throw new AppError("Interview examples are available only in the sample workspace.", 403);
    const { scenario } = z
      .object({ scenario: z.enum(interviewDemoScenarios) })
      .parse(await c.req.json());
    const owner = c.get("owner");
    const mail = interviewDemoMail(scenario);
    await agent.db.insertIfAbsent(owner, "mail", mail);
    return c.json({ messageId: mail.id, task: await agent.trackInterviewMail(owner) }, 202);
  });
  return app;
}
