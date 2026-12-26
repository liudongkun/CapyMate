import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { assertSafeWebhookUrl } from "../../../../packages/integrations/src/china-webhook.ts";
import { decryptSecret, encryptSecret } from "../../../../packages/integrations/src/vault.ts";
import { readOrCreate } from "../auth.ts";
import type { Config } from "../config.ts";
import type { Store } from "../db.ts";
import { AppError } from "../errors.ts";
import { domesticLlmPresets, findDomesticLlmPreset } from "../localization/llm-providers.ts";

export interface UserLlmRecord {
  id: "default";
  provider: string;
  model: string;
  baseUrl?: string;
  encryptedApiKey: string;
  keyPreview: string;
  updatedAt: string;
}

export interface UserLlmUsage {
  id: "summary";
  requests: number;
  promptTokens: number;
  completionTokens: number;
  lastModel?: string;
  lastUsedAt?: string;
}

export interface LlmAdapterOverride {
  modelId: string;
  baseURL: string;
  apiKey: string;
}

export interface ResolvedLlmTarget {
  source: "byok" | "server";
  provider: string;
  modelSpec: string;
  override?: LlmAdapterOverride;
}

export interface UserLlmPublicStatus {
  configured: boolean;
  source: "byok" | "server" | "none";
  canUseServerKey: boolean;
  provider: string;
  model: string;
  baseUrl: string;
  keyPreview: string | null;
  updatedAt: string | null;
  presets: Array<{
    id: string;
    displayName: string;
    defaultBaseUrl: string;
    defaultModel: string;
  }>;
}

const KNOWN_BASE_URLS: Record<string, { baseUrl: string; defaultModel: string }> = {
  openai: { baseUrl: "https://api.openai.com/v1", defaultModel: "gpt-4o-mini" },
  ...Object.fromEntries(
    domesticLlmPresets.map((p) => [
      p.id,
      { baseUrl: p.defaultBaseUrl, defaultModel: p.defaultModel },
    ]),
  ),
};

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 8) return "****";
  return `${trimmed.slice(0, 3)}****${trimmed.slice(-4)}`;
}

/** Strict HTTPS + SSRF validation for user-supplied LLM API base URLs. */
export function assertSafeLlmBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = assertSafeWebhookUrl(trimmed, { allowLocalhost: false });
  } catch (err) {
    throw new AppError(err instanceof Error ? err.message : "Invalid API base URL.", 422);
  }
  if (parsed.protocol !== "https:") {
    throw new AppError("Custom LLM base URL must use https://.", 422);
  }
  return trimmed;
}

export function resolveProviderBaseUrl(
  provider: string,
  customBaseUrl?: string,
): {
  providerId: string;
  baseUrl: string;
  defaultModel: string;
} {
  const normalized = provider.trim().toLowerCase();
  const preset = findDomesticLlmPreset(normalized);
  if (preset) {
    return {
      providerId: preset.id,
      baseUrl: customBaseUrl?.trim() ? assertSafeLlmBaseUrl(customBaseUrl) : preset.defaultBaseUrl,
      defaultModel: preset.defaultModel,
    };
  }
  const known = KNOWN_BASE_URLS[normalized];
  if (known) {
    return {
      providerId: normalized,
      baseUrl: customBaseUrl?.trim() ? assertSafeLlmBaseUrl(customBaseUrl) : known.baseUrl,
      defaultModel: known.defaultModel,
    };
  }
  if (normalized === "custom") {
    if (!customBaseUrl?.trim()) {
      throw new AppError("Custom provider requires an HTTPS base URL.", 422);
    }
    return {
      providerId: "custom",
      baseUrl: assertSafeLlmBaseUrl(customBaseUrl),
      defaultModel: "gpt-4o-mini",
    };
  }
  throw new AppError(`Unsupported LLM provider "${provider}".`, 422);
}

/**
 * Per-owner encrypted BYOK (Bring Your Own Key) store and lightweight usage tracker.
 * Option A policy: only admin accounts (and legacy "local-user") may fall back to the
 * server's configured LLM key; regular users must supply their own encrypted API key.
 */
export class UserLlmService {
  private fallbackKeyPromise?: Promise<string>;
  constructor(
    private readonly db: Store,
    private readonly config: Config,
  ) {}

  private async encryptionKey(): Promise<string> {
    if (this.config.encryptionKey) return this.config.encryptionKey;
    this.fallbackKeyPromise ??= (async () => {
      await mkdir(this.config.dataDir, { recursive: true, mode: 0o700 });
      return readOrCreate(join(this.config.dataDir, "llm-vault-key"), () =>
        randomBytes(32).toString("base64"),
      );
    })();
    return this.fallbackKeyPromise;
  }

  async isAdminOwner(owner: string): Promise<boolean> {
    if (owner === "local-user") return true;
    const users = await this.db.list<{ userId: string; role: string; status: string }>(
      "system",
      "users",
    );
    return users.some((u) => u.userId === owner && u.role === "admin" && u.status === "active");
  }

  private presetsPayload() {
    return [
      ...domesticLlmPresets.map((p) => ({
        id: p.id,
        displayName: p.displayName,
        defaultBaseUrl: p.defaultBaseUrl,
        defaultModel: p.defaultModel,
      })),
      {
        id: "openai",
        displayName: "OpenAI",
        defaultBaseUrl: "https://api.openai.com/v1",
        defaultModel: "gpt-4o-mini",
      },
      {
        id: "custom",
        displayName: "Custom (OpenAI-compatible HTTPS)",
        defaultBaseUrl: "",
        defaultModel: "gpt-4o-mini",
      },
    ];
  }

  async status(owner: string): Promise<UserLlmPublicStatus> {
    const [saved, canUseServerKey] = await Promise.all([
      this.db.get<UserLlmRecord>(owner, "llm-settings", "default"),
      this.isAdminOwner(owner),
    ]);
    const hasServerModel = Boolean(this.config.model);
    if (saved) {
      return {
        configured: true,
        source: "byok",
        canUseServerKey,
        provider: saved.provider,
        model: saved.model,
        baseUrl: saved.baseUrl ?? KNOWN_BASE_URLS[saved.provider]?.baseUrl ?? "",
        keyPreview: saved.keyPreview,
        updatedAt: saved.updatedAt,
        presets: this.presetsPayload(),
      };
    }
    return {
      configured: canUseServerKey && hasServerModel,
      source: canUseServerKey && hasServerModel ? "server" : "none",
      canUseServerKey,
      provider: "deepseek",
      model: this.config.model?.split("/")[1] ?? "deepseek-chat",
      baseUrl: "",
      keyPreview: null,
      updatedAt: null,
      presets: this.presetsPayload(),
    };
  }

  async save(
    owner: string,
    input: { provider: string; model?: string; baseUrl?: string; apiKey?: string },
  ): Promise<UserLlmPublicStatus> {
    const { providerId, baseUrl, defaultModel } = resolveProviderBaseUrl(
      input.provider,
      input.baseUrl,
    );
    const model = input.model?.trim() || defaultModel;
    if (model.length > 160) throw new AppError("Model ID is too long.", 422);

    const existing = await this.db.get<UserLlmRecord>(owner, "llm-settings", "default");
    const rawKey = input.apiKey?.trim();
    const encryptedApiKey = rawKey
      ? encryptSecret(rawKey, await this.encryptionKey())
      : existing?.encryptedApiKey;
    const keyPreview = rawKey ? maskApiKey(rawKey) : existing?.keyPreview;
    if (!encryptedApiKey || !keyPreview) {
      throw new AppError("API key is required.", 422);
    }

    const record: UserLlmRecord = {
      id: "default",
      provider: providerId,
      model,
      baseUrl: input.baseUrl?.trim() ? baseUrl : undefined,
      encryptedApiKey,
      keyPreview,
      updatedAt: new Date().toISOString(),
    };
    await this.db.put(owner, "llm-settings", record);
    return this.status(owner);
  }

  async remove(owner: string): Promise<UserLlmPublicStatus> {
    await this.db.remove(owner, "llm-settings", "default");
    return this.status(owner);
  }

  async resolveForOwner(owner: string): Promise<ResolvedLlmTarget | null> {
    const saved = await this.db.get<UserLlmRecord>(owner, "llm-settings", "default");
    if (saved) {
      const encKey = await this.encryptionKey();
      const apiKey = decryptSecret(saved.encryptedApiKey, encKey);
      const { baseUrl } = resolveProviderBaseUrl(saved.provider, saved.baseUrl);
      return {
        source: "byok",
        provider: saved.provider,
        modelSpec: `${saved.provider}/${saved.model}`,
        override: { modelId: saved.model, baseURL: baseUrl, apiKey },
      };
    }
    if ((await this.isAdminOwner(owner)) && this.config.model) {
      const [provider = "openai"] = this.config.model.split(/[/:]/);
      return {
        source: "server",
        provider,
        modelSpec: this.config.model,
      };
    }
    return null;
  }

  async testConnection(
    owner: string,
    input: { provider: string; model?: string; baseUrl?: string; apiKey?: string },
  ): Promise<{
    ok: boolean;
    status: number | string;
    modelsCount: number | null;
    latencyMs: number;
    note?: string;
  }> {
    const { baseUrl } = resolveProviderBaseUrl(input.provider, input.baseUrl);
    let apiKey = input.apiKey?.trim();
    if (!apiKey) {
      const saved = await this.db.get<UserLlmRecord>(owner, "llm-settings", "default");
      if (!saved) throw new AppError("Enter an API key first.", 422);
      apiKey = decryptSecret(saved.encryptedApiKey, await this.encryptionKey());
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    const t0 = Date.now();
    try {
      const res = await fetch(`${baseUrl}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        redirect: "manual",
        signal: controller.signal,
      });
      const latencyMs = Date.now() - t0;
      if (res.ok) {
        const body = (await res.json().catch(() => null)) as { data?: unknown[] } | null;
        return {
          ok: true,
          status: res.status,
          modelsCount: Array.isArray(body?.data) ? body.data.length : null,
          latencyMs,
        };
      }
      if (res.status === 404 || res.status === 405) {
        return {
          ok: true,
          status: res.status,
          modelsCount: null,
          latencyMs,
          note: "Endpoint reached; provider does not expose /models.",
        };
      }
      return { ok: false, status: res.status, modelsCount: null, latencyMs };
    } catch (err) {
      return {
        ok: false,
        status: err instanceof Error ? err.name : "FetchError",
        modelsCount: null,
        latencyMs: Date.now() - t0,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async recordUsage(
    owner: string,
    delta: { promptTokens?: number; completionTokens?: number; model?: string },
  ): Promise<void> {
    const existing = await this.db.get<UserLlmUsage>(owner, "llm-usage", "summary");
    const next: UserLlmUsage = {
      id: "summary",
      requests: (existing?.requests ?? 0) + 1,
      promptTokens:
        (existing?.promptTokens ?? 0) + Math.max(0, Math.round(delta.promptTokens ?? 0)),
      completionTokens:
        (existing?.completionTokens ?? 0) + Math.max(0, Math.round(delta.completionTokens ?? 0)),
      lastModel: delta.model ?? existing?.lastModel,
      lastUsedAt: new Date().toISOString(),
    };
    await this.db.put(owner, "llm-usage", next);
  }

  async getUsage(owner: string): Promise<UserLlmUsage> {
    return (
      (await this.db.get<UserLlmUsage>(owner, "llm-usage", "summary")) ?? {
        id: "summary",
        requests: 0,
        promptTokens: 0,
        completionTokens: 0,
      }
    );
  }
}
