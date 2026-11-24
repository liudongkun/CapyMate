import { z } from "zod";

export const spaceInputSchema = z.object({
  title: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500).default(""),
  html: z.string().min(1).max(150000),
});
export const spaceStateSchema = z
  .record(z.string(), z.json())
  .refine(
    (value) => new TextEncoder().encode(JSON.stringify(value)).length <= 100000,
    "Space data is too large.",
  );
export type SpaceInput = z.infer<typeof spaceInputSchema>;
export interface CreativeSpace extends SpaceInput {
  id: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
}
export type SpaceSummary = Omit<CreativeSpace, "html">;
export interface SpaceState {
  id: string;
  revision: number;
  value: z.infer<typeof spaceStateSchema>;
}
