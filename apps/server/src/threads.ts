import { randomUUID } from "node:crypto";
import type {
  ChatThreadRecord,
  ChatThreadSummary,
  Message,
} from "../../../packages/domain/src/chat.ts";
import type { Store } from "./db.ts";
import { AppError } from "./errors.ts";

const threadsCollection = "chat-threads";
const settingsCollection = "conversation-settings";

function toSummary(record: ChatThreadRecord): ChatThreadSummary {
  return {
    id: record.id,
    name: record.name,
    archived: Boolean(record.archived),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    messageCount: record.messages.length,
  };
}

function autoTitleFromMessages(messages: readonly Message[]): string {
  const firstUser = messages.find((m) => m.role === "user");
  if (!firstUser || typeof firstUser.content !== "string") return "New conversation";
  const cleaned = firstUser.content.replace(/\s+/g, " ").trim();
  if (!cleaned) return "New conversation";
  return cleaned.length > 42 ? `${cleaned.slice(0, 42)}…` : cleaned;
}

/**
 * Self-hosted multi-thread persistence backed directly by OpenFuse's PGlite / PostgreSQL store.
 * Completely replaces CopilotKit Intelligence cloud thread storage with full owner isolation.
 */
export class ThreadService {
  constructor(private readonly db: Store) {}

  /** Return or provision the owner's durable main conversation thread locally. */
  async ensureMainThread(owner: string): Promise<{ threadId: string; existing: boolean }> {
    const candidateId = randomUUID();
    await this.db.insertIfAbsent(owner, settingsCollection, {
      id: "main",
      threadId: candidateId,
      existing: true,
    });
    const main = await this.db.get<{ threadId: string }>(owner, settingsCollection, "main");
    if (!main) throw new AppError("Main conversation could not be initialized", 503);

    const now = new Date().toISOString();
    // Migrate legacy single-thread conversation if present on first boot.
    const existingThread = await this.db.get<ChatThreadRecord>(
      owner,
      threadsCollection,
      main.threadId,
    );
    if (!existingThread) {
      const legacy = await this.db.get<{ messages?: Message[] }>(owner, "conversations", "default");
      const initialMessages = Array.isArray(legacy?.messages) ? legacy.messages : [];
      await this.db.insertIfAbsent(owner, threadsCollection, {
        id: main.threadId,
        name: "Main chat",
        archived: false,
        createdAt: now,
        updatedAt: now,
        messages: initialMessages,
        messageCount: initialMessages.length,
      });
    }
    return { threadId: main.threadId, existing: true };
  }

  async list(
    owner: string,
    options: { includeArchived?: boolean; limit?: number } = {},
  ): Promise<ChatThreadSummary[]> {
    const rows = await this.db.list<ChatThreadRecord>(owner, threadsCollection);
    const limit = Math.min(200, Math.max(1, options.limit ?? 50));
    return rows
      .filter((row) => options.includeArchived || !row.archived)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, limit)
      .map(toSummary);
  }

  async get(owner: string, threadId: string): Promise<ChatThreadRecord | null> {
    return this.db.get<ChatThreadRecord>(owner, threadsCollection, threadId);
  }

  async getOrCreate(owner: string, threadId: string, name?: string): Promise<ChatThreadRecord> {
    const existing = await this.get(owner, threadId);
    if (existing) return existing;
    const now = new Date().toISOString();
    const created: ChatThreadRecord = {
      id: threadId,
      name: name?.trim() || "New conversation",
      archived: false,
      createdAt: now,
      updatedAt: now,
      messages: [],
      messageCount: 0,
    };
    await this.db.insertIfAbsent(owner, threadsCollection, created);
    return (await this.get(owner, threadId)) ?? created;
  }

  async saveMessages(
    owner: string,
    threadId: string,
    messages: Message[],
    options: { autoTitle?: boolean } = {},
  ): Promise<ChatThreadSummary> {
    const current = await this.getOrCreate(owner, threadId);
    const shouldAutoTitle =
      options.autoTitle !== false &&
      (current.name === "New conversation" || current.name === "Untitled conversation") &&
      messages.some((m) => m.role === "user");
    const next: ChatThreadRecord = {
      ...current,
      name: shouldAutoTitle ? autoTitleFromMessages(messages) : current.name,
      messages: messages.slice(-1000),
      messageCount: Math.min(messages.length, 1000),
      updatedAt: new Date().toISOString(),
    };
    await this.db.put(owner, threadsCollection, next);
    return toSummary(next);
  }

  async update(
    owner: string,
    threadId: string,
    updates: { name?: string; archived?: boolean },
  ): Promise<ChatThreadSummary> {
    const existing = await this.get(owner, threadId);
    if (!existing) throw new AppError("Conversation not found", 404);
    const next: ChatThreadRecord = {
      ...existing,
      ...(updates.name !== undefined ? { name: updates.name } : {}),
      ...(updates.archived !== undefined ? { archived: updates.archived } : {}),
      updatedAt: new Date().toISOString(),
    };
    await this.db.put(owner, threadsCollection, next);
    return toSummary(next);
  }

  async appendToMainChat(
    owner: string,
    message: { id: string; content: string; createdAt?: string; name?: string },
  ): Promise<{ appended: boolean; threadId: string }> {
    const main = await this.ensureMainThread(owner);
    const current = await this.getOrCreate(owner, main.threadId, "Main chat");
    if (current.messages.some((m) => m.id === message.id)) {
      return { appended: false, threadId: main.threadId };
    }
    const createdAt = message.createdAt ?? new Date().toISOString();
    const entry: Message = {
      id: message.id,
      role: "assistant",
      content: message.content,
      name: message.name ?? "proactive",
      createdAt,
    };
    const nextMessages = [...current.messages, entry].slice(-1000);
    await this.db.put(owner, threadsCollection, {
      ...current,
      messages: nextMessages,
      messageCount: nextMessages.length,
      updatedAt: createdAt,
    });
    return { appended: true, threadId: main.threadId };
  }

  async remove(owner: string, threadId: string): Promise<void> {
    const existing = await this.get(owner, threadId);
    if (!existing) throw new AppError("Conversation not found", 404);
    await this.db.remove(owner, threadsCollection, threadId);
  }
}
