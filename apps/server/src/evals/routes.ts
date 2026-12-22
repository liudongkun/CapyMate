import { Hono } from "hono";
import { z } from "zod";
import {
  agentTraceKindSchema,
  traceExportFormatSchema,
} from "../../../../packages/domain/src/evals.ts";
import type { EvalService } from "./service.ts";

export function evalRoutes(service: EvalService): Hono<{ Variables: { owner: string } }> {
  const app = new Hono<{ Variables: { owner: string } }>();

  app.get("/overview", async (c) => c.json(await service.overview(c.get("owner"))));

  app.get("/telemetry", async (c) => c.json(await service.telemetry(c.get("owner"))));

  app.post("/live-scenario", async (c) => {
    const rawBody = await c.req.json().catch(() => ({}));
    const body = z
      .object({
        repeatK: z.union([z.literal(1), z.literal(3)]).default(1),
        enableJudge: z.boolean().default(true),
      })
      .parse(rawBody ?? {});
    const result = await service.runLiveScenarioBatch(c.get("owner"), body);
    return c.json(result, 201);
  });

  app.post("/run/:suiteId", async (c) => {
    const run = await service.runSuite(c.get("owner"), c.req.param("suiteId"));
    return c.json({ run }, 201);
  });

  app.get("/traces", async (c) => {
    const query = z.object({ kind: agentTraceKindSchema.optional() }).parse(c.req.query());
    return c.json(await service.listTraces(c.get("owner"), query.kind));
  });

  app.get("/traces/export", async (c) => {
    const query = z
      .object({ format: traceExportFormatSchema.default("otel") })
      .parse(c.req.query());
    return c.json(await service.exportTraces(c.get("owner"), query.format));
  });

  return app;
}
