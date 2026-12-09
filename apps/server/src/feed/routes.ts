import { Hono } from "hono";
import { z } from "zod";
import { feedFeedbackSchema } from "../../../../packages/domain/src/feed.ts";
import type { FeedService } from "./service.ts";

export function feedRoutes(service: FeedService) {
  const app = new Hono<{ Variables: { owner: string } }>();
  app.get("/", async (c) => c.json(await service.status(c.get("owner"))));
  app.post("/settings", async (c) =>
    c.json(await service.configure(c.get("owner"), await c.req.json())),
  );
  app.post("/translate", async (c) => {
    const { ids } = z
      .object({ ids: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(12) })
      .parse(await c.req.json());
    return c.json(await service.translate(c.get("owner"), ids));
  });
  app.post("/refresh", async (c) => {
    const owner = c.get("owner");
    await service.refresh(owner);
    return c.json(await service.status(owner), 202);
  });
  app.post("/:id/feedback", async (c) => {
    const { field, value } = z
      .object({ field: feedFeedbackSchema, value: z.boolean() })
      .parse(await c.req.json());
    return c.json(await service.feedback(c.get("owner"), c.req.param("id"), field, value));
  });
  app.post("/:id/start", async (c) =>
    c.json(await service.startAction(c.get("owner"), c.req.param("id"))),
  );
  return app;
}
