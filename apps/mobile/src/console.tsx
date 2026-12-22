import {
  Bell,
  BookOpen,
  Brain,
  FlaskConical,
  Globe2,
  Play,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
} from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { PermissionTier, ToolPolicyEntry } from "../../../packages/domain/src/governance";
import type { MemoryContextBundle, NormalizedMemory } from "../../../packages/domain/src/memory";
import type {
  ProactiveChannelSummary,
  ProactiveDecisionLevel,
  ProactiveDeliveryRecord,
  ProactiveDispatchRecord,
  ProactiveMinLevel,
  ProactiveWebhookProvider,
} from "../../../packages/domain/src/proactive";
import { useAgentWorkspace } from "./agent-workspace";
import { EvalLabPanel } from "./eval-lab";
import { t, useLanguage } from "./i18n";
import {
  Button,
  Card,
  CheckRow,
  Chip,
  colors,
  Empty,
  ErrorNotice,
  Field,
  SectionHeading,
  s,
} from "./ui";
import { WikiPanel } from "./wiki-panel";
import { useWorkspace } from "./workspace";

type ConsoleTab = "evals" | "memory" | "wiki" | "proactive" | "governance" | "localization";

interface ProactiveStatusResponse {
  enabled: boolean;
  intervalMinutes: number;
  lastRunAt?: string;
  nextRunAt?: string | null;
  taskStatus: string | null;
  digestQueueCount: number;
  stats: {
    totalDispatches: number;
    byDecision: Record<ProactiveDecisionLevel, number>;
  };
  recentDispatches: ProactiveDispatchRecord[];
  channels: ProactiveChannelSummary[];
  recentDeliveries: ProactiveDeliveryRecord[];
}

interface GovernancePolicyResponse {
  total: number;
  byTier: Record<PermissionTier, string[]>;
  entries: ToolPolicyEntry[];
}

interface LocalizationProvidersResponse {
  llmProviders: Array<{
    id: string;
    name: string;
    defaultModel: string;
    envKey: string;
    configured: boolean;
    active: boolean;
  }>;
  mailPresets: Array<{
    id: string;
    name: string;
    imapHost: string;
    smtpHost: string;
  }>;
  mailConnection:
    | { connected: false }
    | {
        connected: true;
        provider: string;
        email: string;
        imapHost: string;
        smtpHost: string;
      };
  mediaPresets: Array<{
    id: string;
    name: string;
    category: string;
    url: string;
    description: string;
  }>;
}

const layerTints: Record<string, string> = {
  profile: colors.sky,
  episodic: colors.lavender,
  task_state: colors.orange,
};

const tierTints: Record<PermissionTier, string> = {
  read_only: colors.green,
  local_write: colors.sky,
  external_write: colors.orange,
  destructive: "#FBEFED",
};

const decisionTints: Record<ProactiveDecisionLevel, string> = {
  act_plan: colors.orange,
  notify: colors.sky,
  digest: colors.lavender,
  ignore: "#F1F2F3",
};

function shortTime(iso?: string | null): string {
  if (!iso) return "—";
  return iso.replace("T", " ").slice(0, 16);
}

export function ControlConsoleScreen() {
  useLanguage();
  const { api, workspace, refresh: refreshWorkspace, notify } = useWorkspace();
  const { refresh: refreshAgent } = useAgentWorkspace();
  const [tab, setTab] = useState<ConsoleTab>("evals");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // Memory & Context state
  const [memories, setMemories] = useState<NormalizedMemory[]>([]);
  const [includeSuperseded, setIncludeSuperseded] = useState(true);
  const [contextQuery, setContextQuery] = useState("星河科技一面提前多久提醒？");
  const [contextBundle, setContextBundle] = useState<MemoryContextBundle | null>(null);
  const [newMemoryText, setNewMemoryText] = useState("");

  // Proactive & Webhook state
  const [proactive, setProactive] = useState<ProactiveStatusResponse | null>(null);
  const [channelName, setChannelName] = useState("");
  const [channelProvider, setChannelProvider] = useState<ProactiveWebhookProvider>("feishu");
  const [channelUrl, setChannelUrl] = useState("");
  const [channelSecret, setChannelSecret] = useState("");
  const [channelMinLevel, setChannelMinLevel] = useState<ProactiveMinLevel>("notify");
  const [quietEnabled, setQuietEnabled] = useState(true);

  // Governance state
  const [policy, setPolicy] = useState<GovernancePolicyResponse | null>(null);

  // Localization state
  const [loc, setLoc] = useState<LocalizationProvidersResponse | null>(null);
  const [mailProvider, setMailProvider] = useState("163");
  const [mailAddress, setMailAddress] = useState("");
  const [mailAuthCode, setMailAuthCode] = useState("");

  const loadTab = useCallback(
    async (target: ConsoleTab) => {
      setError("");
      try {
        if (target === "memory") {
          const [list, ctx] = await Promise.all([
            api.request<NormalizedMemory[]>(
              `/api/agent/memories?includeSuperseded=${includeSuperseded ? "true" : "false"}`,
            ),
            api.request<MemoryContextBundle>(
              `/api/agent/memories/context?q=${encodeURIComponent(contextQuery)}&maxTokens=800`,
            ),
          ]);
          setMemories(list);
          setContextBundle(ctx);
        } else if (target === "proactive") {
          const status = await api.request<ProactiveStatusResponse>("/api/proactive/status");
          setProactive(status);
        } else if (target === "governance") {
          const [pol] = await Promise.all([
            api.request<GovernancePolicyResponse>("/api/governance/policy"),
            refreshWorkspace(),
          ]);
          setPolicy(pol);
        } else if (target === "localization") {
          const overview = await api.request<LocalizationProvidersResponse>(
            "/api/localization/providers",
          );
          setLoc(overview);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [api, contextQuery, includeSuperseded, refreshWorkspace],
  );

  useEffect(() => {
    void loadTab(tab);
  }, [tab, loadTab]);

  async function runAction(fn: () => Promise<void>, successMessage?: string) {
    setBusy(true);
    setError("");
    try {
      await fn();
      await loadTab(tab);
      if (successMessage) notify(t(successMessage));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const tabs: Array<{ id: ConsoleTab; label: string; icon: typeof Brain }> = [
    { id: "evals", label: "Eval Lab", icon: FlaskConical },
    { id: "memory", label: "Memory & Context", icon: Brain },
    { id: "wiki", label: "Knowledge Wiki", icon: BookOpen },
    { id: "proactive", label: "Proactive & Push", icon: Bell },
    { id: "governance", label: "Governance", icon: ShieldCheck },
    { id: "localization", label: "Localization", icon: Globe2 },
  ];

  const activeCount = memories.filter((m) => m.status === "active").length;
  const supersededCount = memories.filter((m) => m.status !== "active").length;

  return (
    <View style={{ gap: 18 }}>
      <Text style={s.muted}>
        {t("Inspect layered memory, proactive dispatch, webhook channels, and tool governance.")}
      </Text>

      <View style={[s.row, { gap: 8, flexWrap: "wrap" }]}>
        {tabs.map((item) => {
          const active = tab === item.id;
          return (
            <Pressable
              key={item.id}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => setTab(item.id)}
              style={[
                s.button,
                active ? s.primary : s.secondary,
                { minHeight: 38, paddingHorizontal: 14 },
              ]}
            >
              <item.icon size={15} color={colors.text} />
              <Text style={s.buttonText}>{t(item.label)}</Text>
            </Pressable>
          );
        })}
        <Button small icon={RefreshCw} busy={busy} onPress={() => void loadTab(tab)}>
          {t("Refresh")}
        </Button>
      </View>

      <ErrorNotice error={error} />

      {tab === "evals" && <EvalLabPanel />}

      {tab === "wiki" && <WikiPanel />}

      {tab === "memory" && (
        <View style={{ gap: 16 }}>
          <Card style={{ gap: 12 }}>
            <SectionHeading title={t("Context budget simulator")} />
            <Text style={s.muted}>
              {t("Preview token budgeting, time decay, and hybrid memory recall for any query.")}
            </Text>
            <Field
              label={t("Recall query")}
              value={contextQuery}
              onChangeText={setContextQuery}
              placeholder={t("Ask how your preferences affect a task")}
            />
            <Button primary small busy={busy} onPress={() => void runAction(async () => undefined)}>
              {t("Preview context")}
            </Button>
            {contextBundle && (
              <View
                style={{ gap: 8, backgroundColor: colors.canvas, padding: 14, borderRadius: 16 }}
              >
                <View style={[s.row, { gap: 8, flexWrap: "wrap" }]}>
                  <Chip tint={colors.sky}>
                    {t("Tokens: {0} / {1}", {
                      0: contextBundle.trace.usedTokens,
                      1: contextBundle.trace.maxTokens,
                    })}
                  </Chip>
                  <Chip tint={colors.green}>
                    {t("Selected: {0}", { 0: contextBundle.trace.includedCount })}
                  </Chip>
                  <Chip tint={colors.lavender}>
                    {t("Superseded filtered: {0}", {
                      0: contextBundle.trace.supersededSkipped,
                    })}
                  </Chip>
                </View>
                <Text selectable style={s.small}>
                  {contextBundle.promptBlock || t("No memories recalled for this query.")}
                </Text>
              </View>
            )}
          </Card>

          <Card style={{ gap: 12 }}>
            <View style={s.between}>
              <SectionHeading title={t("Layered memories")} />
              <View style={[s.row, { gap: 6 }]}>
                <Chip tint={colors.green}>{t("Active: {0}", { 0: activeCount })}</Chip>
                <Chip tint={colors.lavender}>{t("History: {0}", { 0: supersededCount })}</Chip>
              </View>
            </View>
            <CheckRow
              label={t("Show superseded history")}
              checked={includeSuperseded}
              onPress={() => setIncludeSuperseded(!includeSuperseded)}
            />
            <Field
              label={t("Add preference or fact")}
              value={newMemoryText}
              onChangeText={setNewMemoryText}
              placeholder={t("For example: Remind me 2 hours before all interviews")}
            />
            <Button
              small
              primary
              busy={busy}
              disabled={!newMemoryText.trim()}
              onPress={() =>
                void runAction(async () => {
                  await api.request("/api/agent/memories", {
                    text: newMemoryText.trim(),
                    source: "Control Console",
                  });
                  setNewMemoryText("");
                  await refreshAgent();
                }, "Memory saved and reconciled.")
              }
            >
              {t("Save memory")}
            </Button>

            {memories.length === 0 ? (
              <Empty
                icon={Brain}
                title={t("No memories saved yet")}
                detail={t("Preferences from chat and manual entries appear here by layer.")}
              />
            ) : (
              memories.map((item) => (
                <View
                  key={item.id}
                  style={{
                    gap: 6,
                    paddingTop: 12,
                    borderTopWidth: 1,
                    borderTopColor: colors.line,
                  }}
                >
                  <View style={[s.row, { gap: 6, flexWrap: "wrap" }]}>
                    <Chip tint={layerTints[item.layer] ?? colors.sky}>{item.layer}</Chip>
                    <Chip>{item.scope}</Chip>
                    <Chip tint={item.status === "active" ? colors.green : "#F1F2F3"}>
                      {item.status}
                    </Chip>
                    {item.preference && (
                      <Chip tint={colors.blue}>
                        {`${item.preference.key}=${String(item.preference.value)}`}
                      </Chip>
                    )}
                  </View>
                  <Text style={s.text}>{item.text}</Text>
                  <View style={s.between}>
                    <Text style={s.small}>{`${item.source} · ${shortTime(item.updatedAt)}`}</Text>
                    <Button
                      small
                      danger
                      icon={Trash2}
                      busy={busy}
                      onPress={() =>
                        void runAction(async () => {
                          await api.request(`/api/agent/memories/${item.id}/forget`, {});
                          await refreshAgent();
                        }, "Memory forgotten.")
                      }
                    >
                      {t("Forget")}
                    </Button>
                  </View>
                </View>
              ))
            )}
          </Card>
        </View>
      )}

      {tab === "proactive" && (
        <View style={{ gap: 16 }}>
          <Card style={{ gap: 12 }}>
            <View style={s.between}>
              <SectionHeading title={t("Proactive sensing loop")} />
              <Chip tint={proactive?.enabled ? colors.green : "#F1F2F3"}>
                {t(proactive?.enabled ? "Schedule active" : "Schedule paused")}
              </Chip>
            </View>
            {proactive && (
              <View style={[s.row, { gap: 8, flexWrap: "wrap" }]}>
                <Chip tint={colors.orange}>
                  {t("Act plan: {0}", { 0: proactive.stats.byDecision.act_plan })}
                </Chip>
                <Chip tint={colors.sky}>
                  {t("Notify: {0}", { 0: proactive.stats.byDecision.notify })}
                </Chip>
                <Chip tint={colors.lavender}>
                  {t("Digest: {0}", { 0: proactive.stats.byDecision.digest })}
                </Chip>
                <Chip>{t("Ignored: {0}", { 0: proactive.stats.byDecision.ignore })}</Chip>
              </View>
            )}
            <Text style={s.small}>
              {t("Last poll: {0} · Queued digest items: {1}", {
                0: shortTime(proactive?.lastRunAt),
                1: proactive?.digestQueueCount ?? 0,
              })}
            </Text>
            <View style={[s.row, { gap: 8, flexWrap: "wrap" }]}>
              <Button
                small
                primary
                icon={Play}
                busy={busy}
                onPress={() =>
                  void runAction(async () => {
                    await api.request("/api/proactive/poll", {});
                  }, "Proactive sensing poll completed.")
                }
              >
                {t("Poll now")}
              </Button>
              <Button
                small
                busy={busy}
                onPress={() =>
                  void runAction(
                    async () => {
                      await api.request("/api/proactive/schedule", {
                        enabled: !proactive?.enabled,
                        intervalMinutes: proactive?.intervalMinutes ?? 5,
                      });
                    },
                    proactive?.enabled ? "Schedule paused." : "Schedule enabled.",
                  )
                }
              >
                {t(proactive?.enabled ? "Pause schedule" : "Enable schedule")}
              </Button>
              <Button
                small
                busy={busy}
                disabled={!proactive?.digestQueueCount}
                onPress={() =>
                  void runAction(async () => {
                    await api.request("/api/proactive/digest/flush", {});
                  }, "Digest flushed.")
                }
              >
                {t("Flush digest")}
              </Button>
            </View>
          </Card>

          <Card style={{ gap: 12 }}>
            <SectionHeading title={t("Webhook push channels")} />
            <Text style={s.muted}>
              {t("Deliver high-priority alerts to Feishu, WeCom, DingTalk, or custom webhooks.")}
            </Text>
            <View style={[s.row, { gap: 8, flexWrap: "wrap" }]}>
              {(["feishu", "wecom", "dingtalk", "generic"] as const).map((provider) => (
                <Button
                  key={provider}
                  small
                  primary={channelProvider === provider}
                  onPress={() => setChannelProvider(provider)}
                >
                  {provider}
                </Button>
              ))}
            </View>
            <Field
              label={t("Channel name")}
              value={channelName}
              onChangeText={setChannelName}
              placeholder={t("Personal Feishu bot")}
            />
            <Field
              label={t("Webhook URL")}
              value={channelUrl}
              onChangeText={setChannelUrl}
              autoCapitalize="none"
              placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..."
            />
            <Field
              label={t("Signing secret (optional)")}
              value={channelSecret}
              onChangeText={setChannelSecret}
              secureTextEntry
              autoCapitalize="none"
              placeholder={t("Encrypted at rest with AES-256-GCM")}
            />
            <View style={[s.row, { gap: 8, flexWrap: "wrap" }]}>
              {(["act_plan", "notify", "digest"] as const).map((level) => (
                <Button
                  key={level}
                  small
                  primary={channelMinLevel === level}
                  onPress={() => setChannelMinLevel(level)}
                >
                  {level}
                </Button>
              ))}
            </View>
            <CheckRow
              label={t("Quiet hours (23:00–08:00, critical conflicts break through)")}
              checked={quietEnabled}
              onPress={() => setQuietEnabled(!quietEnabled)}
            />
            <Button
              primary
              small
              busy={busy}
              disabled={!channelName.trim() || !channelUrl.trim()}
              onPress={() =>
                void runAction(async () => {
                  await api.request("/api/proactive/channels", {
                    name: channelName.trim(),
                    provider: channelProvider,
                    webhookUrl: channelUrl.trim(),
                    ...(channelSecret.trim() ? { secret: channelSecret.trim() } : {}),
                    minLevel: channelMinLevel,
                    quietHours: quietEnabled
                      ? {
                          enabled: true,
                          startHour: 23,
                          endHour: 8,
                          timeZone: "Asia/Shanghai",
                          allowCriticalBreakthrough: true,
                        }
                      : undefined,
                  });
                  setChannelName("");
                  setChannelUrl("");
                  setChannelSecret("");
                }, "Webhook channel saved.")
              }
            >
              {t("Save channel")}
            </Button>

            {proactive?.channels.map((ch) => (
              <View
                key={ch.id}
                style={{
                  gap: 6,
                  paddingTop: 12,
                  borderTopWidth: 1,
                  borderTopColor: colors.line,
                }}
              >
                <View style={s.between}>
                  <Text style={s.heading}>{ch.name}</Text>
                  <View style={[s.row, { gap: 6 }]}>
                    <Chip tint={colors.sky}>{ch.provider}</Chip>
                    <Chip>{ch.minLevel}</Chip>
                    {ch.hasSecret && <Chip tint={colors.green}>{t("Signed")}</Chip>}
                  </View>
                </View>
                <Text selectable style={s.small}>
                  {ch.webhookUrlMasked}
                </Text>
                <View style={[s.row, { gap: 8 }]}>
                  <Button
                    small
                    icon={Send}
                    busy={busy}
                    onPress={() =>
                      void runAction(async () => {
                        await api.request(`/api/proactive/channels/${ch.id}/test`, {});
                      }, "Test push sent.")
                    }
                  >
                    {t("Send test")}
                  </Button>
                  <Button
                    small
                    danger
                    icon={Trash2}
                    busy={busy}
                    onPress={() =>
                      void runAction(async () => {
                        await api.request(`/api/proactive/channels/${ch.id}`, undefined, "DELETE");
                      }, "Channel removed.")
                    }
                  >
                    {t("Remove")}
                  </Button>
                </View>
              </View>
            ))}
          </Card>

          <Card style={{ gap: 10 }}>
            <SectionHeading title={t("Recent proactive dispatches")} />
            {!proactive?.recentDispatches.length ? (
              <Text style={s.muted}>{t("No proactive events recorded yet.")}</Text>
            ) : (
              proactive.recentDispatches.slice(0, 10).map((item) => (
                <View
                  key={item.id}
                  style={{
                    gap: 4,
                    paddingTop: 10,
                    borderTopWidth: 1,
                    borderTopColor: colors.line,
                  }}
                >
                  <View style={[s.row, { gap: 6, flexWrap: "wrap" }]}>
                    <Chip tint={decisionTints[item.triage.decision]}>{item.triage.decision}</Chip>
                    <Chip>{item.event.source}</Chip>
                    <Chip>{`${Math.round(item.triage.importance * 100)}%`}</Chip>
                  </View>
                  <Text style={s.text}>{item.event.title}</Text>
                  <Text style={s.small}>{item.triage.reasons.join(" · ")}</Text>
                </View>
              ))
            )}
          </Card>
        </View>
      )}

      {tab === "governance" && (
        <View style={{ gap: 16 }}>
          <Card style={{ gap: 12 }}>
            <SectionHeading title={t("Tool permission tiers")} />
            <Text style={s.muted}>
              {t("Every tool and external action is governed by four explicit risk tiers.")}
            </Text>
            {policy &&
              (["read_only", "local_write", "external_write", "destructive"] as const).map(
                (tier) => (
                  <View
                    key={tier}
                    style={{
                      gap: 6,
                      paddingTop: 10,
                      borderTopWidth: 1,
                      borderTopColor: colors.line,
                    }}
                  >
                    <View style={s.between}>
                      <Chip tint={tierTints[tier]}>{tier}</Chip>
                      <Text style={s.small}>
                        {t("{0} tools", { 0: policy.byTier[tier].length })}
                      </Text>
                    </View>
                    <Text selectable style={s.small}>
                      {policy.byTier[tier].join(", ")}
                    </Text>
                  </View>
                ),
              )}
          </Card>

          <Card style={{ gap: 12 }}>
            <SectionHeading title={t("Guarded action proposals")} />
            {workspace.actions.length === 0 ? (
              <Text style={s.muted}>{t("No action proposals recorded yet.")}</Text>
            ) : (
              workspace.actions.slice(0, 12).map((act) => (
                <View
                  key={act.id}
                  style={{
                    gap: 6,
                    paddingTop: 10,
                    borderTopWidth: 1,
                    borderTopColor: colors.line,
                  }}
                >
                  <View style={[s.row, { gap: 6, flexWrap: "wrap" }]}>
                    <Chip tint={act.policyTier ? tierTints[act.policyTier] : colors.orange}>
                      {act.policyTier ?? act.kind}
                    </Chip>
                    <Chip>{act.status}</Chip>
                    {act.resourceGuard && (
                      <Chip tint={colors.sky}>
                        {`${act.resourceGuard.kind} v${act.resourceGuard.expectedVersion ?? "?"}`}
                      </Chip>
                    )}
                  </View>
                  <Text style={s.text}>{act.title}</Text>
                  {act.status === "outcome_unknown" && (
                    <Button
                      small
                      primary
                      busy={busy}
                      onPress={() =>
                        void runAction(async () => {
                          await api.request(`/api/actions/${act.id}/reconcile`, {});
                        }, "External reconciliation finished.")
                      }
                    >
                      {t("Reconcile outcome")}
                    </Button>
                  )}
                </View>
              ))
            )}
          </Card>
        </View>
      )}

      {tab === "localization" && (
        <View style={{ gap: 16 }}>
          <Card style={{ gap: 10 }}>
            <SectionHeading title={t("Chinese LLM gateways")} />
            {loc?.llmProviders.map((provider) => (
              <View
                key={provider.id}
                style={[
                  s.between,
                  { paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.line },
                ]}
              >
                <View style={{ gap: 2, flex: 1 }}>
                  <Text style={s.heading}>{provider.name}</Text>
                  <Text style={s.small}>{`${provider.defaultModel} · ${provider.envKey}`}</Text>
                </View>
                <Chip
                  tint={
                    provider.active ? colors.blue : provider.configured ? colors.green : "#F1F2F3"
                  }
                >
                  {t(provider.active ? "Active" : provider.configured ? "Ready" : "Not configured")}
                </Chip>
              </View>
            ))}
          </Card>

          <Card style={{ gap: 12 }}>
            <SectionHeading title={t("Domestic IMAP/SMTP mailbox")} />
            {loc?.mailConnection.connected ? (
              <View style={{ gap: 8 }}>
                <Text style={s.text}>
                  {`${loc.mailConnection.email} (${loc.mailConnection.provider})`}
                </Text>
                <Text style={s.small}>
                  {`IMAP ${loc.mailConnection.imapHost} · SMTP ${loc.mailConnection.smtpHost}`}
                </Text>
                <Button
                  small
                  primary
                  busy={busy}
                  onPress={() =>
                    void runAction(async () => {
                      await api.request("/api/localization/mail/sync", { limit: 15 });
                    }, "Inbox synced into Proactive Loop.")
                  }
                >
                  {t("Sync domestic inbox")}
                </Button>
              </View>
            ) : (
              <View style={{ gap: 10 }}>
                <View style={[s.row, { gap: 8, flexWrap: "wrap" }]}>
                  {(loc?.mailPresets ?? []).map((preset) => (
                    <Button
                      key={preset.id}
                      small
                      primary={mailProvider === preset.id}
                      onPress={() => setMailProvider(preset.id)}
                    >
                      {preset.name}
                    </Button>
                  ))}
                </View>
                <Field
                  label={t("Email address")}
                  value={mailAddress}
                  onChangeText={setMailAddress}
                  autoCapitalize="none"
                  placeholder="name@163.com"
                />
                <Field
                  label={t("IMAP/SMTP authorization code")}
                  value={mailAuthCode}
                  onChangeText={setMailAuthCode}
                  secureTextEntry
                  autoCapitalize="none"
                  placeholder={t("Encrypted at rest with AES-256-GCM")}
                />
                <Button
                  small
                  primary
                  busy={busy}
                  disabled={!mailAddress.trim() || !mailAuthCode.trim()}
                  onPress={() =>
                    void runAction(async () => {
                      await api.request("/api/localization/mail/connect", {
                        provider: mailProvider,
                        email: mailAddress.trim(),
                        authCode: mailAuthCode.trim(),
                      });
                      setMailAuthCode("");
                    }, "Domestic mailbox connected.")
                  }
                >
                  {t("Connect mailbox")}
                </Button>
              </View>
            )}
          </Card>

          <Card style={{ gap: 10 }}>
            <SectionHeading title={t("Domestic media RSS presets")} />
            <Text style={s.muted}>
              {t("Pull curated Chinese tech feeds into the Proactive Loop with SSRF protection.")}
            </Text>
            <Button
              small
              busy={busy}
              onPress={() =>
                void runAction(async () => {
                  await api.request("/api/localization/feeds/sync", {
                    presetIds: (loc?.mediaPresets ?? []).slice(0, 2).map((p) => p.id),
                    limitPerSource: 3,
                  });
                }, "Domestic feeds synced.")
              }
            >
              {t("Sync curated feeds")}
            </Button>
          </Card>
        </View>
      )}
    </View>
  );
}
