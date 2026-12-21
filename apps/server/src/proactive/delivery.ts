import { createHash, randomUUID } from "node:crypto";
import { localDateTime } from "../../../../packages/domain/src/date-time.ts";
import {
  type ProactiveChannelInput,
  type ProactiveChannelSummary,
  type ProactiveDecisionLevel,
  type ProactiveDeliveryRecord,
  type ProactiveMinLevel,
  type ProactiveQuietHours,
  type ProactiveWebhookProvider,
  proactiveChannelInputSchema,
} from "../../../../packages/domain/src/proactive.ts";
import {
  assertSafeWebhookUrl,
  maskWebhookUrl,
  type ProactiveWebhookMessage,
  sendProactiveWebhook,
} from "../../../../packages/integrations/src/china-webhook.ts";
import { decryptSecret, encryptSecret } from "../../../../packages/integrations/src/vault.ts";
import type { Config } from "../config.ts";
import type { Store } from "../db.ts";
import { AppError } from "../errors.ts";

interface StoredProactiveChannel {
  id: string;
  name: string;
  provider: ProactiveWebhookProvider;
  webhookUrl: string;
  encryptedSecret?: string;
  enabled: boolean;
  minLevel: ProactiveMinLevel;
  quietHours?: ProactiveQuietHours;
  createdAt: string;
  updatedAt: string;
}

const channelCollection = "proactive-channels";
const deliveryCollection = "proactive-deliveries";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

const levelRank: Record<ProactiveDecisionLevel, number> = {
  ignore: 0,
  digest: 1,
  notify: 2,
  act_plan: 3,
};

/** Pure helper determining whether `nowMs` falls inside configured local quiet hours. */
export function isInsideQuietHours(nowMs: number, quietHours?: ProactiveQuietHours): boolean {
  if (!quietHours?.enabled) return false;
  let localHour: number;
  try {
    const shown = localDateTime(new Date(nowMs).toISOString(), quietHours.timeZone);
    localHour = Number(shown.time.slice(0, 2));
  } catch {
    localHour = new Date(nowMs).getUTCHours();
  }
  const { startHour, endHour } = quietHours;
  if (startHour === endHour) return false;
  if (startHour < endHour) {
    return localHour >= startHour && localHour < endHour;
  }
  // Overnight window, e.g. 23:00 -> 08:00
  return localHour >= startHour || localHour < endHour;
}

export class ProactiveDeliveryService {
  private readonly fetchFn?: typeof fetch;
  private readonly allowLocalhost: boolean;

  constructor(
    private readonly db: Store,
    private readonly config: Config,
    options: { fetchFn?: typeof fetch; allowLocalhost?: boolean } = {},
  ) {
    this.fetchFn = options.fetchFn;
    this.allowLocalhost = options.allowLocalhost ?? config.mode === "sample";
  }

  private vaultKey(): string {
    if (this.config.encryptionKey) return this.config.encryptionKey;
    if (this.config.mode === "live") {
      throw new AppError(
        "TOKEN_ENCRYPTION_KEY (32-byte base64) is required before storing webhook secrets in live mode.",
        503,
      );
    }
    return createHash("sha256")
      .update(`openfuse-sample-vault:${this.config.dataDir}`)
      .digest("base64");
  }

  private summarize(channel: StoredProactiveChannel): ProactiveChannelSummary {
    const { host, masked } = maskWebhookUrl(channel.webhookUrl);
    return {
      id: channel.id,
      name: channel.name,
      provider: channel.provider,
      webhookHost: host,
      webhookUrlMasked: masked,
      hasSecret: Boolean(channel.encryptedSecret),
      enabled: channel.enabled,
      minLevel: channel.minLevel,
      ...(channel.quietHours ? { quietHours: channel.quietHours } : {}),
      createdAt: channel.createdAt,
      updatedAt: channel.updatedAt,
    };
  }

  async listChannels(owner: string): Promise<{
    channels: ProactiveChannelSummary[];
    recentDeliveries: ProactiveDeliveryRecord[];
  }> {
    const [channels, deliveries] = await Promise.all([
      this.db.list<StoredProactiveChannel>(owner, channelCollection),
      this.db.list<ProactiveDeliveryRecord>(owner, deliveryCollection),
    ]);
    return {
      channels: channels.map((c) => this.summarize(c)),
      recentDeliveries: deliveries.sort((a, b) => b.sentAt.localeCompare(a.sentAt)).slice(0, 30),
    };
  }

  async upsertChannel(
    owner: string,
    raw: ProactiveChannelInput,
    now = Date.now(),
  ): Promise<ProactiveChannelSummary> {
    const input = proactiveChannelInputSchema.parse(raw);
    try {
      assertSafeWebhookUrl(input.webhookUrl, { allowLocalhost: this.allowLocalhost });
    } catch (error) {
      throw new AppError(error instanceof Error ? error.message : "Invalid webhook URL", 422);
    }
    if (input.quietHours) {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: input.quietHours.timeZone });
      } catch {
        throw new AppError(`Invalid quietHours timeZone "${input.quietHours.timeZone}"`, 422);
      }
    }

    const id = input.id ?? `ch-${randomUUID().slice(0, 12)}`;
    const existing = await this.db.get<StoredProactiveChannel>(owner, channelCollection, id);
    const isoNow = new Date(now).toISOString();
    const encryptedSecret =
      input.secret !== undefined
        ? input.secret.length > 0
          ? encryptSecret(input.secret, this.vaultKey())
          : undefined
        : existing?.encryptedSecret;

    const record: StoredProactiveChannel = {
      id,
      name: input.name,
      provider: input.provider,
      webhookUrl: input.webhookUrl,
      ...(encryptedSecret ? { encryptedSecret } : {}),
      enabled: input.enabled,
      minLevel: input.minLevel,
      ...(input.quietHours ? { quietHours: input.quietHours } : {}),
      createdAt: existing?.createdAt ?? isoNow,
      updatedAt: isoNow,
    };
    await this.db.put(owner, channelCollection, record);
    return this.summarize(record);
  }

  async removeChannel(owner: string, id: string): Promise<{ ok: true }> {
    const existed = await this.db.take(owner, channelCollection, id);
    if (!existed) throw new AppError("Proactive channel not found", 404);
    return { ok: true };
  }

  /**
   * Deliver a proactive notification/action/digest to all enabled owner channels.
   * Deduplicated per (channelId, dedupSeed), quiet-hour aware, and strictly fault-isolated.
   */
  async deliver(
    owner: string,
    message: ProactiveWebhookMessage,
    dedupSeed: string,
    now = Date.now(),
  ): Promise<ProactiveDeliveryRecord[]> {
    if (message.decision === "ignore") return [];
    const channels = (await this.db.list<StoredProactiveChannel>(owner, channelCollection)).filter(
      (c) => c.enabled,
    );
    if (!channels.length) return [];

    const records: ProactiveDeliveryRecord[] = [];
    const sentAt = new Date(now).toISOString();

    for (const channel of channels) {
      const dedupKey = hash(`${channel.id}:${dedupSeed}`);
      const existing = await this.db.get<ProactiveDeliveryRecord>(
        owner,
        deliveryCollection,
        dedupKey,
      );
      if (existing) {
        records.push(existing);
        continue;
      }

      if (levelRank[message.decision] < levelRank[channel.minLevel]) {
        const skipped: ProactiveDeliveryRecord = {
          id: dedupKey,
          dedupKey,
          channelId: channel.id,
          channelName: channel.name,
          provider: channel.provider,
          title: message.title,
          decision: message.decision,
          importance: message.importance,
          status: "skipped_level",
          sentAt,
        };
        await this.db.insertIfAbsent(owner, deliveryCollection, skipped);
        records.push(skipped);
        continue;
      }

      const quiet = isInsideQuietHours(now, channel.quietHours);
      const breakthrough =
        Boolean(channel.quietHours?.allowCriticalBreakthrough ?? true) && message.importance >= 0.9;
      if (quiet && !breakthrough) {
        const suppressed: ProactiveDeliveryRecord = {
          id: dedupKey,
          dedupKey,
          channelId: channel.id,
          channelName: channel.name,
          provider: channel.provider,
          title: message.title,
          decision: message.decision,
          importance: message.importance,
          status: "suppressed_quiet_hours",
          sentAt,
        };
        await this.db.insertIfAbsent(owner, deliveryCollection, suppressed);
        records.push(suppressed);
        continue;
      }

      let secret: string | undefined;
      if (channel.encryptedSecret) {
        try {
          secret = decryptSecret(channel.encryptedSecret, this.vaultKey());
        } catch {
          // Record decryption error without aborting other channels.
          const failed: ProactiveDeliveryRecord = {
            id: dedupKey,
            dedupKey,
            channelId: channel.id,
            channelName: channel.name,
            provider: channel.provider,
            title: message.title,
            decision: message.decision,
            importance: message.importance,
            status: "failed",
            error: "Failed to decrypt channel signing secret",
            sentAt,
          };
          await this.db.insertIfAbsent(owner, deliveryCollection, failed);
          records.push(failed);
          continue;
        }
      }

      const outcome = await sendProactiveWebhook(channel.provider, channel.webhookUrl, message, {
        secret,
        nowMs: now,
        allowLocalhost: this.allowLocalhost,
        fetchFn: this.fetchFn,
      });

      const record: ProactiveDeliveryRecord = {
        id: dedupKey,
        dedupKey,
        channelId: channel.id,
        channelName: channel.name,
        provider: channel.provider,
        title: message.title,
        decision: message.decision,
        importance: message.importance,
        status: outcome.ok ? "sent" : "failed",
        ...(outcome.httpStatus !== undefined ? { httpStatus: outcome.httpStatus } : {}),
        ...(outcome.error ? { error: outcome.error } : {}),
        sentAt,
      };
      await this.db.insertIfAbsent(owner, deliveryCollection, record);
      records.push(record);
    }

    return records;
  }

  /** Send a synthetic test notification to one specific channel (bypasses quiet hours & dedup). */
  async testChannel(owner: string, id: string, now = Date.now()): Promise<ProactiveDeliveryRecord> {
    const channel = await this.db.get<StoredProactiveChannel>(owner, channelCollection, id);
    if (!channel) throw new AppError("Proactive channel not found", 404);
    const secret = channel.encryptedSecret
      ? decryptSecret(channel.encryptedSecret, this.vaultKey())
      : undefined;
    const message: ProactiveWebhookMessage = {
      title: "通道连通性测试",
      summary: "OpenFuse Personal Agent 主动推送通道已连通，后续高优事件与待确认提案将实时触达。",
      decision: "notify",
      importance: 0.75,
      source: "system",
      reasons: ["手动触发通道连通性测试"],
    };
    const outcome = await sendProactiveWebhook(channel.provider, channel.webhookUrl, message, {
      secret,
      nowMs: now,
      allowLocalhost: this.allowLocalhost,
      fetchFn: this.fetchFn,
    });
    const dedupKey = hash(`test:${channel.id}:${now}`);
    const record: ProactiveDeliveryRecord = {
      id: dedupKey,
      dedupKey,
      channelId: channel.id,
      channelName: channel.name,
      provider: channel.provider,
      title: message.title,
      decision: message.decision,
      importance: message.importance,
      status: outcome.ok ? "sent" : "failed",
      ...(outcome.httpStatus !== undefined ? { httpStatus: outcome.httpStatus } : {}),
      ...(outcome.error ? { error: outcome.error } : {}),
      sentAt: new Date(now).toISOString(),
    };
    await this.db.put(owner, deliveryCollection, record);
    return record;
  }
}
