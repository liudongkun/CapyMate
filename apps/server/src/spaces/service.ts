import { randomUUID } from "node:crypto";
import {
  type CreativeSpace,
  type SpaceState,
  spaceInputSchema,
  spaceStateSchema,
} from "../../../../packages/domain/src/spaces.ts";
import type { Store } from "../db.ts";
import { AppError } from "../errors.ts";

export class SpacesService {
  constructor(private readonly db: Store) {}

  async list(owner: string) {
    return (await this.db.list<CreativeSpace>(owner, "creative-spaces"))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map(({ html: _, ...summary }) => summary);
  }

  async get(owner: string, id: string) {
    const space = await this.db.get<CreativeSpace>(owner, "creative-spaces", id);
    if (!space) throw new AppError("Space not found", 404);
    return space;
  }

  async create(owner: string, raw: unknown, id: string = randomUUID()) {
    const input = spaceInputSchema.parse(raw);
    const now = new Date().toISOString();
    await this.db.insertIfAbsent(owner, "creative-spaces", {
      ...input,
      id,
      revision: 1,
      createdAt: now,
      updatedAt: now,
    });
    return this.get(owner, id);
  }

  async update(owner: string, id: string, revision: number, raw: unknown) {
    const input = spaceInputSchema.parse(raw);
    await this.get(owner, id);
    const saved = await this.db.compareAndSwap<CreativeSpace>(
      owner,
      "creative-spaces",
      id,
      { revision },
      { ...input, revision: revision + 1, updatedAt: new Date().toISOString() },
    );
    if (!saved) throw new AppError("This space changed. Reload before saving again.", 409);
    return saved;
  }

  async state(owner: string, id: string): Promise<SpaceState> {
    await this.get(owner, id);
    return (
      (await this.db.get<SpaceState>(owner, "creative-space-data", id)) ?? {
        id,
        revision: 0,
        value: {},
      }
    );
  }

  async saveState(owner: string, id: string, revision: number, raw: unknown) {
    const value = spaceStateSchema.parse(raw);
    await this.get(owner, id);
    await this.db.insertIfAbsent(owner, "creative-space-data", { id, revision: 0, value: {} });
    const saved = await this.db.compareAndSwap<SpaceState>(
      owner,
      "creative-space-data",
      id,
      { revision },
      { value, revision: revision + 1 },
    );
    if (!saved)
      throw new AppError(
        "Space data changed in another window. Reopen the space before continuing.",
        409,
      );
    return saved;
  }
}
