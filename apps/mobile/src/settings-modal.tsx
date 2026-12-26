import {
  BookOpen,
  Database,
  ExternalLink,
  FlaskConical,
  Globe,
  Hand,
  LogOut,
  MessageSquare,
  Monitor,
  Moon,
  Plug,
  Settings,
  Sun,
  Users,
  X,
} from "lucide-react-native";
import { useEffect, useState } from "react";
import { Linking, Modal, Platform, Pressable, ScrollView, Text, View } from "react-native";
import type { PermissionTier } from "../../../packages/domain/src/governance";
import type { WikiOverview } from "../../../packages/domain/src/wiki";
import { useAgentWorkspace } from "./agent-workspace";
import { type AuthIdentity, type AuthUser, getApiUrl } from "./api";
import { setLanguage, t, useLanguage } from "./i18n";
import { ConnectionsScreen } from "./screens";
import { ACCENT_OPTIONS, setAccentId, setThemeMode, type ThemeMode, useTheme } from "./theme";
import { Button, CheckRow, colors, ErrorNotice, Field, Mascot, s } from "./ui";
import { useWorkspace } from "./workspace";

export type SettingsTab =
  | "general"
  | "account"
  | "browser"
  | "connectors"
  | "permissions"
  | "channels"
  | "wiki"
  | "data"
  | "evals";

const menuItems: Array<{
  id: SettingsTab;
  label: string;
  icon: typeof Settings;
}> = [
  { id: "general", label: "General", icon: Settings },
  { id: "account", label: "Account", icon: Users },
  { id: "browser", label: "Browser", icon: Globe },
  { id: "connectors", label: "Connectors", icon: Plug },
  { id: "permissions", label: "Permissions", icon: Hand },
  { id: "channels", label: "Message channels", icon: MessageSquare },
  { id: "wiki", label: "Knowledge Wiki", icon: BookOpen },
  { id: "data", label: "Data & memory", icon: Database },
  { id: "evals", label: "Eval dashboard", icon: FlaskConical },
];

export function SettingsModal({
  visible,
  initialTab = "general",
  onClose,
  onSignOut,
  onOpenPersona,
}: {
  visible: boolean;
  initialTab?: SettingsTab;
  onClose: () => void;
  onSignOut: () => void;
  onOpenPersona: (kind: "soul" | "memory") => void;
}) {
  const language = useLanguage();
  const theme = useTheme();
  const { workspace, api, navigate, open, notify } = useWorkspace();
  const { data, mutate } = useAgentWorkspace();
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [name, setName] = useState(data?.identity.name || "CapyMate");
  const [tone, setTone] = useState(data?.identity.tone || "warm");
  const [avatar, setAvatar] = useState(data?.identity.avatar || "sky");
  const [showChatUpdates, setShowChatUpdates] = useState(data?.identity.showChatUpdates !== false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [wiki, setWiki] = useState<WikiOverview | null>(null);
  const [usageStats, setUsageStats] = useState<{
    threads: number;
    memories: number;
    files: number;
    runs: number;
    tokens: number;
  } | null>(null);
  const [policySummary, setPolicySummary] = useState<{
    total: number;
    byTier: Record<PermissionTier, string[]>;
  } | null>(null);
  const [me, setMe] = useState<AuthIdentity | null>(null);
  type ManagedUser = AuthUser & {
    stats?: {
      threads: number;
      tasks: number;
      memories: number;
      files: number;
      hasOwnKey: boolean;
      llmProvider: string | null;
      llmModel: string | null;
      requests: number;
      promptTokens: number;
      completionTokens: number;
      lastUsedAt: string | null;
    };
  };
  type UserLlmStatus = {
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
  };
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [llmStatus, setLlmStatus] = useState<UserLlmStatus | null>(null);
  const [llmProvider, setLlmProvider] = useState("deepseek");
  const [llmModel, setLlmModel] = useState("deepseek-chat");
  const [llmBaseUrl, setLlmBaseUrl] = useState("");
  const [llmApiKey, setLlmApiKey] = useState("");
  const [llmTestResult, setLlmTestResult] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newUsername, setNewUsername] = useState("");
  const [newDisplayName, setNewDisplayName] = useState("");
  const [newUserPassword, setNewUserPassword] = useState("");
  const [resetUser, setResetUser] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState("");

  useEffect(() => {
    if (visible) {
      setTab(initialTab);
      setError("");
    }
  }, [visible, initialTab]);

  useEffect(() => {
    if (data?.identity) {
      setName(data.identity.name);
      setTone(data.identity.tone);
      setAvatar(data.identity.avatar || "sky");
      setShowChatUpdates(data.identity.showChatUpdates !== false);
    }
  }, [
    data?.identity.name,
    data?.identity.tone,
    data?.identity.avatar,
    data?.identity.showChatUpdates,
  ]);

  useEffect(() => {
    if (!visible) return;
    if (tab === "wiki") {
      void api
        .request<WikiOverview>("/api/wiki/overview")
        .then(setWiki)
        .catch(() => setWiki(null));
    } else if (tab === "general") {
      void Promise.all([
        api
          .request<{ threads: unknown[] }>("/api/threads?limit=200")
          .catch(() => ({ threads: [] })),
        api
          .request<{
            telemetry?: {
              totalSamples?: number;
              totalPromptTokens?: number;
              totalCompletionTokens?: number;
            };
          }>("/api/evals/overview")
          .catch(() => null),
      ]).then(([threadsRes, evalRes]) => {
        setUsageStats({
          threads: threadsRes.threads?.length ?? 0,
          memories: data?.memories.length ?? 0,
          files: workspace.files.length,
          runs: evalRes?.telemetry?.totalSamples ?? 0,
          tokens:
            (evalRes?.telemetry?.totalPromptTokens ?? 0) +
            (evalRes?.telemetry?.totalCompletionTokens ?? 0),
        });
      });
    } else if (tab === "permissions") {
      void api
        .request<{ total: number; byTier: Record<PermissionTier, string[]> }>(
          "/api/governance/policy",
        )
        .then(setPolicySummary)
        .catch(() => setPolicySummary(null));
    } else if (tab === "account") {
      void Promise.all([
        api.request<AuthIdentity>("/api/auth/me"),
        api.request<UserLlmStatus>("/api/auth/llm-key").catch(() => null),
      ])
        .then(async ([identity, llm]) => {
          setMe(identity);
          if (llm) {
            setLlmStatus(llm);
            setLlmProvider(llm.provider || "deepseek");
            setLlmModel(llm.model || "deepseek-chat");
            setLlmBaseUrl(llm.source === "byok" ? llm.baseUrl : "");
            setLlmApiKey("");
            setLlmTestResult("");
          }
          if (identity.role === "admin") {
            const res = await api
              .request<{ users: ManagedUser[] }>("/api/admin/users")
              .catch(() => ({ users: [] }));
            setUsers(res.users);
          } else {
            setUsers([]);
          }
        })
        .catch((e) => setError(e instanceof Error ? e.message : String(e)));
    }
  }, [api, tab, visible]);

  async function saveUserLlmKey() {
    setBusy(true);
    setError("");
    setLlmTestResult("");
    try {
      const next = await api.request<UserLlmStatus>(
        "/api/auth/llm-key",
        {
          provider: llmProvider,
          model: llmModel.trim() || undefined,
          baseUrl: llmBaseUrl.trim() || undefined,
          apiKey: llmApiKey.trim() || undefined,
        },
        "PUT",
      );
      setLlmStatus(next);
      setLlmApiKey("");
      notify(t("API key saved securely."));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function testUserLlmKey() {
    setBusy(true);
    setError("");
    setLlmTestResult("");
    try {
      const res = await api.request<{
        ok: boolean;
        status: number | string;
        modelsCount: number | null;
        latencyMs: number;
      }>("/api/auth/llm-key/test", {
        provider: llmProvider,
        model: llmModel.trim() || undefined,
        baseUrl: llmBaseUrl.trim() || undefined,
        apiKey: llmApiKey.trim() || undefined,
      });
      setLlmTestResult(
        res.ok
          ? `${t("Connected")} · HTTP ${res.status} · ${res.latencyMs}ms${res.modelsCount !== null ? ` · ${res.modelsCount} models` : ""}`
          : `${t("Connection failed")} · ${String(res.status)} (${res.latencyMs}ms)`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function clearUserLlmKey() {
    setBusy(true);
    setError("");
    setLlmTestResult("");
    try {
      const next = await api.request<UserLlmStatus>("/api/auth/llm-key", undefined, "DELETE");
      setLlmStatus(next);
      setLlmApiKey("");
      setLlmBaseUrl("");
      notify(t("API key removed."));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function reloadUsers() {
    const res = await api.request<{ users: ManagedUser[] }>("/api/admin/users");
    setUsers(res.users);
  }

  async function submitPasswordChange() {
    setBusy(true);
    setError("");
    try {
      await api.request("/api/auth/change-password", { currentPassword, newPassword });
      setCurrentPassword("");
      setNewPassword("");
      notify(t("Password updated."));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function createManagedUser() {
    setBusy(true);
    setError("");
    try {
      await api.request("/api/admin/users", {
        username: newUsername.trim(),
        displayName: newDisplayName.trim() || undefined,
        password: newUserPassword,
      });
      setNewUsername("");
      setNewDisplayName("");
      setNewUserPassword("");
      await reloadUsers();
      notify(t("Account created."));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function patchManagedUser(
    username: string,
    patch: { status?: "active" | "disabled"; role?: "admin" | "user"; password?: string },
  ) {
    setBusy(true);
    setError("");
    try {
      await api.request(`/api/admin/users/${encodeURIComponent(username)}`, patch, "PATCH");
      if (patch.password !== undefined) {
        setResetUser(null);
        setResetPassword("");
      }
      await reloadUsers();
      notify(t("Account updated."));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function saveIdentity() {
    setBusy(true);
    setError("");
    try {
      await mutate("/identity", { name: name.trim(), tone, avatar, showChatUpdates });
      notify(t("Preferences saved."));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  function jumpToConsole() {
    onClose();
    navigate("console");
  }

  function openEvalDashboard() {
    if (Platform.OS === "web" && typeof window !== "undefined") {
      window.open("/eval-dashboard", "_blank", "noopener,noreferrer");
      return;
    }
    void Linking.openURL(api.url("/eval-dashboard"));
  }

  const activeLabel = menuItems.find((item) => item.id === tab)?.label || "General";

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable
        onPress={onClose}
        style={{
          flex: 1,
          backgroundColor: "rgba(17,25,28,0.28)",
          justifyContent: "center",
          alignItems: "center",
          padding: 24,
        }}
      >
        <Pressable
          onPress={() => {}}
          style={{
            width: "100%",
            maxWidth: 790,
            height: 610,
            maxHeight: "90%",
            borderRadius: 24,
            backgroundColor: theme.surface,
            overflow: "hidden",
            flexDirection: "row",
            borderWidth: 1,
            borderColor: theme.line,
            shadowColor: "#11191C",
            shadowOffset: { width: 0, height: 18 },
            shadowOpacity: theme.isDark ? 0.45 : 0.14,
            shadowRadius: 42,
            elevation: 8,
          }}
        >
          <View
            style={{
              width: 204,
              backgroundColor: theme.rail,
              borderRightWidth: 1,
              borderRightColor: theme.line,
              paddingHorizontal: 12,
              paddingVertical: 18,
              justifyContent: "space-between",
            }}
          >
            <View style={{ gap: 4 }}>
              <Text
                style={{
                  fontSize: 16,
                  fontWeight: "700",
                  color: theme.text,
                  paddingHorizontal: 10,
                  marginBottom: 10,
                }}
              >
                {t("Settings")}
              </Text>
              {menuItems.map((item) => {
                const active = tab === item.id;
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                    onPress={() => setTab(item.id)}
                    style={({ pressed }) => ({
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 10,
                      paddingHorizontal: 11,
                      height: 36,
                      borderRadius: 10,
                      backgroundColor: active
                        ? theme.active
                        : pressed
                          ? theme.hover
                          : "transparent",
                    })}
                  >
                    <item.icon
                      size={16}
                      strokeWidth={active ? 2 : 1.75}
                      color={active ? theme.text : theme.muted}
                    />
                    <Text
                      style={{
                        fontSize: 13.5,
                        fontWeight: active ? "600" : "500",
                        color: active ? theme.text : theme.muted,
                      }}
                    >
                      {t(item.label)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Pressable
              accessibilityRole="button"
              onPress={() => {
                onClose();
                onSignOut();
              }}
              style={({ pressed }) => ({
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                paddingHorizontal: 11,
                height: 36,
                borderRadius: 10,
                backgroundColor: pressed ? "#F2F3F4" : "transparent",
              })}
            >
              <LogOut size={16} color={colors.muted} />
              <Text style={{ fontSize: 13.5, fontWeight: "500", color: colors.muted }}>
                {t("Sign out")}
              </Text>
            </Pressable>
          </View>

          <View style={{ flex: 1, minWidth: 0, backgroundColor: theme.surface }}>
            <View
              style={{
                height: 58,
                paddingHorizontal: 24,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <Text style={{ fontSize: 17, fontWeight: "700", color: theme.text }}>
                {t(activeLabel)}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("Close")}
                onPress={onClose}
                style={({ pressed }) => ({
                  width: 32,
                  height: 32,
                  borderRadius: 16,
                  backgroundColor: pressed ? theme.active : theme.subtle,
                  alignItems: "center",
                  justifyContent: "center",
                })}
              >
                <X size={16} color={theme.text} />
              </Pressable>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ paddingHorizontal: 24, paddingBottom: 24, gap: 14 }}
            >
              <ErrorNotice error={error} />

              {tab === "general" && (
                <>
                  <View
                    style={{
                      backgroundColor: theme.subtle,
                      borderRadius: 16,
                      padding: 16,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 14,
                    }}
                  >
                    <Mascot size={46} variant={avatar} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={{ fontSize: 14.5, fontWeight: "600", color: theme.text }}>
                        {t(data?.identity.name || "CapyMate")}
                      </Text>
                      <Text style={[s.small, { color: theme.muted }]}>
                        {workspace.mode === "live"
                          ? t("Self-hosted live workspace")
                          : t("Sample mode")}
                        {" · "}
                        {workspace.profile.name}
                      </Text>
                    </View>
                  </View>

                  <View
                    style={{
                      backgroundColor: theme.subtle,
                      borderRadius: 16,
                      padding: 16,
                      gap: 10,
                    }}
                  >
                    <Text style={{ fontSize: 13.5, fontWeight: "600", color: theme.text }}>
                      {t("Usage")}
                    </Text>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
                      {[
                        { label: t("Threads"), value: String(usageStats?.threads ?? "—") },
                        {
                          label: t("Memories"),
                          value: String(usageStats?.memories ?? data?.memories.length ?? 0),
                        },
                        {
                          label: t("Files"),
                          value: String(usageStats?.files ?? workspace.files.length),
                        },
                        {
                          label: t("Eval tokens"),
                          value: usageStats ? usageStats.tokens.toLocaleString() : "—",
                        },
                      ].map((metric) => (
                        <View
                          key={metric.label}
                          style={{
                            flex: 1,
                            minWidth: 105,
                            backgroundColor: theme.surface,
                            borderRadius: 12,
                            padding: 10,
                            borderWidth: 1,
                            borderColor: theme.line,
                            gap: 2,
                          }}
                        >
                          <Text style={{ fontSize: 16, fontWeight: "700", color: theme.text }}>
                            {metric.value}
                          </Text>
                          <Text style={{ fontSize: 11, color: theme.muted }}>{metric.label}</Text>
                        </View>
                      ))}
                    </View>
                  </View>

                  <View
                    style={{
                      backgroundColor: theme.subtle,
                      borderRadius: 16,
                      padding: 16,
                      gap: 12,
                    }}
                  >
                    <Text style={{ fontSize: 13.5, fontWeight: "600", color: theme.text }}>
                      {t("Appearance")}
                    </Text>
                    <View style={s.between}>
                      <Text style={{ fontSize: 13, color: theme.muted }}>{t("Mode")}</Text>
                      <View
                        style={{
                          flexDirection: "row",
                          backgroundColor: theme.surface,
                          borderRadius: 18,
                          padding: 3,
                          borderWidth: 1,
                          borderColor: theme.line,
                          gap: 2,
                        }}
                      >
                        {(
                          [
                            { id: "light" as ThemeMode, icon: Sun, label: "Light" },
                            { id: "dark" as ThemeMode, icon: Moon, label: "Dark" },
                            { id: "system" as ThemeMode, icon: Monitor, label: "System" },
                          ] as const
                        ).map((opt) => {
                          const selected = theme.mode === opt.id;
                          return (
                            <Pressable
                              key={opt.id}
                              accessibilityRole="radio"
                              accessibilityLabel={t(opt.label)}
                              accessibilityState={{ checked: selected }}
                              onPress={() => setThemeMode(opt.id)}
                              style={{
                                width: 32,
                                height: 28,
                                borderRadius: 14,
                                alignItems: "center",
                                justifyContent: "center",
                                backgroundColor: selected ? theme.active : "transparent",
                              }}
                            >
                              <opt.icon size={15} color={selected ? theme.text : theme.muted} />
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>
                    <View style={s.between}>
                      <Text style={{ fontSize: 13, color: theme.muted }}>{t("Accent color")}</Text>
                      <View style={[s.row, { gap: 8 }]}>
                        {ACCENT_OPTIONS.map((opt) => {
                          const selected = theme.accentId === opt.id;
                          return (
                            <Pressable
                              key={opt.id}
                              accessibilityRole="radio"
                              accessibilityLabel={t(opt.label)}
                              accessibilityState={{ checked: selected }}
                              onPress={() => setAccentId(opt.id)}
                              style={{
                                width: 24,
                                height: 24,
                                borderRadius: 12,
                                backgroundColor: opt.swatch,
                                borderWidth: selected ? 2.5 : 1,
                                borderColor: selected ? theme.text : "rgba(0,0,0,0.08)",
                              }}
                            />
                          );
                        })}
                      </View>
                    </View>
                  </View>

                  <View
                    style={{
                      backgroundColor: theme.subtle,
                      borderRadius: 16,
                      padding: 16,
                      gap: 10,
                    }}
                  >
                    <Text style={{ fontSize: 13.5, fontWeight: "600", color: theme.text }}>
                      {t("Language")}
                    </Text>
                    <View style={[s.row, { gap: 8 }]}>
                      {(
                        [
                          { id: "zh-CN", label: "简体中文" },
                          { id: "en", label: "English" },
                        ] as const
                      ).map((item) => {
                        const selected = language === item.id;
                        return (
                          <Pressable
                            key={item.id}
                            accessibilityRole="radio"
                            accessibilityState={{ checked: selected }}
                            disabled={busy}
                            onPress={() => {
                              setBusy(true);
                              setError("");
                              void setLanguage(item.id)
                                .catch(() =>
                                  setError("Language preferences cannot be saved on this device."),
                                )
                                .finally(() => setBusy(false));
                            }}
                            style={{
                              paddingHorizontal: 14,
                              height: 34,
                              borderRadius: 17,
                              justifyContent: "center",
                              backgroundColor: selected ? theme.surface : "transparent",
                              borderWidth: 1,
                              borderColor: selected ? theme.line : "transparent",
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 13,
                                fontWeight: selected ? "600" : "500",
                                color: theme.text,
                              }}
                            >
                              {item.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>

                  <View
                    style={{
                      backgroundColor: theme.subtle,
                      borderRadius: 16,
                      padding: 16,
                      gap: 12,
                    }}
                  >
                    <Text style={{ fontSize: 13.5, fontWeight: "600", color: theme.text }}>
                      {t("Identity & tone")}
                    </Text>
                    <View style={[s.row, { gap: 12 }]}>
                      {(["sky", "sand", "lilac"] as const).map((item) => (
                        <Pressable
                          key={item}
                          accessibilityRole="radio"
                          accessibilityState={{ checked: avatar === item }}
                          onPress={() => setAvatar(item)}
                          style={{
                            padding: 5,
                            borderRadius: 20,
                            backgroundColor: avatar === item ? "#FFFFFF" : "transparent",
                            borderWidth: 1,
                            borderColor: avatar === item ? "#C7E4F9" : "transparent",
                          }}
                        >
                          <Mascot size={46} variant={item} />
                        </Pressable>
                      ))}
                    </View>
                    <Field label={t("Name")} value={name} onChangeText={setName} />
                    <View style={[s.row, { gap: 8 }]}>
                      {(["warm", "concise", "thoughtful"] as const).map((item) => (
                        <Button
                          key={item}
                          small
                          primary={tone === item}
                          onPress={() => setTone(item)}
                        >
                          {t(
                            item === "warm"
                              ? "Warm"
                              : item === "concise"
                                ? "Concise"
                                : "Thoughtful",
                          )}
                        </Button>
                      ))}
                    </View>
                    <CheckRow
                      label={t("Show background updates in chat")}
                      checked={showChatUpdates}
                      onPress={() => setShowChatUpdates(!showChatUpdates)}
                    />
                    <Button
                      small
                      primary
                      busy={busy}
                      disabled={!name.trim()}
                      onPress={() => void saveIdentity()}
                      style={{ alignSelf: "flex-start" }}
                    >
                      {t("Save preferences")}
                    </Button>
                  </View>
                </>
              )}

              {tab === "browser" && (
                <View
                  style={{ backgroundColor: "#F6F6F7", borderRadius: 16, padding: 18, gap: 12 }}
                >
                  <Text style={{ fontSize: 14, fontWeight: "600", color: colors.text }}>
                    {t("Agent computer")}
                  </Text>
                  <Text style={s.muted}>
                    {t("Persistent browser sessions")} ·{" "}
                    {t("Active sessions: {0}", {
                      0: workspace.browsers.filter((b) => b.status === "active").length,
                    })}
                  </Text>
                  <Button
                    small
                    onPress={() => {
                      onClose();
                      open({ type: "computer" });
                    }}
                    style={{ alignSelf: "flex-start" }}
                  >
                    {t("Open agent computer")}
                  </Button>
                </View>
              )}

              {tab === "connectors" && <ConnectionsScreen />}

              {tab === "permissions" && (
                <View
                  style={{ backgroundColor: "#F6F6F7", borderRadius: 16, padding: 18, gap: 12 }}
                >
                  <Text style={{ fontSize: 14, fontWeight: "600", color: colors.text }}>
                    {t("Four-tier tool governance")}
                  </Text>
                  <Text style={s.muted}>
                    {policySummary
                      ? t("Registered tools: {0}", { 0: policySummary.total })
                      : t("External writes always pause for approval and version verification.")}
                  </Text>
                  <Button small onPress={jumpToConsole} style={{ alignSelf: "flex-start" }}>
                    {t("Open Console & Eval Lab")}
                  </Button>
                </View>
              )}

              {tab === "channels" && (
                <View
                  style={{ backgroundColor: "#F6F6F7", borderRadius: 16, padding: 18, gap: 12 }}
                >
                  <Text style={{ fontSize: 14, fontWeight: "600", color: colors.text }}>
                    {t("Proactive push & webhooks")}
                  </Text>
                  <Text style={s.muted}>
                    {t("Configure Feishu, WeCom, DingTalk, or generic signed webhooks in Console.")}
                  </Text>
                  <View style={[s.row, { gap: 8, flexWrap: "wrap" }]}>
                    <Button
                      small
                      primary
                      busy={busy}
                      onPress={() => {
                        void (async () => {
                          setBusy(true);
                          setError("");
                          try {
                            await api.request("/api/proactive/briefing/send", { force: true });
                            notify(t("Daily briefing posted to main chat."));
                            onClose();
                            navigate("chat");
                          } catch (e) {
                            setError(e instanceof Error ? e.message : String(e));
                          } finally {
                            setBusy(false);
                          }
                        })();
                      }}
                    >
                      {t("Send briefing to chat")}
                    </Button>
                    <Button small onPress={jumpToConsole}>
                      {t("Manage channels")}
                    </Button>
                  </View>
                </View>
              )}

              {tab === "wiki" && (
                <View
                  style={{ backgroundColor: "#F6F6F7", borderRadius: 16, padding: 18, gap: 12 }}
                >
                  <Text style={{ fontSize: 14, fontWeight: "600", color: colors.text }}>
                    {wiki?.enabled ? t("Plugin enabled") : t("Plugin disabled")}
                  </Text>
                  <Text style={s.muted}>
                    {t("Raw sources: {0}", { 0: wiki?.totalRaw ?? 0 })} ·{" "}
                    {t("Compiled pages: {0}", { 0: wiki?.totalPages ?? 0 })}
                  </Text>
                  <Button small onPress={jumpToConsole} style={{ alignSelf: "flex-start" }}>
                    {t("Open Knowledge Wiki")}
                  </Button>
                </View>
              )}

              {tab === "data" && (
                <View style={{ gap: 12 }}>
                  <View
                    style={{ backgroundColor: "#F6F6F7", borderRadius: 16, padding: 18, gap: 10 }}
                  >
                    <Text style={{ fontSize: 14, fontWeight: "600", color: colors.text }}>
                      {t("SOUL.md & MEMORY.md")}
                    </Text>
                    <Text style={s.muted}>
                      {t(
                        "Stored privately in your server data volume and never committed to Git. Tap either card to inspect or edit.",
                      )}
                    </Text>
                    <View style={[s.row, { gap: 8 }]}>
                      <Button
                        small
                        onPress={() => {
                          onClose();
                          onOpenPersona("soul");
                        }}
                      >
                        {t("Edit SOUL.md")}
                      </Button>
                      <Button
                        small
                        onPress={() => {
                          onClose();
                          onOpenPersona("memory");
                        }}
                      >
                        {t("Edit MEMORY.md")}
                      </Button>
                    </View>
                  </View>
                  <View
                    style={{ backgroundColor: "#F6F6F7", borderRadius: 16, padding: 18, gap: 10 }}
                  >
                    <Text style={{ fontSize: 14, fontWeight: "600", color: colors.text }}>
                      {t("Structured memory entries: {0}", { 0: data?.memories.length ?? 0 })}
                    </Text>
                    <Button small onPress={jumpToConsole} style={{ alignSelf: "flex-start" }}>
                      {t("Inspect memory budget")}
                    </Button>
                  </View>
                </View>
              )}

              {tab === "account" && (
                <View style={{ gap: 14 }}>
                  <View
                    style={{
                      backgroundColor: theme.subtle,
                      borderRadius: 16,
                      padding: 18,
                      gap: 6,
                    }}
                  >
                    <Text style={{ fontSize: 15, fontWeight: "700", color: theme.text }}>
                      {me?.displayName || "—"}
                    </Text>
                    <Text style={[s.small, { color: theme.muted }]}>
                      @{me?.username || "—"} · {t(me?.role === "admin" ? "Admin" : "User")} ·{" "}
                      {getApiUrl()}
                    </Text>
                  </View>

                  <View
                    style={{
                      backgroundColor: theme.subtle,
                      borderRadius: 16,
                      padding: 18,
                      gap: 10,
                    }}
                  >
                    <View style={s.between}>
                      <Text style={{ fontSize: 14, fontWeight: "600", color: theme.text }}>
                        {t("My model API (BYOK)")}
                      </Text>
                      <Text
                        style={[
                          s.small,
                          {
                            fontWeight: "600",
                            color:
                              llmStatus?.source === "byok"
                                ? "#22A06B"
                                : llmStatus?.source === "server"
                                  ? colors.blueDark
                                  : colors.danger,
                          },
                        ]}
                      >
                        {llmStatus?.source === "byok"
                          ? `${t("Own key active")} (${llmStatus.keyPreview ?? ""})`
                          : llmStatus?.source === "server"
                            ? t("Using server key (admin)")
                            : t("Key required")}
                      </Text>
                    </View>
                    <Text style={[s.small, { color: theme.muted }]}>
                      {t(
                        "Encrypted with AES-256-GCM. Regular accounts must supply their own key instead of using the server owner's quota.",
                      )}
                    </Text>
                    <View style={[s.row, { flexWrap: "wrap", gap: 6 }]}>
                      {(llmStatus?.presets ?? []).map((p) => {
                        const selected = llmProvider === p.id;
                        return (
                          <Pressable
                            key={p.id}
                            accessibilityRole="button"
                            onPress={() => {
                              setLlmProvider(p.id);
                              if (p.defaultModel) setLlmModel(p.defaultModel);
                              if (p.id !== "custom") setLlmBaseUrl("");
                            }}
                            style={{
                              paddingHorizontal: 10,
                              paddingVertical: 5,
                              borderRadius: 12,
                              backgroundColor: selected ? theme.active : theme.surface,
                              borderWidth: 1,
                              borderColor: selected ? colors.blueDark : theme.line,
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 12,
                                fontWeight: selected ? "600" : "500",
                                color: selected ? theme.text : theme.muted,
                              }}
                            >
                              {p.id === "custom" ? t("Custom") : p.id.toUpperCase()}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                    <Field
                      label={t("Model ID")}
                      value={llmModel}
                      onChangeText={setLlmModel}
                      autoCapitalize="none"
                      autoCorrect={false}
                      placeholder="deepseek-chat"
                    />
                    {llmProvider === "custom" && (
                      <Field
                        label={t("HTTPS base URL")}
                        value={llmBaseUrl}
                        onChangeText={setLlmBaseUrl}
                        autoCapitalize="none"
                        autoCorrect={false}
                        placeholder="https://api.example.com/v1"
                      />
                    )}
                    <Field
                      label={t("API key")}
                      value={llmApiKey}
                      onChangeText={setLlmApiKey}
                      secureTextEntry
                      autoCapitalize="none"
                      autoCorrect={false}
                      placeholder={
                        llmStatus?.keyPreview
                          ? t("Leave blank to keep {0}", { 0: llmStatus.keyPreview })
                          : "sk-..."
                      }
                    />
                    {!!llmTestResult && (
                      <Text style={[s.small, { color: theme.text }]}>{llmTestResult}</Text>
                    )}
                    <View style={[s.row, { gap: 8, flexWrap: "wrap" }]}>
                      <Button
                        small
                        primary
                        disabled={busy || (!llmApiKey.trim() && llmStatus?.source !== "byok")}
                        onPress={() => void saveUserLlmKey()}
                      >
                        {t("Save")}
                      </Button>
                      <Button
                        small
                        disabled={busy || (!llmApiKey.trim() && llmStatus?.source !== "byok")}
                        onPress={() => void testUserLlmKey()}
                      >
                        {t("Test connection")}
                      </Button>
                      {llmStatus?.source === "byok" && (
                        <Button small disabled={busy} onPress={() => void clearUserLlmKey()}>
                          {t("Remove key")}
                        </Button>
                      )}
                    </View>
                  </View>

                  {me && me.owner !== "local-user" && (
                    <View
                      style={{
                        backgroundColor: theme.subtle,
                        borderRadius: 16,
                        padding: 18,
                        gap: 8,
                      }}
                    >
                      <Text style={{ fontSize: 14, fontWeight: "600", color: theme.text }}>
                        {t("Change password")}
                      </Text>
                      <Field
                        label={t("Current password")}
                        value={currentPassword}
                        onChangeText={setCurrentPassword}
                        secureTextEntry
                      />
                      <Field
                        label={t("New password")}
                        value={newPassword}
                        onChangeText={setNewPassword}
                        secureTextEntry
                        placeholder={t("At least 8 characters")}
                      />
                      <Button
                        small
                        primary
                        disabled={busy || !currentPassword || newPassword.length < 8}
                        onPress={() => void submitPasswordChange()}
                        style={{ alignSelf: "flex-start" }}
                      >
                        {t("Update password")}
                      </Button>
                    </View>
                  )}

                  {me?.role === "admin" && (
                    <>
                      <View
                        style={{
                          backgroundColor: theme.subtle,
                          borderRadius: 16,
                          padding: 18,
                          gap: 8,
                        }}
                      >
                        <Text style={{ fontSize: 14, fontWeight: "600", color: theme.text }}>
                          {t("Create user")}
                        </Text>
                        <Field
                          label={t("Username")}
                          value={newUsername}
                          onChangeText={setNewUsername}
                          autoCapitalize="none"
                          autoCorrect={false}
                        />
                        <Field
                          label={t("Display name")}
                          value={newDisplayName}
                          onChangeText={setNewDisplayName}
                        />
                        <Field
                          label={t("Password")}
                          value={newUserPassword}
                          onChangeText={setNewUserPassword}
                          secureTextEntry
                          placeholder={t("At least 8 characters")}
                        />
                        <Button
                          small
                          primary
                          disabled={
                            busy || newUsername.trim().length < 3 || newUserPassword.length < 8
                          }
                          onPress={() => void createManagedUser()}
                          style={{ alignSelf: "flex-start" }}
                        >
                          {t("Create account")}
                        </Button>
                      </View>

                      <View
                        style={{
                          backgroundColor: theme.subtle,
                          borderRadius: 16,
                          padding: 18,
                          gap: 10,
                        }}
                      >
                        <Text style={{ fontSize: 14, fontWeight: "600", color: theme.text }}>
                          {t("Accounts ({0})", { 0: users.length })}
                        </Text>
                        {users.length > 0 && (
                          <View style={[s.row, { gap: 8, flexWrap: "wrap" }]}>
                            <View
                              style={{
                                backgroundColor: theme.surface,
                                borderRadius: 10,
                                paddingHorizontal: 10,
                                paddingVertical: 6,
                              }}
                            >
                              <Text style={[s.small, { color: theme.text, fontWeight: "600" }]}>
                                {t("BYOK ready")}: {users.filter((u) => u.stats?.hasOwnKey).length}/
                                {users.length}
                              </Text>
                            </View>
                            <View
                              style={{
                                backgroundColor: theme.surface,
                                borderRadius: 10,
                                paddingHorizontal: 10,
                                paddingVertical: 6,
                              }}
                            >
                              <Text style={[s.small, { color: theme.text, fontWeight: "600" }]}>
                                {t("Total calls")}:{" "}
                                {users.reduce((sum, u) => sum + (u.stats?.requests ?? 0), 0)}
                              </Text>
                            </View>
                            <View
                              style={{
                                backgroundColor: theme.surface,
                                borderRadius: 10,
                                paddingHorizontal: 10,
                                paddingVertical: 6,
                              }}
                            >
                              <Text style={[s.small, { color: theme.text, fontWeight: "600" }]}>
                                {t("Est. tokens")}:{" "}
                                {users.reduce(
                                  (sum, u) =>
                                    sum +
                                    (u.stats?.promptTokens ?? 0) +
                                    (u.stats?.completionTokens ?? 0),
                                  0,
                                )}
                              </Text>
                            </View>
                          </View>
                        )}
                        {users.length === 0 ? (
                          <Text style={s.small}>{t("No registered users yet.")}</Text>
                        ) : (
                          users.map((u) => (
                            <View
                              key={u.userId}
                              style={{
                                borderTopWidth: 1,
                                borderTopColor: theme.line,
                                paddingTop: 10,
                                gap: 8,
                              }}
                            >
                              <View style={s.between}>
                                <View style={{ gap: 2, flex: 1 }}>
                                  <Text
                                    style={{ fontSize: 13.5, fontWeight: "600", color: theme.text }}
                                  >
                                    {u.displayName} (@{u.username})
                                  </Text>
                                  <Text style={[s.small, { color: theme.muted }]}>
                                    {t(u.role === "admin" ? "Admin" : "User")} ·{" "}
                                    {t(u.status === "active" ? "Active" : "Disabled")} ·{" "}
                                    {u.stats?.hasOwnKey
                                      ? `${u.stats.llmProvider}/${u.stats.llmModel}`
                                      : u.role === "admin"
                                        ? t("Server key")
                                        : t("No key")}
                                  </Text>
                                  {u.stats && (
                                    <Text style={[s.small, { color: theme.muted }]}>
                                      {t("Threads")}: {u.stats.threads} · {t("Tasks")}:{" "}
                                      {u.stats.tasks} · {t("Memories")}: {u.stats.memories} ·{" "}
                                      {t("Files")}: {u.stats.files} · {t("Calls")}:{" "}
                                      {u.stats.requests} · ≈
                                      {u.stats.promptTokens + u.stats.completionTokens} tok
                                    </Text>
                                  )}
                                </View>
                                <View style={[s.row, { gap: 6, flexWrap: "wrap" }]}>
                                  <Button
                                    small
                                    disabled={busy || u.userId === me.owner}
                                    onPress={() =>
                                      void patchManagedUser(u.username, {
                                        status: u.status === "active" ? "disabled" : "active",
                                      })
                                    }
                                  >
                                    {t(u.status === "active" ? "Disable" : "Enable")}
                                  </Button>
                                  <Button
                                    small
                                    disabled={busy || u.userId === me.owner}
                                    onPress={() =>
                                      void patchManagedUser(u.username, {
                                        role: u.role === "admin" ? "user" : "admin",
                                      })
                                    }
                                  >
                                    {t(u.role === "admin" ? "Set user" : "Set admin")}
                                  </Button>
                                  <Button
                                    small
                                    onPress={() => {
                                      setResetUser(resetUser === u.username ? null : u.username);
                                      setResetPassword("");
                                    }}
                                  >
                                    {t("Reset password")}
                                  </Button>
                                </View>
                              </View>
                              {resetUser === u.username && (
                                <View style={[s.row, { gap: 8 }]}>
                                  <View style={{ flex: 1 }}>
                                    <Field
                                      label={t("New password")}
                                      value={resetPassword}
                                      onChangeText={setResetPassword}
                                      secureTextEntry
                                    />
                                  </View>
                                  <Button
                                    small
                                    primary
                                    disabled={busy || resetPassword.length < 8}
                                    onPress={() =>
                                      void patchManagedUser(u.username, { password: resetPassword })
                                    }
                                  >
                                    {t("Save")}
                                  </Button>
                                </View>
                              )}
                            </View>
                          ))
                        )}
                      </View>
                    </>
                  )}
                </View>
              )}

              {tab === "evals" && (
                <View
                  style={{ backgroundColor: "#F6F6F7", borderRadius: 16, padding: 18, gap: 12 }}
                >
                  <Text style={{ fontSize: 14, fontWeight: "600", color: colors.text }}>
                    {t("CapyMate Eval Dashboard")}
                  </Text>
                  <Text style={s.muted}>
                    {t("Inspect real TTFT, TPOT, KV-Cache hit curves, traces, and suite scores.")}
                  </Text>
                  <View style={[s.row, { gap: 8 }]}>
                    <Button small primary icon={ExternalLink} onPress={openEvalDashboard}>
                      {t("Open /eval-dashboard")}
                    </Button>
                    <Button small onPress={jumpToConsole}>
                      {t("Open in Console")}
                    </Button>
                  </View>
                </View>
              )}
            </ScrollView>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
