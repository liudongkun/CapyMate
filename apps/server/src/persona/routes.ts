import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { z } from "zod";
import type { PersonaService } from "./service.ts";

const saveSchema = z.object({
  content: z.string().max(120_000),
});

const createProposalSchema = z.object({
  text: z.string().trim().min(6).max(600),
  section: z.enum(["Facts", "Preferences", "Commitments", "Notes"]).optional(),
  source: z.string().trim().min(1).max(160).default("manual"),
});

const decideProposalSchema = z.object({
  decision: z.enum(["apply", "dismiss"]),
});

export function personaRoutes(persona: PersonaService) {
  const routes = new Hono<{ Variables: { owner: string } }>();

  routes.get("/", async (c) => c.json(await persona.snapshot(c.get("owner"))));

  routes.post("/proposals", async (c) => {
    const body = createProposalSchema.parse(await c.req.json());
    const created = await persona.proposeMemoryAppend(c.get("owner"), {
      text: body.text,
      section: body.section,
      source: body.source,
      turnKey: `manual:${randomUUID()}`,
    });
    return c.json({ proposal: created }, created ? 201 : 200);
  });

  routes.post("/proposals/:id", async (c) => {
    const body = decideProposalSchema.parse(await c.req.json());
    return c.json(await persona.decideProposal(c.get("owner"), c.req.param("id"), body.decision));
  });

  routes.put("/:kind", async (c) => {
    const kind = z.enum(["soul", "memory"]).parse(c.req.param("kind"));
    const body = saveSchema.parse(await c.req.json());
    return c.json(await persona.save(c.get("owner"), kind, body.content));
  });

  return routes;
}
