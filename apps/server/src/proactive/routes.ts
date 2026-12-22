import { Hono } from "hono";
import { z } from "zod";
import {
  proactiveChannelInputSchema,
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

  app.post("/briefing/send", async (c) => {
    const raw = await c.req.text();
    const body = z.object({ force: z.boolean().optional() }).parse(raw ? JSON.parse(raw) : {});
    return c.json(await service.sendDailyBriefing(c.get("owner"), { force: body.force }));
  });

  app.get("/channels", async (c) => c.json(await service.delivery.listChannels(c.get("owner"))));

  app.post("/channels", async (c) => {
    const body = proactiveChannelInputSchema.parse(await c.req.json());
    return c.json(await service.delivery.upsertChannel(c.get("owner"), body), 201);
  });

  app.delete("/channels/:id", async (c) =>
    c.json(await service.delivery.removeChannel(c.get("owner"), c.req.param("id"))),
  );

  app.post("/channels/:id/test", async (c) =>
    c.json(await service.delivery.testChannel(c.get("owner"), c.req.param("id"))),
  );

  return app;
}
