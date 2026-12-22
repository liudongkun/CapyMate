import { Hono } from "hono";
import { z } from "zod";
import { wikiIngestInputSchema, wikiToggleSchema } from "../../../../packages/domain/src/wiki.ts";
import type { WikiService } from "./service.ts";

export function wikiRoutes(wiki: WikiService) {
  const routes = new Hono<{ Variables: { owner: string } }>();

  routes.get("/overview", async (c) => c.json(await wiki.overview(c.get("owner"))));

  routes.post("/toggle", async (c) => {
    const body = wikiToggleSchema.parse(await c.req.json());
    const config = await wiki.setEnabled(c.get("owner"), body.enabled);
    return c.json(config);
  });

  routes.post("/ingest", async (c) => {
    const body = wikiIngestInputSchema.parse(await c.req.json());
    const result = await wiki.ingest(c.get("owner"), body);
    return c.json(result, result.deduplicated ? 200 : 201);
  });

  routes.get("/search", async (c) => {
    const query = z
      .object({
        q: z.string().max(200).default(""),
        limit: z.coerce.number().int().min(1).max(20).optional(),
      })
      .parse(c.req.query());
    return c.json({ hits: await wiki.search(c.get("owner"), query.q, query.limit ?? 8) });
  });

  routes.get("/page", async (c) => {
    const query = z
      .object({
        path: z.string().min(1).max(300),
      })
      .parse(c.req.query());
    return c.json(await wiki.readPage(c.get("owner"), query.path));
  });

  routes.post("/lint", async (c) => c.json(await wiki.lint(c.get("owner"))));

  routes.post("/sync-external", async (c) => c.json(await wiki.syncExternalVault(c.get("owner"))));

  return routes;
}
