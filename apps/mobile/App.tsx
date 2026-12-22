import { StatusBar } from "expo-status-bar";
import {
  Bell,
  Check,
  FlaskConical,
  Lightbulb,
  type LucideIcon,
  Menu,
  MessageCircle,
  PanelRight,
  PanelsTopLeft,
  Shapes,
  SquareCheck,
  X,
} from "lucide-react-native";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Platform,
  Pressable,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import type { Section, Workspace } from "../../packages/domain/src";
import {
  AgentActivityScreen,
  AgentStatus,
  AppsScreen,
  GoalsScreen,
  IdeasScreen,
} from "./src/agent-ui";
import { AgentWorkspaceProvider, useAgentWorkspace } from "./src/agent-workspace";
import { API_URL, createSession, FuseApi } from "./src/api";
import { ChatScreen, WorkspaceTools } from "./src/chat";
import { ChatClientProvider } from "./src/chat-client";
import { CompanionPanel } from "./src/companion-panel";
import { ComputerEntry } from "./src/computer";
import { ComputerDraftProvider } from "./src/computer-drafts";
import { ControlConsoleScreen } from "./src/console";
import { Details } from "./src/details";
import { initializeLanguage, t, useLanguage } from "./src/i18n";
import { InterviewsScreen } from "./src/interviews";
import { BrowserScreen, CalendarScreen, FilesScreen, MailScreen } from "./src/screens";
import { SpacesScreen } from "./src/spaces";
import { ThreadsProvider, ThreadsSheet, useFuseThread } from "./src/threads";
import { Button, Card, colors, ErrorNotice, Field, IconButton, Mascot, s } from "./src/ui";
import { type Detail, useWorkspace, WorkspaceContext } from "./src/workspace";

const nav: { id: Section; label: string; icon: LucideIcon }[] = [
  { id: "chat", label: "Chat", icon: MessageCircle },
  { id: "activity", label: "Activity", icon: PanelsTopLeft },
  { id: "ideas", label: "Ideas", icon: Lightbulb },
  { id: "goals", label: "Goals", icon: SquareCheck },
  { id: "apps", label: "Apps", icon: Shapes },
];
const titles: Partial<Record<Section, { title: string; subtitle: string }>> = {
  spaces: { title: "Spaces", subtitle: "Your saved pages and mini apps." },
  activity: { title: "Activity", subtitle: "Plans, progress, decisions and results." },
  ideas: { title: "Ideas", subtitle: "Useful next steps, grounded in your world." },
  goals: {
    title: "Goals",
    subtitle: "Longer-term goals and things to keep an eye on.",
  },
  apps: {
    title: "Apps",
    subtitle: "Connections, capabilities and what your agent remembers.",
  },
  connections: { title: "Apps", subtitle: "Connections and capabilities." },
  mail: { title: "Mail", subtitle: "The conversations behind your work." },
  calendar: { title: "Calendar", subtitle: "Time for what matters." },
  browser: { title: "Browser", subtitle: "Your connected browsing sessions." },
  files: { title: "Files", subtitle: "Documents, forms and filled copies." },
  interviews: { title: "Interviews", subtitle: "Invitations, reschedules and source evidence." },
  console: {
    title: "Agent Console",
    subtitle: "Memory, proactive dispatch, webhooks, governance, and localization.",
  },
};
export default function App() {
  const language = useLanguage();
  useEffect(() => {
    void initializeLanguage();
  }, []);
  useEffect(() => {
    if (Platform.OS === "web") {
      document.documentElement.lang = language;
      document.title =
        language === "zh-CN"
          ? "CapyMate — 你的卡皮巴拉 AI 管家"
          : "CapyMate — your calm AI buddy & butler";
    }
  }, [language]);
  const [token, setToken] = useState("");
  const [accessKey, setAccessKey] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const connect = useCallback(async (key?: string) => {
    setBusy(true);
    setError("");
    try {
      const session = await createSession(key);
      setToken(session.token);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    void connect();
  }, [connect]);
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      {token ? (
        <ChatClientProvider apiUrl={API_URL} token={token}>
          <WorkspaceApp token={token} />
        </ChatClientProvider>
      ) : (
        <SafeAreaView
          style={{
            flex: 1,
            backgroundColor: colors.canvas,
            justifyContent: "center",
            alignItems: "center",
            padding: 24,
          }}
        >
          <View style={{ width: "100%", maxWidth: 420, gap: 22, alignItems: "center" }}>
            <Mascot size={72} />
            <Text
              style={{ fontSize: 32, color: colors.text, letterSpacing: -1, fontWeight: "500" }}
            >
              {t("Welcome to CapyMate.")}
            </Text>
            <Text style={[s.muted, { textAlign: "center" }]}>
              {t("A little room for your day.")}
            </Text>
            {busy ? (
              <ActivityIndicator color={colors.blueDark} />
            ) : (
              <Card style={{ width: "100%" }}>
                <ErrorNotice error={error} />
                <Field
                  label={t("Workspace access key")}
                  value={accessKey}
                  onChangeText={setAccessKey}
                  secureTextEntry
                  placeholder={t("Required for a live workspace")}
                />
                <Button primary onPress={() => void connect(accessKey || undefined)}>
                  {t("Open workspace")}
                </Button>
                <Text style={[s.small, { marginTop: 15 }]}>
                  {t(
                    "Local workspaces open without a key. Make sure your CapyMate server is running at{0}{1}.",
                    { "0": " ", "1": API_URL },
                  )}
                </Text>
              </Card>
            )}
          </View>
        </SafeAreaView>
      )}
    </SafeAreaProvider>
  );
}
const deepLinkSections = new Set<Section>([
  "chat",
  "activity",
  "ideas",
  "goals",
  "apps",
  "console",
  "interviews",
  "spaces",
  "mail",
  "calendar",
  "browser",
  "files",
]);

function initialSection(): Section {
  if (Platform.OS === "web" && typeof window !== "undefined") {
    const param = new URLSearchParams(window.location.search).get("section") as Section | null;
    if (param && deepLinkSections.has(param)) return param;
  }
  return "chat";
}

function WorkspaceApp({ token }: { token: string }) {
  useLanguage();
  const api = useMemo(() => new FuseApi(token), [token]);
  const [workspace, setWorkspace] = useState<Workspace>();
  const [section, setSection] = useState<Section>(initialSection);
  const [detail, setDetail] = useState<Detail>();
  const [toast, setToast] = useState("");
  const [error, setError] = useState("");
  const [prompt, setPrompt] = useState<{ id: number; text: string }>();
  const refresh = useCallback(async () => {
    const snapshot = await api.request<Workspace>("/api/workspace");
    setWorkspace(snapshot);
    setError("");
  }, [api]);
  useEffect(() => {
    void refresh().catch((e) => setError(String(e)));
  }, [refresh]);
  useEffect(() => {
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") void refresh().catch((e) => setError(String(e)));
    });
    return () => listener.remove();
  }, [refresh]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 5500);
    return () => clearTimeout(timer);
  }, [toast]);
  const navigate = useCallback(
    (next: Section) =>
      setSection(next === "today" ? "chat" : next === "connections" ? "apps" : next),
    [],
  );
  const open = useCallback((next: Detail) => setDetail(next), []);
  const close = useCallback(() => setDetail(undefined), []);
  const ask = useCallback((text: string) => {
    setPrompt({ id: Date.now(), text });
    setSection("chat");
  }, []);
  if (!workspace)
    return (
      <SafeAreaView
        style={{
          flex: 1,
          backgroundColor: colors.canvas,
          alignItems: "center",
          justifyContent: "center",
          padding: 24,
          gap: 18,
        }}
      >
        <Mascot size={56} />
        {error ? (
          <>
            <ErrorNotice error={error} />
            <Button onPress={() => void refresh().catch((e) => setError(String(e)))}>
              {t("Try again")}
            </Button>
          </>
        ) : (
          <>
            <ActivityIndicator color={colors.blueDark} />
            <Text style={s.muted}>{t("Opening your workspace…")}</Text>
          </>
        )}
      </SafeAreaView>
    );
  return (
    <WorkspaceContext.Provider
      value={{ workspace, api, section, navigate, refresh, open, close, notify: setToast, ask }}
    >
      <AgentWorkspaceProvider>
        <ComputerDraftProvider key={token}>
          <ThreadsProvider>
            <WorkspaceShell
              detail={t(detail)}
              toast={toast}
              clearToast={() => setToast("")}
              error={error}
              prompt={prompt}
            />
          </ThreadsProvider>
        </ComputerDraftProvider>
      </AgentWorkspaceProvider>
    </WorkspaceContext.Provider>
  );
}
function WorkspaceShell({
  detail,
  toast,
  clearToast,
  error,
  prompt,
}: {
  detail?: Detail;
  toast: string;
  clearToast: () => void;
  error: string;
  prompt?: { id: number; text: string };
}) {
  useLanguage();
  const { workspace, section, navigate, open } = useWorkspace();
  const { data } = useAgentWorkspace();
  const {
    selection,
    visited,
    mainId,
    loading: threadsLoading,
    error: threadsError,
    retry: retryThreads,
    enabled: richThreads,
  } = useFuseThread();
  const [threadsOpen, setThreadsOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const { width } = useWindowDimensions();
  const desktop = width >= 960;
  const showInspector = width >= 1120 && inspectorOpen;
  const pending =
    (data?.notifications.filter((n) => !n.read).length || 0) +
    workspace.actions.filter((a) => a.status === "awaiting_review").length;
  const activeTask =
    data?.tasks.find(
      (task) => task.status === "waiting_approval" || task.status === "waiting_input",
    ) || data?.tasks.find((task) => task.status === "running");
  const agentName = data?.identity.name || "CapyMate";
  const status = activeTask
    ? activeTask.status === "waiting_approval"
      ? `Ready to review · ${activeTask.title}`
      : activeTask.status === "waiting_input"
        ? `Needs your input · ${activeTask.title}`
        : activeTask.plan.find((step) => step.status === "running")?.title || activeTask.title
    : data?.tasks.some((task) => task.status === "queued")
      ? "Picking up your next task…"
      : "Here when you need me";
  const title = titles[section] || titles.apps;
  const Screen =
    section === "spaces"
      ? SpacesScreen
      : section === "console"
        ? ControlConsoleScreen
        : section === "mail"
          ? MailScreen
          : section === "calendar"
            ? CalendarScreen
            : section === "browser"
              ? BrowserScreen
              : section === "interviews"
                ? InterviewsScreen
                : section === "files"
                  ? FilesScreen
                  : section === "activity"
                    ? AgentActivityScreen
                    : section === "ideas"
                      ? IdeasScreen
                      : section === "goals"
                        ? GoalsScreen
                        : AppsScreen;
  const utility = [
    "mail",
    "calendar",
    "browser",
    "files",
    "interviews",
    "spaces",
    "console",
  ].includes(section);
  return (
    <>
      <WorkspaceTools />
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.canvas }} edges={["top", "bottom"]}>
        <View style={{ flex: 1, flexDirection: desktop ? "row" : "column" }}>
          {desktop && (
            <View
              style={{
                width: 62,
                backgroundColor: "#FFFFFF",
                borderRightWidth: 1,
                borderRightColor: colors.line,
                alignItems: "center",
                justifyContent: "space-between",
                paddingVertical: 14,
              }}
            >
              <View style={{ alignItems: "center", gap: 6 }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t(agentName)}
                  onPress={() => navigate("chat")}
                  style={{ marginBottom: 10 }}
                >
                  <Mascot size={36} variant={data?.identity.avatar} />
                </Pressable>
                {[...nav, { id: "console" as Section, label: "Console", icon: FlaskConical }].map(
                  (item) => {
                    const active =
                      section === item.id ||
                      (item.id === "apps" && utility && section !== "console");
                    return (
                      <Pressable
                        key={item.id}
                        accessibilityRole="tab"
                        accessibilityLabel={t(item.label)}
                        accessibilityState={{ selected: active }}
                        onPress={() => navigate(item.id)}
                        style={({ pressed }) => ({
                          width: 42,
                          height: 42,
                          borderRadius: 13,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor: active ? "#EEF2F6" : "transparent",
                          opacity: pressed ? 0.7 : 1,
                        })}
                      >
                        <item.icon
                          size={20}
                          strokeWidth={active ? 2.1 : 1.75}
                          color={active ? colors.text : colors.muted}
                        />
                      </Pressable>
                    );
                  },
                )}
              </View>
              <View style={{ alignItems: "center", gap: 6 }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("Open conversations and menu")}
                  onPress={() => setThreadsOpen(true)}
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 12,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Menu size={20} color={colors.muted} />
                </Pressable>
                <View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("Notifications, {0} unread or pending", { "0": pending })}
                    onPress={() => open({ type: "notifications" })}
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: 12,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Bell size={20} color={colors.muted} />
                  </Pressable>
                  {pending > 0 && (
                    <View
                      pointerEvents="none"
                      style={{
                        width: 7,
                        height: 7,
                        borderRadius: 4,
                        position: "absolute",
                        top: 8,
                        right: 9,
                        backgroundColor: colors.blueDark,
                      }}
                    />
                  )}
                </View>
              </View>
            </View>
          )}

          <View style={{ flex: 1, minWidth: 0, backgroundColor: colors.canvas }}>
            {desktop ? (
              <View
                style={{
                  height: 56,
                  borderBottomWidth: 1,
                  borderBottomColor: colors.line,
                  paddingHorizontal: 20,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  backgroundColor: "#FFFFFF",
                }}
              >
                <View style={[s.row, { gap: 10 }]}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("Open conversations and menu")}
                    onPress={() => setThreadsOpen(true)}
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 10,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Menu size={18} color={colors.text} />
                  </Pressable>
                  <Text
                    style={{
                      fontSize: 15.5,
                      fontWeight: "600",
                      color: colors.text,
                      letterSpacing: -0.2,
                    }}
                  >
                    {section === "chat" ? t("Chat") : t(title?.title)}
                  </Text>
                </View>
                <View style={[s.row, { gap: 8 }]}>
                  {section === "chat" && <ComputerEntry />}
                  {width >= 1120 && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t("Toggle companion panel")}
                      onPress={() => setInspectorOpen((prev) => !prev)}
                      style={{
                        width: 34,
                        height: 34,
                        borderRadius: 10,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: showInspector ? "#F0F1F2" : "transparent",
                      }}
                    >
                      <PanelRight size={18} color={colors.text} />
                    </Pressable>
                  )}
                </View>
              </View>
            ) : (
              <View
                style={{
                  height: 122,
                  paddingTop: 2,
                  marginHorizontal: 20,
                }}
              >
                <View style={{ position: "absolute", left: 0, top: 16 }}>
                  <IconButton
                    icon={Menu}
                    label={t("Open conversations and menu")}
                    onPress={() => setThreadsOpen(true)}
                  />
                </View>
                <View pointerEvents="box-none" style={{ alignItems: "center", gap: 1 }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("Open {0} activity and approvals", { "0": agentName })}
                    onPress={() => navigate("activity")}
                    style={({ pressed }) => ({
                      alignItems: "center",
                      maxWidth: "70%",
                      opacity: pressed ? 0.65 : 1,
                    })}
                  >
                    <Mascot size={49} variant={data?.identity.avatar} />
                    <Text
                      style={{
                        fontSize: 16,
                        fontWeight: "600",
                        color: colors.text,
                        letterSpacing: -0.4,
                      }}
                    >
                      {t(agentName)}
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={{ fontSize: 11, color: colors.muted, marginBottom: 6 }}
                    >
                      {t(status)}
                    </Text>
                  </Pressable>
                  {section === "chat" && <ComputerEntry />}
                </View>
                <View style={{ position: "absolute", right: 0, top: 16 }}>
                  <IconButton
                    icon={Bell}
                    label={t("Notifications, {0} unread or pending", { "0": pending })}
                    onPress={() => open({ type: "notifications" })}
                  />
                  {pending > 0 && (
                    <View
                      pointerEvents="none"
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: 4,
                        position: "absolute",
                        top: 7,
                        right: 9,
                        backgroundColor: colors.blueDark,
                      }}
                    />
                  )}
                </View>
              </View>
            )}

            <View style={{ flex: 1, minHeight: 0 }}>
              {section !== "chat" && (
                <ScrollView
                  key={section}
                  showsVerticalScrollIndicator={false}
                  contentContainerStyle={{
                    width: "100%",
                    maxWidth: desktop ? 1040 : 760,
                    alignSelf: "center",
                    paddingHorizontal: desktop ? 36 : 22,
                    paddingTop: desktop ? 24 : 0,
                    paddingBottom: 28,
                  }}
                  keyboardShouldPersistTaps="handled"
                >
                  {utility && (
                    <Button
                      small
                      style={{ alignSelf: "flex-start", marginBottom: 18 }}
                      onPress={() => navigate("apps")}
                    >
                      {t("Back to Apps")}
                    </Button>
                  )}
                  <Text style={[s.title, { fontSize: 25, marginBottom: 22 }]}>
                    {t(title?.title)}
                  </Text>
                  <ErrorNotice error={error} />
                  <Screen />
                </ScrollView>
              )}
              <View
                style={{
                  display: section === "chat" ? "flex" : "none",
                  flex: 1,
                  width: "100%",
                  maxWidth: desktop ? 860 : 760,
                  alignSelf: "center",
                  paddingHorizontal: desktop ? 28 : 17,
                  paddingTop: desktop ? 10 : 0,
                }}
              >
                <AgentStatus />
                {richThreads ? (
                  <>
                    <ErrorNotice error={threadsError} />
                    {threadsError ? (
                      <Button onPress={retryThreads}>{t("Retry main chat")}</Button>
                    ) : threadsLoading ? (
                      <ActivityIndicator color={colors.blueDark} />
                    ) : null}
                    {!threadsLoading && selection.id !== mainId && (
                      <Text style={[s.small, { textAlign: "center", marginBottom: 8 }]}>
                        {t("Side chat")}
                      </Text>
                    )}
                    {visited.map((thread) => (
                      <View
                        key={thread.id}
                        style={{ display: selection.id === thread.id ? "flex" : "none", flex: 1 }}
                      >
                        <ChatScreen
                          thread={thread}
                          active={section === "chat" && selection.id === thread.id}
                          prompt={selection.id === thread.id ? prompt : undefined}
                        />
                      </View>
                    ))}
                  </>
                ) : (
                  <ChatScreen prompt={prompt} active={section === "chat"} />
                )}
              </View>
            </View>

            {!desktop && (
              <View
                style={{
                  paddingHorizontal: 22,
                  paddingTop: 10,
                  paddingBottom: 7,
                  alignItems: "center",
                }}
              >
                <View
                  style={{
                    flexDirection: "row",
                    width: "100%",
                    maxWidth: 370,
                    padding: 5,
                    backgroundColor: "#FFF",
                    borderRadius: 40,
                    shadowColor: "#132631",
                    shadowOffset: { width: 0, height: 2 },
                    shadowOpacity: 0.07,
                    shadowRadius: 18,
                    elevation: 3,
                    borderWidth: 1,
                    borderColor: "#F8F8F8",
                  }}
                >
                  {nav.map((item) => {
                    const active = section === item.id || (item.id === "apps" && utility);
                    return (
                      <Pressable
                        key={item.id}
                        accessibilityRole="tab"
                        accessibilityLabel={t(item.label)}
                        accessibilityState={{ selected: active }}
                        onPress={() => navigate(item.id)}
                        style={{
                          flex: 1,
                          height: 47,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor: active ? "#F0F1F2" : "transparent",
                          borderRadius: 28,
                        }}
                      >
                        <item.icon size={23} strokeWidth={1.8} color={colors.text} />
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            )}
          </View>

          {showInspector && <CompanionPanel />}
        </View>
        {!!toast && (
          <View
            pointerEvents="box-none"
            style={{ position: "absolute", bottom: 94, left: 20, right: 20, alignItems: "center" }}
          >
            <View
              style={[
                s.row,
                {
                  gap: 10,
                  padding: 14,
                  backgroundColor: colors.text,
                  borderRadius: 20,
                  maxWidth: 560,
                },
              ]}
            >
              <Check size={16} color={colors.blue} />
              <Text style={{ color: "#FFF", fontSize: 13, flexShrink: 1 }}>{t(toast)}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("Dismiss notification")}
                onPress={clearToast}
              >
                <X size={16} color="#FFF" />
              </Pressable>
            </View>
          </View>
        )}
        {threadsOpen && <ThreadsSheet onClose={() => setThreadsOpen(false)} />}
        {detail && (
          <Details
            key={
              detail.type === "task"
                ? detail.taskId
                : detail.type === "file"
                  ? detail.file.id
                  : detail.type === "browser"
                    ? detail.browser.id
                    : detail.type === "mail"
                      ? detail.mail.id
                      : detail.type === "review"
                        ? detail.action.id
                        : detail.type === "email"
                          ? JSON.stringify(detail.draft)
                          : detail.type === "event"
                            ? detail.event?.id || "event-new"
                            : detail.type
            }
            detail={t(detail)}
          />
        )}
      </SafeAreaView>
    </>
  );
}
