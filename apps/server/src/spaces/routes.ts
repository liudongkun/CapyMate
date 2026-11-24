import { Hono } from "hono";
import { z } from "zod";
import { spaceInputSchema } from "../../../../packages/domain/src/spaces.ts";
import type { SpacesService } from "./service.ts";
import { spaceTemplate } from "./templates.ts";

export function spacesRoutes(service: SpacesService) {
  const app = new Hono<{ Variables: { owner: string } }>();
  app.get("/", async (c) => c.json(await service.list(c.get("owner"))));
  app.post("/", async (c) => {
    const body = z
      .object({
        id: z.uuid().optional(),
        title: z.string().trim().min(1).max(80),
        template: z.enum(["blank", "daily"]),
      })
      .parse(await c.req.json());
    return c.json(
      await service.create(
        c.get("owner"),
        { title: body.title, description: "", html: spaceTemplate(body.template) },
        body.id,
      ),
      201,
    );
  });
  app.get("/:id", async (c) => c.json(await service.get(c.get("owner"), c.req.param("id"))));
  app.post("/:id", async (c) => {
    const { revision, ...input } = spaceInputSchema
      .extend({ revision: z.number().int().positive() })
      .parse(await c.req.json());
    return c.json(await service.update(c.get("owner"), c.req.param("id"), revision, input));
  });
  app.get("/:id/data", async (c) => c.json(await service.state(c.get("owner"), c.req.param("id"))));
  app.post("/:id/data", async (c) => {
    const body = z
      .object({ revision: z.number().int().nonnegative(), value: z.unknown() })
      .parse(await c.req.json());
    return c.json(
      await service.saveState(c.get("owner"), c.req.param("id"), body.revision, body.value),
    );
  });
  return app;
}
