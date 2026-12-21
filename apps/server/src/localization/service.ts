import { createHash } from "node:crypto";
import { z } from "zod";
import type { EmailDraft, Mail } from "../../../../packages/domain/src/index.ts";
import {
  domesticArticleToProactiveEvent,
  domesticMediaPresets,
  fetchDomesticFeed,
} from "../../../../packages/integrations/src/china-feeds.ts";
import {
  ChinaMailClient,
  type ChinaMailConfig,
  type ChinaMailProvider,
  chinaMailConfigSchema,
  chinaMailPresets,
  resolveChinaMailConfig,
} from "../../../../packages/integrations/src/china-mail.ts";
import { decryptSecret, encryptSecret } from "../../../../packages/integrations/src/vault.ts";
import type { AgentService } from "../engine/service.ts";
import { AppError } from "../errors.ts";
import { diffMailEvents } from "../proactive/sensors.ts";
import { domesticLlmStatusList } from "./llm-providers.ts";

interface StoredChinaMailCredential {
  id: string;
  provider: ChinaMailProvider;
  email: string;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  secure: boolean;
  secret: string;
  connectedAt: string;
}

const credentialId = "china-mail";

export const domesticFeedSyncSchema = z.object({
  presetIds: z.array(z.string().min(1).max(80)).max(6).optional(),
  customSources: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(60),
        name: z.string().trim().min(1).max(120),
        url: z.url({ protocol: /^https?$/ }).max(2048),
      }),
    )
    .max(6)
    .optional(),
  limitPerSource: z.number().int().min(1).max(20).default(5),
});

export class LocalizationService {
  constructor(private readonly agent: AgentService) {}

  private vaultKey(): string {
    if (this.agent.config.encryptionKey) return this.agent.config.encryptionKey;
    if (this.agent.config.mode === "live") {
      throw new AppError(
        "TOKEN_ENCRYPTION_KEY (32-byte base64) is required before storing mail credentials in live mode.",
        503,
      );
    }
    // Deterministic 32-byte key derived for local sample mode only.
    return createHash("sha256")
      .update(`openfuse-sample-vault:${this.agent.config.dataDir}`)
      .digest("base64");
  }

  async mailStatus(owner: string) {
    const saved = await this.agent.db.get<StoredChinaMailCredential>(
      owner,
      "credentials",
      credentialId,
    );
    if (!saved) return { connected: false as const };
    return {
      connected: true as const,
      provider: saved.provider,
      email: saved.email,
      imapHost: saved.imapHost,
      imapPort: saved.imapPort,
      smtpHost: saved.smtpHost,
      smtpPort: saved.smtpPort,
      secure: saved.secure,
      connectedAt: saved.connectedAt,
    };
  }

  async providersOverview(owner: string) {
    return {
      llmProviders: domesticLlmStatusList(),
      mailPresets: chinaMailPresets,
      mailConnection: await this.mailStatus(owner),
      mediaPresets: domesticMediaPresets,
    };
  }

  async connectMail(owner: string, raw: ChinaMailConfig) {
    const resolved = resolveChinaMailConfig(chinaMailConfigSchema.parse(raw));
    const secret = encryptSecret(resolved.authCode, this.vaultKey());
    const record: StoredChinaMailCredential = {
      id: credentialId,
      provider: resolved.provider,
      email: resolved.email,
      imapHost: resolved.imapHost,
      imapPort: resolved.imapPort,
      smtpHost: resolved.smtpHost,
      smtpPort: resolved.smtpPort,
      secure: resolved.secure,
      secret,
      connectedAt: new Date().toISOString(),
    };
    await this.agent.db.put(owner, "credentials", record);
    return this.mailStatus(owner);
  }

  async disconnectMail(owner: string) {
    await this.agent.db.remove(owner, "credentials", credentialId);
    return { ok: true };
  }

  private async loadMailClient(owner: string): Promise<{
    client: ChinaMailClient;
    meta: StoredChinaMailCredential;
  }> {
    const saved = await this.agent.db.get<StoredChinaMailCredential>(
      owner,
      "credentials",
      credentialId,
    );
    if (!saved) {
      throw new AppError("Connect a Chinese IMAP/SMTP mailbox first.", 409);
    }
    const authCode = decryptSecret(saved.secret, this.vaultKey());
    const client = new ChinaMailClient({
      provider: saved.provider,
      email: saved.email,
      authCode,
      imapHost: saved.imapHost,
      imapPort: saved.imapPort,
      smtpHost: saved.smtpHost,
      smtpPort: saved.smtpPort,
      secure: saved.secure,
    });
    return { client, meta: saved };
  }

  /**
   * Fetch recent inbox messages via IMAP, persist them under the owner's mail cache,
   * and push newly discovered messages directly into the Proactive Agent Loop.
   */
  async syncMail(owner: string, limit = 20, now = Date.now()) {
    const { client, meta } = await this.loadMailClient(owner);
    const fetched = await client.fetchInbox(limit);
    const existingIds = new Set((await this.agent.db.list<Mail>(owner, "mail")).map((m) => m.id));
    for (const mail of fetched) {
      await this.agent.db.put(owner, "mail", {
        ...mail,
        connectionId: `china-mail:${meta.provider}`,
      });
    }
    const { events } = diffMailEvents([...existingIds], fetched, now);
    const dispatches = await this.agent.proactive.ingestEvents(owner, events, now);
    return {
      provider: meta.provider,
      email: meta.email,
      fetchedCount: fetched.length,
      newEventsCount: events.length,
      dispatches,
    };
  }

  /**
   * Send an email via configured SMTP only after explicit T3 approval gate.
   * Exposed as an internal execution helper; direct HTTP send without ActionProposal is forbidden.
   */
  async sendApprovedMail(owner: string, draft: EmailDraft): Promise<string> {
    const { client, meta } = await this.loadMailClient(owner);
    const receipt = await client.sendEmail(draft);
    await this.agent.db.put(owner, "mail", {
      id: receipt.id,
      threadId: draft.threadId ?? receipt.id,
      sender: "You",
      from: meta.email,
      to: draft.to,
      subject: draft.subject,
      body: draft.body,
      date: new Date().toISOString(),
      unread: false,
      label: `Sent · ${meta.provider}`,
      attachments: draft.attachmentIds,
    });
    return `ChinaMail SMTP (${meta.provider}) sent · ${receipt.id}`;
  }

  /**
   * Fetch selected domestic RSS/Atom sources and feed articles into the Proactive Agent Loop
   * for memory-driven personalization and noise filtering.
   */
  async syncDomesticFeeds(
    owner: string,
    raw: z.input<typeof domesticFeedSyncSchema>,
    options: { fetchImpl?: typeof fetch; allowPrivateUrl?: boolean; now?: number } = {},
  ) {
    const input = domesticFeedSyncSchema.parse(raw);
    const sources: Array<{ id: string; name: string; url: string }> = [];
    for (const presetId of input.presetIds ?? []) {
      const preset = domesticMediaPresets.find((p) => p.id === presetId);
      if (!preset) throw new AppError(`Unknown domestic media preset "${presetId}"`, 422);
      sources.push(preset);
    }
    for (const custom of input.customSources ?? []) {
      sources.push(custom);
    }
    if (!sources.length) {
      throw new AppError(
        "Select at least one domestic media preset or custom RSS/Atom source.",
        422,
      );
    }

    const fetchedArticles = [];
    const errors: Array<{ sourceId: string; error: string }> = [];
    for (const source of sources) {
      try {
        const items = await fetchDomesticFeed(source, {
          limit: input.limitPerSource,
          fetchImpl: options.fetchImpl,
          allowPrivateUrl: options.allowPrivateUrl,
        });
        fetchedArticles.push(...items);
      } catch (err) {
        errors.push({
          sourceId: source.id,
          error: err instanceof Error ? err.message : "Feed fetch failed",
        });
      }
    }

    const events = fetchedArticles.map(domesticArticleToProactiveEvent);
    const dispatches = await this.agent.proactive.pushEvents(owner, events, options.now);
    return {
      sourcesChecked: sources.length,
      articlesFetched: fetchedArticles.length,
      dispatches,
      errors,
    };
  }
}
