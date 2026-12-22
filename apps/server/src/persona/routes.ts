import { Hono } from "hono";
import { z } from "zod";
import type { PersonaService } from "./service.ts";

const saveSchema = z.object({
  content: z.string().max(120_000),
});

export function personaRoutes(persona: PersonaService) {
  const routes = new Hono<{ Variables: { owner: string } }>();

  routes.get("/", async (c) => c.json(await persona.snapshot(c.get("owner"))));

  routes.put("/:kind", async (c) => {
    const kind = z.enum(["soul", "memory"]).parse(c.req.param("kind"));
    const body = saveSchema.parse(await c.req.json());
    return c.json(await persona.save(c.get("owner"), kind, body.content));
  });

  return routes;
}
