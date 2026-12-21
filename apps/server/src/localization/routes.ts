import { Hono } from "hono";
import { z } from "zod";
import { chinaMailConfigSchema } from "../../../../packages/integrations/src/china-mail.ts";
import { domesticFeedSyncSchema, type LocalizationService } from "./service.ts";

export function localizationRoutes(
  service: LocalizationService,
): Hono<{ Variables: { owner: string } }> {
  const app = new Hono<{ Variables: { owner: string } }>();

  app.get("/providers", async (c) => c.json(await service.providersOverview(c.get("owner"))));

  app.get("/mail/status", async (c) => c.json(await service.mailStatus(c.get("owner"))));

  app.post("/mail/connect", async (c) => {
    const body = chinaMailConfigSchema.parse(await c.req.json());
    return c.json(await service.connectMail(c.get("owner"), body), 201);
  });

  app.post("/mail/disconnect", async (c) => c.json(await service.disconnectMail(c.get("owner"))));

  app.post("/mail/sync", async (c) => {
    const raw = await c.req.text();
    const body = z
      .object({ limit: z.number().int().min(1).max(50).default(20) })
      .parse(raw ? JSON.parse(raw) : {});
    return c.json(await service.syncMail(c.get("owner"), body.limit));
  });

  app.post("/feeds/sync", async (c) => {
    const body = domesticFeedSyncSchema.parse(await c.req.json());
    return c.json(await service.syncDomesticFeeds(c.get("owner"), body));
  });

  return app;
}
