import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Fingerprint,
  Heart,
  List,
  Mail,
  Pencil,
  ShieldCheck,
  X,
} from "lucide-react-native";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  type ViewStyle,
} from "react-native";
import { useAgentWorkspace } from "./agent-workspace";
import { getLocale, t, useLanguage } from "./i18n";
import { useTheme } from "./theme";
import { Button, Card, colors, ErrorNotice, Mascot, s } from "./ui";
import { useWorkspace } from "./workspace";

type InspectorTab = "activity" | "approvals" | "identity" | "mail";
export type PersonaEditKind = "soul" | "memory" | null;

interface MemoryProposal {
  id: string;
  text: string;
  section: string;
  source: string;
  status: "pending" | "applied" | "dismissed";
  createdAt: string;
}

interface PersonaSnapshot {
  soul: { content: string; updatedAt: string };
  memory: { content: string; updatedAt: string };
  proposals?: MemoryProposal[];
}

function shortCardDate(iso?: string): string {
  if (!iso || iso.startsWith("1970-")) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const yy = String(d.getFullYear()).slice(-2);
  return `${mm}.${dd}.${yy}`;
}

function dayKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "earlier";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function dayHeading(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return t("Earlier");
  const now = new Date();
  const today = dayKey(now.toISOString());
  const y = new Date(now.getTime() - 86400000);
  const key = dayKey(iso);
  if (key === today) return t("Today");
  if (key === dayKey(y.toISOString())) return t("Yesterday");
  return d.toLocaleDateString(getLocale(), { month: "short", day: "numeric" });
}

function hhmm(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString(getLocale(), { hour: "2-digit", minute: "2-digit", hour12: false });
}

function gradientStyle(kind: "soul" | "memory"): ViewStyle {
  if (Platform.OS === "web") {
    return {
      backgroundColor: kind === "soul" ? "#C21E4A" : "#254EDB",
      backgroundImage:
        kind === "soul"
          ? "radial-gradient(circle at 20% 16%, #FB7185 0%, #E11D48 36%, #9F1239 74%, #6D0C2A 100%)"
          : "radial-gradient(circle at 80% 16%, #818CF8 0%, #4F46E5 34%, #2563EB 68%, #1E3A8A 100%)",
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.22)",
      boxShadow:
        kind === "soul"
          ? "0 10px 24px -10px rgba(190,18,60,0.52), inset 0 1px 0 rgba(255,255,255,0.34)"
          : "0 10px 24px -10px rgba(37,99,235,0.52), inset 0 1px 0 rgba(255,255,255,0.34)",
    } as ViewStyle;
  }
  return {
    backgroundColor: kind === "soul" ? "#BE123C" : "#254EDB",
  };
}

/**
 * Shared private editor modal for SOUL.md / MEMORY.md (also triggerable from Settings).
 */
export function PersonaEditorModal({
  kind,
  onClose,
  onSaved,
}: {
  kind: PersonaEditKind;
  onClose: () => void;
  onSaved?: () => void;
}) {
  useLanguage();
  const { api, notify } = useWorkspace();
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!kind) return;
    setLoading(true);
    setError("");
    void api
      .request<PersonaSnapshot>("/api/persona")
      .then((snap) => setDraft(kind === "soul" ? snap.soul.content : snap.memory.content))
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, [api, kind]);

  async function save() {
    if (!kind) return;
    setBusy(true);
    setError("");
    try {
      await api.request(`/api/persona/${kind}`, { content: draft }, "PUT");
      notify(kind === "soul" ? t("Persona saved.") : t("Long-term memory saved."));
      onSaved?.();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal visible={kind !== null} transparent animationType="fade" onRequestClose={onClose}>
      <View style={s.modalShade}>
        <View style={[s.sheet, { maxWidth: 740, maxHeight: "88%", padding: 20, gap: 14 }]}>
          <View style={s.between}>
            <View style={{ gap: 2 }}>
              <Text style={{ fontSize: 18, fontWeight: "700", color: colors.text }}>
                {kind === "soul" ? t("Persona (SOUL.md)") : t("Long-term memory (MEMORY.md)")}
              </Text>
              <Text style={s.small}>
                {t("Saved privately on your server. Edits apply to the next chat turn.")}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("Close")}
              onPress={onClose}
              style={{ padding: 6 }}
            >
              <X size={20} color={colors.muted} />
            </Pressable>
          </View>
          <ErrorNotice error={error} />
          <TextInput
            value={draft}
            onChangeText={setDraft}
            editable={!loading}
            multiline
            textAlignVertical="top"
            placeholder={
              kind === "soul"
                ? t("Define tone, principles, and habits...")
                : t("Paste durable facts, preferences, and commitments...")
            }
            style={[
              s.input,
              {
                flex: 1,
                minHeight: 360,
                maxHeight: 520,
                fontSize: 13.5,
                lineHeight: 21,
                fontFamily: Platform.OS === "web" ? "ui-monospace, Menlo, monospace" : undefined,
              },
            ]}
          />
          <View style={[s.row, { justifyContent: "flex-end", gap: 10 }]}>
            <Button small onPress={onClose}>
              {t("Cancel")}
            </Button>
            <Button primary small busy={busy || loading} onPress={() => void save()}>
              {t("Save")}
            </Button>
          </View>
        </View>
      </View>
    </Modal>
  );
}

/**
 * Muse-inspired right companion rail (closed by default on desktop Web, opened by clicking center avatar):
 * 4 tabs: Activity (动态) · Approvals (批准) · Identity (身份 with red/blue cards) · Mail (邮件).
 */
export function CompanionPanel({
  onClose,
  onOpenSettings,
  onEditPersona,
  refreshToken = 0,
}: {
  onClose: () => void;
  onOpenSettings: () => void;
  onEditPersona: (kind: "soul" | "memory") => void;
  refreshToken?: number;
}) {
  useLanguage();
  const theme = useTheme();
  const { api, workspace, navigate, open, notify } = useWorkspace();
  const { data } = useAgentWorkspace();
  const [tab, setTab] = useState<InspectorTab>("identity");
  const [persona, setPersona] = useState<PersonaSnapshot | null>(null);
  const [collapsedDays, setCollapsedDays] = useState<Record<string, boolean>>({});
  const [decidingId, setDecidingId] = useState<string | null>(null);

  async function decideProposal(id: string, decision: "apply" | "dismiss") {
    setDecidingId(id);
    try {
      await api.request(`/api/persona/proposals/${encodeURIComponent(id)}`, { decision });
      await loadPersona();
      notify(decision === "apply" ? t("Added to MEMORY.md.") : t("Proposal dismissed."));
    } catch {
      // Quiet fallback if request fails.
    } finally {
      setDecidingId(null);
    }
  }

  const agentName = data?.identity.name || "CapyMate";
  const pendingActions = workspace.actions.filter((a) => a.status === "awaiting_review");
  const recentActions = workspace.actions.filter((a) => a.status !== "awaiting_review").slice(0, 8);

  const loadPersona = useCallback(async () => {
    try {
      const snap = await api.request<PersonaSnapshot>("/api/persona");
      setPersona(snap);
    } catch {
      // Quiet fallback if backend hasn't restarted yet.
    }
  }, [api]);

  useEffect(() => {
    void loadPersona();
    void refreshToken;
  }, [loadPersona, refreshToken]);

  const timelineGroups = useMemo(() => {
    const items: Array<{
      id: string;
      title: string;
      detail: string;
      date: string;
      onPress: () => void;
    }> = [];
    for (const task of data?.tasks ?? []) {
      items.push({
        id: `task-${task.id}`,
        title: task.title,
        detail: task.plan.find((p) => p.status === "running")?.title || t(task.status),
        date: task.updatedAt || task.createdAt,
        onPress: () => open({ type: "task", taskId: task.id }),
      });
    }
    for (const entry of workspace.activity ?? []) {
      items.push({
        id: `act-${entry.id}`,
        title: entry.title,
        detail: entry.detail,
        date: entry.date,
        onPress: () => navigate("activity"),
      });
    }
    items.sort((a, b) => Date.parse(b.date || "") - Date.parse(a.date || ""));
    const map = new Map<string, { label: string; items: typeof items }>();
    for (const item of items.slice(0, 30)) {
      const key = dayKey(item.date);
      const group = map.get(key) ?? { label: dayHeading(item.date), items: [] };
      group.items.push(item);
      map.set(key, group);
    }
    return [...map.entries()];
  }, [data?.tasks, navigate, open, workspace.activity]);

  const subTabs: Array<{ id: InspectorTab; icon: typeof Fingerprint; label: string }> = [
    { id: "activity", icon: List, label: "Activity" },
    { id: "approvals", icon: ShieldCheck, label: "Approvals" },
    { id: "identity", icon: Fingerprint, label: "Identity" },
    { id: "mail", icon: Mail, label: "Mail" },
  ];

  return (
    <View
      style={{
        width: 308,
        borderLeftWidth: 1,
        borderLeftColor: theme.line,
        backgroundColor: theme.surface,
        paddingHorizontal: 18,
        paddingTop: 14,
        paddingBottom: 18,
        gap: 16,
      }}
    >
      <View style={{ alignItems: "flex-end" }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("Close")}
          onPress={onClose}
          style={({ pressed }) => ({
            width: 28,
            height: 28,
            borderRadius: 14,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: pressed ? "#F1F2F3" : "transparent",
          })}
        >
          <X size={16} color={colors.muted} />
        </Pressable>
      </View>

      <View style={{ alignItems: "center", gap: 6, marginTop: -8 }}>
        <View style={{ position: "relative" }}>
          <Mascot size={82} variant={data?.identity.avatar} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("Edit identity")}
            onPress={onOpenSettings}
            style={{
              position: "absolute",
              right: 2,
              bottom: 2,
              width: 24,
              height: 24,
              borderRadius: 12,
              backgroundColor: "#FFFFFF",
              borderWidth: 1,
              borderColor: "#E5E7EB",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Pencil size={11} color={colors.text} />
          </Pressable>
        </View>
        <Text style={{ fontSize: 19, fontWeight: "700", color: theme.text, letterSpacing: -0.4 }}>
          {t(agentName)}
        </Text>
        <View style={[s.row, { gap: 6 }]}>
          <View
            style={{
              width: 7,
              height: 7,
              borderRadius: 4,
              backgroundColor: workspace.mode === "live" ? "#22C55E" : "#3B82F6",
            }}
          />
          <Text style={{ fontSize: 12, color: theme.muted }}>
            {workspace.mode === "live" ? t("Connected") : t("Sample mode")}
          </Text>
        </View>
      </View>

      <View
        style={{
          flexDirection: "row",
          backgroundColor: theme.subtle,
          borderRadius: 16,
          padding: 4,
          gap: 2,
        }}
      >
        {subTabs.map((item) => {
          const active = tab === item.id;
          return (
            <Pressable
              key={item.id}
              accessibilityRole="tab"
              accessibilityLabel={t(item.label)}
              accessibilityState={{ selected: active }}
              onPress={() => setTab(item.id)}
              style={{
                flex: 1,
                height: 30,
                borderRadius: 12,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: active ? theme.surface : "transparent",
                shadowColor: active ? "#11191C" : "transparent",
                shadowOffset: { width: 0, height: 1 },
                shadowOpacity: active ? 0.08 : 0,
                shadowRadius: 4,
              }}
            >
              <item.icon size={15} strokeWidth={1.9} color={active ? theme.text : theme.muted} />
            </Pressable>
          );
        })}
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ gap: 14, paddingBottom: 10 }}
      >
        {tab === "activity" && (
          <View style={{ gap: 12 }}>
            {timelineGroups.length ? (
              timelineGroups.map(([key, group]) => {
                const collapsed = !!collapsedDays[key];
                return (
                  <View key={key} style={{ gap: 6 }}>
                    <Pressable
                      onPress={() => setCollapsedDays((prev) => ({ ...prev, [key]: !prev[key] }))}
                      style={[s.between, { paddingVertical: 2 }]}
                    >
                      <Text style={{ fontSize: 12, fontWeight: "700", color: colors.text }}>
                        {group.label}
                      </Text>
                      {collapsed ? (
                        <ChevronRight size={13} color={colors.muted} />
                      ) : (
                        <ChevronDown size={13} color={colors.muted} />
                      )}
                    </Pressable>
                    {!collapsed &&
                      group.items.map((item) => (
                        <Pressable
                          key={item.id}
                          onPress={item.onPress}
                          style={({ pressed }) => ({
                            flexDirection: "row",
                            gap: 10,
                            paddingVertical: 6,
                            paddingHorizontal: 4,
                            borderRadius: 10,
                            backgroundColor: pressed ? "#F6F7F8" : "transparent",
                          })}
                        >
                          <View
                            style={{
                              width: 28,
                              height: 28,
                              borderRadius: 14,
                              backgroundColor: "#F2F3F5",
                              alignItems: "center",
                              justifyContent: "center",
                              marginTop: 2,
                            }}
                          >
                            <CheckCircle2 size={14} color={colors.text} strokeWidth={1.7} />
                          </View>
                          <View style={{ flex: 1, gap: 1 }}>
                            <Text
                              numberOfLines={1}
                              style={{ fontSize: 13, fontWeight: "600", color: colors.text }}
                            >
                              {item.title}
                            </Text>
                            {!!item.detail && (
                              <Text
                                numberOfLines={1}
                                style={{ fontSize: 11.5, color: colors.muted }}
                              >
                                {item.detail}
                              </Text>
                            )}
                            <Text style={{ fontSize: 11, color: "#9AA2A8" }}>
                              {hhmm(item.date)}
                            </Text>
                          </View>
                        </Pressable>
                      ))}
                  </View>
                );
              })
            ) : (
              <Card style={{ backgroundColor: "#F8FAFC", padding: 14, borderRadius: 16, gap: 4 }}>
                <Text style={{ fontSize: 13, fontWeight: "600", color: colors.text }}>
                  {t("All quiet")}
                </Text>
                <Text style={s.small}>{t("Ready for your next message.")}</Text>
              </Card>
            )}
          </View>
        )}

        {tab === "approvals" && (
          <View style={{ gap: 10 }}>
            {pendingActions.length ? (
              pendingActions.map((action) => (
                <Pressable
                  key={action.id}
                  onPress={() => open({ type: "review", action })}
                  style={{
                    backgroundColor: "#FFF7ED",
                    borderRadius: 14,
                    padding: 12,
                    borderWidth: 1,
                    borderColor: "#FED7AA",
                    gap: 4,
                  }}
                >
                  <Text style={{ fontSize: 13, fontWeight: "600", color: colors.text }}>
                    {action.title}
                  </Text>
                  <Text style={{ fontSize: 11.5, color: "#9A3412" }}>{t("Review requested")}</Text>
                </Pressable>
              ))
            ) : (
              <Card style={{ backgroundColor: "#F8FAFC", padding: 14, borderRadius: 16, gap: 4 }}>
                <Text style={{ fontSize: 13, fontWeight: "600", color: colors.text }}>
                  {t("No pending approvals")}
                </Text>
                <Text style={s.small}>{t("External writes pause here before execution.")}</Text>
              </Card>
            )}

            {recentActions.length > 0 && (
              <View style={{ marginTop: 6, gap: 6 }}>
                <Text style={{ fontSize: 11.5, fontWeight: "600", color: colors.muted }}>
                  {t("Recent decisions")}
                </Text>
                {recentActions.map((action) => (
                  <View
                    key={action.id}
                    style={{
                      paddingVertical: 8,
                      borderBottomWidth: 1,
                      borderBottomColor: "#F0F1F2",
                      gap: 2,
                    }}
                  >
                    <Text numberOfLines={1} style={{ fontSize: 12.5, color: colors.text }}>
                      {action.title}
                    </Text>
                    <Text style={{ fontSize: 11, color: colors.muted }}>{t(action.status)}</Text>
                  </View>
                ))}
              </View>
            )}
          </View>
        )}

        {tab === "identity" && (
          <View style={{ gap: 14 }}>
            <View style={{ gap: 8 }}>
              <Text style={{ fontSize: 13.5, fontWeight: "600", color: theme.text }}>
                {t(agentName)}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => onEditPersona("soul")}
                style={({ pressed }) => ({
                  height: 36,
                  borderRadius: 18,
                  backgroundColor: theme.subtle,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                  opacity: pressed ? 0.75 : 1,
                })}
              >
                <Pencil size={13} color={theme.text} />
                <Text style={{ fontSize: 13, fontWeight: "600", color: theme.text }}>
                  {t("Edit")}
                </Text>
              </Pressable>
            </View>

            <View style={{ flexDirection: "row", gap: 10 }}>
              <Pressable
                accessibilityRole="button"
                onPress={() => onEditPersona("soul")}
                style={({ pressed }) => [
                  {
                    flex: 1,
                    height: 162,
                    borderRadius: 20,
                    padding: 14,
                    justifyContent: "space-between",
                    opacity: pressed ? 0.9 : 1,
                  },
                  gradientStyle("soul"),
                ]}
              >
                <View style={{ gap: 3 }}>
                  <Text style={{ fontSize: 15, fontWeight: "700", color: "#FFFFFF" }}>
                    {t("Persona")}
                  </Text>
                  <Text style={{ fontSize: 11, color: "rgba(255,255,255,0.82)" }}>
                    {t("Access carefully")}
                  </Text>
                </View>
                <View style={s.between}>
                  <Text
                    style={{ fontSize: 11, fontWeight: "600", color: "rgba(255,255,255,0.92)" }}
                  >
                    {shortCardDate(persona?.soul.updatedAt)}
                  </Text>
                  <Heart size={13} color="rgba(255,255,255,0.88)" fill="rgba(255,255,255,0.88)" />
                </View>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                onPress={() => onEditPersona("memory")}
                style={({ pressed }) => [
                  {
                    flex: 1,
                    height: 162,
                    borderRadius: 20,
                    padding: 14,
                    justifyContent: "space-between",
                    opacity: pressed ? 0.9 : 1,
                  },
                  gradientStyle("memory"),
                ]}
              >
                <View style={{ gap: 3 }}>
                  <Text style={{ fontSize: 15, fontWeight: "700", color: "#FFFFFF" }}>
                    {t("Memory")}
                  </Text>
                  <Text style={{ fontSize: 11, color: "rgba(255,255,255,0.82)" }}>
                    {t("Access carefully")}
                  </Text>
                </View>
                <View style={s.between}>
                  <Text
                    style={{ fontSize: 11, fontWeight: "600", color: "rgba(255,255,255,0.92)" }}
                  >
                    {shortCardDate(persona?.memory.updatedAt)}
                  </Text>
                  <Heart size={13} color="rgba(255,255,255,0.88)" fill="rgba(255,255,255,0.88)" />
                </View>
              </Pressable>
            </View>
            {(persona?.proposals?.length ?? 0) > 0 && (
              <View style={{ gap: 8, marginTop: 4 }}>
                <Text style={{ fontSize: 12, fontWeight: "600", color: theme.muted }}>
                  {t("Memory updates to review ({0})", {
                    "0": persona?.proposals?.length ?? 0,
                  })}
                </Text>
                {(persona?.proposals ?? []).map((proposal) => (
                  <View
                    key={proposal.id}
                    style={{
                      backgroundColor: theme.subtle,
                      borderRadius: 14,
                      padding: 12,
                      borderWidth: 1,
                      borderColor: theme.line,
                      gap: 8,
                    }}
                  >
                    <Text style={{ fontSize: 12.5, lineHeight: 18, color: theme.text }}>
                      {proposal.text}
                    </Text>
                    <View style={[s.between, { gap: 8 }]}>
                      <Text style={{ fontSize: 11, color: theme.muted }}>{proposal.section}</Text>
                      <View style={[s.row, { gap: 6 }]}>
                        <Button
                          small
                          disabled={decidingId === proposal.id}
                          onPress={() => void decideProposal(proposal.id, "dismiss")}
                        >
                          {t("Dismiss")}
                        </Button>
                        <Button
                          small
                          primary
                          busy={decidingId === proposal.id}
                          onPress={() => void decideProposal(proposal.id, "apply")}
                        >
                          {t("Apply")}
                        </Button>
                      </View>
                    </View>
                  </View>
                ))}
              </View>
            )}
          </View>
        )}

        {tab === "mail" && (
          <View style={{ gap: 10 }}>
            {workspace.mail.length ? (
              workspace.mail.slice(0, 12).map((mail) => (
                <Pressable
                  key={mail.id}
                  onPress={() => open({ type: "mail", mail })}
                  style={({ pressed }) => ({
                    paddingVertical: 9,
                    paddingHorizontal: 8,
                    borderRadius: 12,
                    backgroundColor: pressed ? "#F6F7F8" : "transparent",
                    borderBottomWidth: 1,
                    borderBottomColor: "#F2F3F4",
                    gap: 2,
                  })}
                >
                  <View style={[s.row, { gap: 6 }]}>
                    {mail.unread && (
                      <View
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: 3,
                          backgroundColor: colors.blueDark,
                        }}
                      />
                    )}
                    <Text
                      numberOfLines={1}
                      style={{ flex: 1, fontSize: 12.5, fontWeight: "600", color: colors.text }}
                    >
                      {mail.subject}
                    </Text>
                  </View>
                  <Text numberOfLines={1} style={{ fontSize: 11.5, color: colors.muted }}>
                    {mail.sender} · {hhmm(mail.date)}
                  </Text>
                </Pressable>
              ))
            ) : (
              <Card style={{ backgroundColor: "#F8FAFC", padding: 14, borderRadius: 16, gap: 4 }}>
                <Text style={{ fontSize: 13, fontWeight: "600", color: colors.text }}>
                  {t("No connected mail")}
                </Text>
                <Text style={s.small}>{t("Connect Gmail or QQ/163 mail in Settings.")}</Text>
              </Card>
            )}
            <Button small onPress={() => navigate("mail")}>
              {t("Open Mail")}
            </Button>
          </View>
        )}
      </ScrollView>
    </View>
  );
}
