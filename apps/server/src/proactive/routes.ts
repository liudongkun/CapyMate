import { Hono } from "hono";
import { z } from "zod";
import {
  proactiveScheduleSchema,
  pushProactiveEventSchema,
} from "../../../../packages/domain/src/proactive.ts";
import type { ProactiveService } from "./service.ts";

const pushBodySchema = z.union([
  pushProactiveEventSchema,
  z.object({ events: z.array(pushProactiveEventSchema).min(1).max(50) }),
]);

export function proactiveRoutes(service: ProactiveService): Hono<{ Variables: { owner: string } }> {
  const app = new Hono<{ Variables: { owner: string } }>();

  app.get("/status", async (c) => c.json(await service.status(c.get("owner"))));

  app.post("/events", async (c) => {
    const parsed = pushBodySchema.parse(await c.req.json());
    const events = "events" in parsed ? parsed.events : [parsed];
    const dispatches = await service.pushEvents(c.get("owner"), events);
    return c.json({ count: dispatches.length, dispatches }, 201);
  });

  app.post("/poll", async (c) => c.json(await service.poll(c.get("owner"))));

  app.post("/schedule", async (c) => {
    const body = proactiveScheduleSchema.parse(await c.req.json());
    return c.json(await service.configureSchedule(c.get("owner"), body));
  });

  app.post("/digest/flush", async (c) => c.json(await service.flushDigest(c.get("owner"))));

  return app;
}
