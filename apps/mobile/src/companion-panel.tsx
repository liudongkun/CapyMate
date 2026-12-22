import {
  BookOpen,
  Fingerprint,
  FlaskConical,
  Heart,
  ListChecks,
  Pencil,
  ShieldCheck,
  X,
} from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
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
import type { WikiOverview } from "../../../packages/domain/src/wiki";
import { useAgentWorkspace } from "./agent-workspace";
import { t, useLanguage } from "./i18n";
import { Button, Card, colors, ErrorNotice, Mascot, s } from "./ui";
import { useWorkspace } from "./workspace";

type InspectorTab = "status" | "approvals" | "persona" | "wiki";
type EditKind = "soul" | "memory" | null;

interface PersonaSnapshot {
  soul: { content: string; updatedAt: string };
  memory: { content: string; updatedAt: string };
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

function gradientStyle(kind: "soul" | "memory"): ViewStyle {
  if (Platform.OS === "web") {
    return {
      backgroundColor: kind === "soul" ? "#C21E4A" : "#254EDB",
      backgroundImage:
        kind === "soul"
          ? "radial-gradient(circle at 22% 18%, #F43F5E 0%, #BE123C 58%, #881337 100%)"
          : "radial-gradient(circle at 78% 18%, #4F46E5 0%, #2563EB 52%, #1E3A8A 100%)",
    } as ViewStyle;
  }
  return {
    backgroundColor: kind === "soul" ? "#BE123C" : "#254EDB",
  };
}

/**
 * Muse-inspired right companion inspector rail for desktop viewports:
 * Capybara avatar + compact 4-icon tabs + signature Soul (red) & Memory (blue) cards.
 */
export function CompanionPanel() {
  useLanguage();
  const { api, workspace, navigate, notify } = useWorkspace();
  const { data } = useAgentWorkspace();
  const [tab, setTab] = useState<InspectorTab>("persona");
  const [persona, setPersona] = useState<PersonaSnapshot | null>(null);
  const [wiki, setWiki] = useState<WikiOverview | null>(null);
  const [editKind, setEditKind] = useState<EditKind>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const agentName = data?.identity.name || "CapyMate";
  const pendingApprovals = workspace.actions.filter((a) => a.status === "awaiting_review").length;
  const activeTask =
    data?.tasks.find(
      (task) => task.status === "waiting_approval" || task.status === "waiting_input",
    ) || data?.tasks.find((task) => task.status === "running");

  const loadPersona = useCallback(async () => {
    try {
      const snap = await api.request<PersonaSnapshot>("/api/persona");
      setPersona(snap);
    } catch {
      // Quiet fallback if backend hasn't been restarted with /api/persona yet.
    }
  }, [api]);

  const loadWiki = useCallback(async () => {
    try {
      const overview = await api.request<WikiOverview>("/api/wiki/overview");
      setWiki(overview);
    } catch {
      // Quiet fallback.
    }
  }, [api]);

  useEffect(() => {
    void loadPersona();
    void loadWiki();
  }, [loadPersona, loadWiki]);

  function openEditor(kind: "soul" | "memory") {
    setError("");
    setEditKind(kind);
    setDraft(kind === "soul" ? (persona?.soul.content ?? "") : (persona?.memory.content ?? ""));
  }

  async function saveEditor() {
    if (!editKind) return;
    setBusy(true);
    setError("");
    try {
      await api.request(`/api/persona/${editKind}`, { content: draft });
      await loadPersona();
      setEditKind(null);
      notify(editKind === "soul" ? t("Persona saved.") : t("Long-term memory saved."));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const subTabs: Array<{ id: InspectorTab; icon: typeof Fingerprint; label: string }> = [
    { id: "status", icon: ListChecks, label: "Activity" },
    { id: "approvals", icon: ShieldCheck, label: "Governance" },
    { id: "persona", icon: Fingerprint, label: "Persona & Memory" },
    { id: "wiki", icon: BookOpen, label: "Knowledge Wiki" },
  ];

  return (
    <View
      style={{
        width: 304,
        borderLeftWidth: 1,
        borderLeftColor: colors.line,
        backgroundColor: "#FFFFFF",
        paddingHorizontal: 18,
        paddingTop: 22,
        paddingBottom: 18,
        gap: 18,
      }}
    >
      <View style={{ alignItems: "center", gap: 6 }}>
        <Mascot size={78} variant={data?.identity.avatar} />
        <Text style={{ fontSize: 19, fontWeight: "700", color: colors.text, letterSpacing: -0.4 }}>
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
          <Text style={{ fontSize: 12, color: colors.muted }}>
            {workspace.mode === "live" ? t("Connected") : t("Sample mode")}
          </Text>
        </View>
      </View>

      <View
        style={{
          flexDirection: "row",
          backgroundColor: "#F5F6F8",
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
                height: 32,
                borderRadius: 12,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: active ? "#FFFFFF" : "transparent",
                shadowColor: active ? "#11191C" : "transparent",
                shadowOffset: { width: 0, height: 1 },
                shadowOpacity: active ? 0.08 : 0,
                shadowRadius: 4,
              }}
            >
              <item.icon size={16} strokeWidth={1.9} color={active ? colors.text : colors.muted} />
            </Pressable>
          );
        })}
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ gap: 14, paddingBottom: 8 }}
      >
        {tab === "persona" && (
          <View style={{ gap: 14 }}>
            <View style={{ gap: 8 }}>
              <Text style={{ fontSize: 13.5, fontWeight: "600", color: colors.text }}>
                {t(agentName)}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => openEditor("soul")}
                style={({ pressed }) => ({
                  height: 36,
                  borderRadius: 18,
                  backgroundColor: "#F3F4F6",
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                  opacity: pressed ? 0.75 : 1,
                })}
              >
                <Pencil size={13} color={colors.text} />
                <Text style={{ fontSize: 13, fontWeight: "600", color: colors.text }}>
                  {t("Edit")}
                </Text>
              </Pressable>
            </View>

            <View style={{ flexDirection: "row", gap: 10 }}>
              <Pressable
                accessibilityRole="button"
                onPress={() => openEditor("soul")}
                style={({ pressed }) => [
                  {
                    flex: 1,
                    height: 152,
                    borderRadius: 20,
                    padding: 14,
                    justifyContent: "space-between",
                    opacity: pressed ? 0.88 : 1,
                  },
                  gradientStyle("soul"),
                ]}
              >
                <View style={{ gap: 3 }}>
                  <Text style={{ fontSize: 15, fontWeight: "700", color: "#FFFFFF" }}>
                    {t("Persona")}
                  </Text>
                  <Text style={{ fontSize: 11, color: "rgba(255,255,255,0.8)" }}>
                    {t("Access carefully")}
                  </Text>
                </View>
                <View style={s.between}>
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: "600",
                      color: "rgba(255,255,255,0.92)",
                    }}
                  >
                    {shortCardDate(persona?.soul.updatedAt)}
                  </Text>
                  <Heart size={13} color="rgba(255,255,255,0.85)" fill="rgba(255,255,255,0.85)" />
                </View>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                onPress={() => openEditor("memory")}
                style={({ pressed }) => [
                  {
                    flex: 1,
                    height: 152,
                    borderRadius: 20,
                    padding: 14,
                    justifyContent: "space-between",
                    opacity: pressed ? 0.88 : 1,
                  },
                  gradientStyle("memory"),
                ]}
              >
                <View style={{ gap: 3 }}>
                  <Text style={{ fontSize: 15, fontWeight: "700", color: "#FFFFFF" }}>
                    {t("Memory")}
                  </Text>
                  <Text style={{ fontSize: 11, color: "rgba(255,255,255,0.8)" }}>
                    {t("Access carefully")}
                  </Text>
                </View>
                <View style={s.between}>
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: "600",
                      color: "rgba(255,255,255,0.92)",
                    }}
                  >
                    {shortCardDate(persona?.memory.updatedAt)}
                  </Text>
                  <Heart size={13} color="rgba(255,255,255,0.85)" fill="rgba(255,255,255,0.85)" />
                </View>
              </Pressable>
            </View>

            <Card
              style={{
                backgroundColor: "#F8FAFC",
                borderRadius: 16,
                padding: 14,
                gap: 6,
                borderWidth: 1,
                borderColor: colors.line,
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text }}>
                {t("SOUL.md & MEMORY.md")}
              </Text>
              <Text style={{ fontSize: 11.5, lineHeight: 17, color: colors.muted }}>
                {t(
                  "Stored privately in your server data volume and never committed to Git. Tap either card to inspect or edit.",
                )}
              </Text>
            </Card>
          </View>
        )}

        {tab === "status" && (
          <View style={{ gap: 10 }}>
            <Card style={{ backgroundColor: "#F8FAFC", padding: 14, borderRadius: 16, gap: 6 }}>
              <Text style={{ fontSize: 13, fontWeight: "600", color: colors.text }}>
                {activeTask ? activeTask.title : t("All quiet")}
              </Text>
              <Text style={s.small}>
                {activeTask ? t(activeTask.status) : t("Ready for your next message.")}
              </Text>
            </Card>
            <Button small icon={FlaskConical} onPress={() => navigate("console")}>
              {t("Open Console & Eval Lab")}
            </Button>
          </View>
        )}

        {tab === "approvals" && (
          <View style={{ gap: 10 }}>
            <Card style={{ backgroundColor: "#F8FAFC", padding: 14, borderRadius: 16, gap: 6 }}>
              <Text style={{ fontSize: 22, fontWeight: "700", color: colors.text }}>
                {pendingApprovals}
              </Text>
              <Text style={s.small}>{t("External writes awaiting review")}</Text>
            </Card>
            <Button small icon={ShieldCheck} onPress={() => navigate("activity")}>
              {t("Review approvals")}
            </Button>
          </View>
        )}

        {tab === "wiki" && (
          <View style={{ gap: 10 }}>
            <Card style={{ backgroundColor: "#F8FAFC", padding: 14, borderRadius: 16, gap: 6 }}>
              <Text style={{ fontSize: 13, fontWeight: "600", color: colors.text }}>
                {wiki?.enabled ? t("Plugin enabled") : t("Plugin disabled")}
              </Text>
              <Text style={s.small}>
                {t("Raw sources: {0}", { 0: wiki?.totalRaw ?? 0 })} ·{" "}
                {t("Compiled pages: {0}", { 0: wiki?.totalPages ?? 0 })}
              </Text>
            </Card>
            <Button small icon={BookOpen} onPress={() => navigate("console")}>
              {t("Open Knowledge Wiki")}
            </Button>
          </View>
        )}
      </ScrollView>

      <Modal
        visible={editKind !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setEditKind(null)}
      >
        <View style={s.modalShade}>
          <View style={[s.sheet, { maxWidth: 740, maxHeight: "88%", padding: 20, gap: 14 }]}>
            <View style={s.between}>
              <View style={{ gap: 2 }}>
                <Text style={{ fontSize: 18, fontWeight: "700", color: colors.text }}>
                  {editKind === "soul" ? t("Persona (SOUL.md)") : t("Long-term memory (MEMORY.md)")}
                </Text>
                <Text style={s.small}>
                  {t("Saved privately on your server. Edits apply to the next chat turn.")}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("Close")}
                onPress={() => setEditKind(null)}
                style={{ padding: 6 }}
              >
                <X size={20} color={colors.muted} />
              </Pressable>
            </View>
            <ErrorNotice error={error} />
            <TextInput
              value={draft}
              onChangeText={setDraft}
              multiline
              textAlignVertical="top"
              placeholder={
                editKind === "soul"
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
              <Button small onPress={() => setEditKind(null)}>
                {t("Cancel")}
              </Button>
              <Button primary small busy={busy} onPress={() => void saveEditor()}>
                {t("Save")}
              </Button>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}
