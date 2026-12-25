import { StatusBar } from "expo-status-bar";
import {
  Bell,
  Check,
  Equal,
  FileText,
  FlaskConical,
  LayoutGrid,
  Lightbulb,
  type LucideIcon,
  Menu,
  MessageCircle,
  Search,
  Shapes,
  SquareCheck,
  SquarePlus,
  X,
} from "lucide-react-native";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Modal,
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
import { API_URL, FuseApi, fetchMe, getApiUrl, setApiUrl } from "./src/api";
import { AuthScreen } from "./src/auth-screen";
import { readAuthPrefs, writeAuthPrefs } from "./src/auth-storage";
import { ChatScreen, WorkspaceTools } from "./src/chat";
import { ChatClientProvider } from "./src/chat-client";
import { CompanionPanel, type PersonaEditKind, PersonaEditorModal } from "./src/companion-panel";
import { ComputerEntry } from "./src/computer";
import { ComputerDraftProvider } from "./src/computer-drafts";
import { ControlConsoleScreen } from "./src/console";
import { DesktopThreadsDrawer } from "./src/desktop-threads-drawer";
import { Details } from "./src/details";
import { initializeLanguage, t, useLanguage } from "./src/i18n";
import { InterviewsScreen } from "./src/interviews";
import { type LibraryCategory, LibraryScreen } from "./src/library-screen";
import { BrowserScreen, CalendarScreen, FilesScreen, MailScreen } from "./src/screens";
import { SettingsModal } from "./src/settings-modal";
import { SpacesScreen } from "./src/spaces";
import { useTheme } from "./src/theme";
import { ThreadsProvider, ThreadsSheet, useFuseThread } from "./src/threads";
import { Button, colors, ErrorNotice, IconButton, Mascot, s } from "./src/ui";
import { type Detail, useWorkspace, WorkspaceContext } from "./src/workspace";

function RailIconButton({
  icon: Icon,
  label,
  shortcut,
  active = false,
  role = "button",
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  shortcut?: string;
  active?: boolean;
  role?: "button" | "tab";
  onPress: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const theme = useTheme();
  return (
    <View style={{ position: "relative", alignItems: "center", justifyContent: "center" }}>
      <Pressable
        accessibilityRole={role}
        accessibilityLabel={t(label)}
        accessibilityState={role === "tab" ? { selected: active } : undefined}
        onPress={onPress}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        style={({ pressed }) => ({
          width: 38,
          height: 38,
          borderRadius: 19,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: active
            ? theme.active
            : hovered
              ? theme.hover
              : pressed
                ? theme.active
                : "transparent",
          transform: [{ scale: pressed ? 0.94 : 1 }],
        })}
      >
        <Icon
          size={19}
          strokeWidth={active ? 2.1 : 1.75}
          color={active ? theme.text : theme.muted}
        />
      </Pressable>
      {hovered && Platform.OS === "web" && (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: 48,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingHorizontal: 10,
            paddingVertical: 5,
            borderRadius: 11,
            backgroundColor: theme.tooltipBg,
            borderWidth: 1,
            borderColor: theme.tooltipBorder,
            shadowColor: "#11191C",
            shadowOffset: { width: 0, height: 4 },
            shadowOpacity: theme.isDark ? 0.35 : 0.09,
            shadowRadius: 14,
            zIndex: 999,
            ...({ whiteSpace: "nowrap" } as Record<string, string>),
          }}
        >
          <Text style={{ fontSize: 12.5, fontWeight: "500", color: theme.text }}>{t(label)}</Text>
          {!!shortcut && (
            <Text style={{ fontSize: 12, fontWeight: "400", color: theme.muted }}>{shortcut}</Text>
          )}
        </View>
      )}
    </View>
  );
}

const nav: { id: Section; label: string; icon: LucideIcon }[] = [
  { id: "chat", label: "Chat", icon: MessageCircle },
  { id: "activity", label: "Activity", icon: FileText },
  { id: "ideas", label: "Ideas", icon: Lightbulb },
  { id: "goals", label: "Goals", icon: SquareCheck },
  { id: "apps", label: "Library", icon: Shapes },
];
const desktopTopNav: { id: Section; label: string; icon: LucideIcon }[] = [
  { id: "activity", label: "Activity", icon: FileText },
  { id: "ideas", label: "Ideas", icon: Lightbulb },
  { id: "goals", label: "Goals", icon: SquareCheck },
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
    title: "Library",
    subtitle: "Files, spaces, media and workspace resources.",
  },
  connections: { title: "Library", subtitle: "Files, spaces and resources." },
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
  const [activeApiUrl, setActiveApiUrl] = useState(API_URL);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const prefs = await readAuthPrefs();
        const url = prefs.apiUrl ? setApiUrl(prefs.apiUrl) : getApiUrl();
        if (alive) setActiveApiUrl(url);
        if (prefs.token) {
          try {
            await fetchMe(prefs.token);
            if (alive) setToken(prefs.token);
          } catch {
            await writeAuthPrefs({ apiUrl: prefs.apiUrl });
            if (alive) setError("Session expired. Sign in again.");
          }
        }
      } finally {
        if (alive) setBusy(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);
  const handleAuthenticated = useCallback(async (nextToken: string) => {
    setError("");
    setToken(nextToken);
    const prefs = await readAuthPrefs();
    await writeAuthPrefs({ ...prefs, token: nextToken });
  }, []);
  const handleServerUrlChange = useCallback(async (nextUrl: string) => {
    const normalized = setApiUrl(nextUrl);
    setActiveApiUrl(normalized);
    const prefs = await readAuthPrefs();
    await writeAuthPrefs({ ...prefs, apiUrl: normalized });
  }, []);
  const handleSignOut = useCallback(() => {
    const current = token;
    setToken("");
    void (async () => {
      if (current) {
        await fetch(`${getApiUrl()}/api/session`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${current}` },
        }).catch(() => undefined);
      }
      const prefs = await readAuthPrefs();
      await writeAuthPrefs({ apiUrl: prefs.apiUrl });
    })();
  }, [token]);
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      {busy ? (
        <SafeAreaView
          style={{
            flex: 1,
            backgroundColor: colors.canvas,
            justifyContent: "center",
            alignItems: "center",
            gap: 16,
          }}
        >
          <Mascot size={64} />
          <ActivityIndicator color={colors.blueDark} />
        </SafeAreaView>
      ) : token ? (
        <ChatClientProvider apiUrl={activeApiUrl} token={token}>
          <WorkspaceApp token={token} onSignOut={handleSignOut} />
        </ChatClientProvider>
      ) : (
        <AuthScreen
          initialApiUrl={activeApiUrl}
          initialError={error}
          onServerUrlChange={handleServerUrlChange}
          onAuthenticated={handleAuthenticated}
        />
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

function WorkspaceApp({ token, onSignOut }: { token: string; onSignOut: () => void }) {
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
              onSignOut={onSignOut}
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
  onSignOut,
}: {
  detail?: Detail;
  toast: string;
  clearToast: () => void;
  error: string;
  prompt?: { id: number; text: string };
  onSignOut: () => void;
}) {
  useLanguage();
  const theme = useTheme();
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
  const [focusDrawerSearch, setFocusDrawerSearch] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [spacePlaceholderOpen, setSpacePlaceholderOpen] = useState(false);
  const [personaEditKind, setPersonaEditKind] = useState<PersonaEditKind>(null);
  const [personaRefreshToken, setPersonaRefreshToken] = useState(0);
  const [avatarHovered, setAvatarHovered] = useState(false);
  const [centerAvatarHovered, setCenterAvatarHovered] = useState(false);
  useEffect(() => {
    if (Platform.OS === "web" && typeof document !== "undefined") {
      document.documentElement.style.colorScheme = theme.isDark ? "dark" : "light";
      document.body.style.backgroundColor = theme.canvas;
    }
  }, [theme.canvas, theme.isDark]);
  const { width } = useWindowDimensions();
  const desktop = width >= 960;
  const showInspector = desktop && inspectorOpen;
  const isLibraryView =
    desktop &&
    (section === "apps" || section === "spaces" || section === "files" || section === "browser");
  const libraryInitialCategory: LibraryCategory =
    section === "spaces"
      ? "spaces"
      : section === "files"
        ? "documents"
        : section === "browser"
          ? "system"
          : "images";
  const goDesktop = useCallback(
    (next: Section) => {
      if (next !== "chat") {
        setThreadsOpen(false);
        setFocusDrawerSearch(false);
      }
      navigate(next);
    },
    [navigate],
  );
  useEffect(() => {
    if (Platform.OS !== "web" || !desktop) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === "j") {
        event.preventDefault();
        goDesktop("chat");
      } else if (mod && event.key.toLowerCase() === "k") {
        event.preventDefault();
        navigate("chat");
        setFocusDrawerSearch(true);
        setThreadsOpen(true);
      } else if (mod && event.key === ",") {
        event.preventDefault();
        setSettingsOpen((prev) => !prev);
      } else if (event.key === "Escape") {
        setSettingsOpen(false);
        setSpacePlaceholderOpen(false);
        setPersonaEditKind(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [desktop, goDesktop, navigate]);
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
      <SafeAreaView
        style={{ flex: 1, backgroundColor: desktop ? theme.canvas : colors.canvas }}
        edges={["top", "bottom"]}
      >
        <View style={{ flex: 1, flexDirection: desktop ? "row" : "column" }}>
          {desktop && (
            <View
              style={{
                width: 56,
                backgroundColor: theme.rail,
                borderRightWidth: 1,
                borderRightColor: theme.line,
                alignItems: "center",
                justifyContent: "space-between",
                paddingVertical: 14,
                zIndex: 60,
                overflow: "visible",
              }}
            >
              <View style={{ alignItems: "center", gap: 6, overflow: "visible" }}>
                <View
                  style={{
                    height: 42,
                    justifyContent: "center",
                    alignItems: "center",
                    marginBottom: 4,
                  }}
                >
                  {section !== "chat" && (
                    <View
                      style={{
                        position: "relative",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t(agentName)}
                        onPress={() => goDesktop("chat")}
                        onHoverIn={() => setAvatarHovered(true)}
                        onHoverOut={() => setAvatarHovered(false)}
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: 18,
                          overflow: "hidden",
                          backgroundColor: "#F3F4F6",
                          borderWidth: 1,
                          borderColor: "#E5E7EB",
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Mascot size={34} variant={data?.identity.avatar} />
                      </Pressable>
                      {avatarHovered && Platform.OS === "web" && (
                        <View
                          pointerEvents="none"
                          style={{
                            position: "absolute",
                            left: 46,
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 6,
                            paddingHorizontal: 10,
                            paddingVertical: 5,
                            borderRadius: 11,
                            backgroundColor: "#FFFFFF",
                            borderWidth: 1,
                            borderColor: "#EBEBED",
                            shadowColor: "#11191C",
                            shadowOffset: { width: 0, height: 4 },
                            shadowOpacity: 0.09,
                            shadowRadius: 14,
                            zIndex: 999,
                            ...({ whiteSpace: "nowrap" } as Record<string, string>),
                          }}
                        >
                          <Text style={{ fontSize: 12.5, fontWeight: "500", color: colors.text }}>
                            {t(agentName)}
                          </Text>
                          <Text style={{ fontSize: 12, color: "#737A80" }}>Ctrl+J</Text>
                        </View>
                      )}
                    </View>
                  )}
                </View>

                <RailIconButton
                  icon={MessageCircle}
                  label="Chat"
                  shortcut="Ctrl+J"
                  role="tab"
                  active={section === "chat"}
                  onPress={() => goDesktop("chat")}
                />
                <RailIconButton
                  icon={Search}
                  label="Search"
                  shortcut="Ctrl+K"
                  onPress={() => {
                    navigate("chat");
                    setFocusDrawerSearch(true);
                    setThreadsOpen(true);
                  }}
                />
                {desktopTopNav.map((item) => (
                  <RailIconButton
                    key={item.id}
                    icon={item.icon}
                    label={item.label}
                    role="tab"
                    active={section === item.id}
                    onPress={() => goDesktop(item.id)}
                  />
                ))}

                <View
                  style={{
                    width: 20,
                    height: 1,
                    backgroundColor: "#E5E7EB",
                    marginVertical: 6,
                  }}
                />

                <RailIconButton
                  icon={LayoutGrid}
                  label="Library"
                  role="tab"
                  active={isLibraryView}
                  onPress={() => goDesktop("apps")}
                />
                <RailIconButton
                  icon={SquarePlus}
                  label="Create space"
                  onPress={() => setSpacePlaceholderOpen(true)}
                />
              </View>

              <View style={{ alignItems: "center", gap: 6, overflow: "visible" }}>
                <RailIconButton
                  icon={Equal}
                  label="Settings"
                  shortcut="Ctrl+,"
                  active={settingsOpen}
                  onPress={() => setSettingsOpen(true)}
                />
              </View>
            </View>
          )}

          {desktop && section === "chat" && threadsOpen && (
            <DesktopThreadsDrawer
              focusSearch={focusDrawerSearch}
              onClose={() => {
                setThreadsOpen(false);
                setFocusDrawerSearch(false);
              }}
            />
          )}

          <View
            style={{
              flex: 1,
              minWidth: 0,
              backgroundColor: desktop ? theme.canvas : colors.canvas,
            }}
          >
            {desktop ? (
              !isLibraryView && (
                <View
                  style={{
                    height: section === "chat" ? 64 : 56,
                    paddingHorizontal: 18,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    backgroundColor: theme.canvas,
                    zIndex: 10,
                  }}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("Toggle conversations")}
                    onPress={() => {
                      if (section !== "chat") {
                        navigate("chat");
                        setFocusDrawerSearch(false);
                        setThreadsOpen(true);
                        return;
                      }
                      setFocusDrawerSearch(false);
                      setThreadsOpen((prev) => !prev);
                    }}
                    style={({ pressed }) => ({
                      height: 36,
                      paddingHorizontal: 14,
                      borderRadius: 18,
                      backgroundColor:
                        threadsOpen && section === "chat" ? theme.active : theme.pillBg,
                      borderWidth: 1,
                      borderColor: theme.pillBorder,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                      shadowColor: "#11191C",
                      shadowOffset: { width: 0, height: 2 },
                      shadowOpacity: theme.isDark ? 0.25 : 0.04,
                      shadowRadius: 8,
                      opacity: pressed ? 0.78 : 1,
                    })}
                  >
                    <Menu size={14} color={theme.text} />
                    <Text style={{ fontSize: 13.5, fontWeight: "600", color: theme.text }}>
                      {section === "chat" ? t("Chat") : t(title?.title)}
                    </Text>
                  </Pressable>

                  {section === "chat" && !showInspector && (
                    <View
                      pointerEvents="box-none"
                      style={{
                        position: "absolute",
                        left: 0,
                        right: 0,
                        top: 12,
                        alignItems: "center",
                        zIndex: 20,
                      }}
                    >
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t("Toggle companion panel")}
                        onPress={() => setInspectorOpen(true)}
                        onHoverIn={() => setCenterAvatarHovered(true)}
                        onHoverOut={() => setCenterAvatarHovered(false)}
                        style={({ pressed }) => ({
                          width: 40,
                          height: 40,
                          borderRadius: 20,
                          overflow: "hidden",
                          backgroundColor: theme.subtle,
                          borderWidth: 1,
                          borderColor: theme.pillBorder,
                          alignItems: "center",
                          justifyContent: "center",
                          shadowColor: "#11191C",
                          shadowOffset: { width: 0, height: 2 },
                          shadowOpacity: theme.isDark ? 0.3 : 0.06,
                          shadowRadius: 8,
                          opacity: pressed ? 0.8 : 1,
                        })}
                      >
                        <Mascot size={38} variant={data?.identity.avatar} />
                      </Pressable>
                      {centerAvatarHovered && Platform.OS === "web" && (
                        <View
                          pointerEvents="none"
                          style={{
                            marginTop: 6,
                            alignItems: "center",
                            paddingHorizontal: 11,
                            paddingVertical: 5,
                            borderRadius: 12,
                            backgroundColor: theme.tooltipBg,
                            borderWidth: 1,
                            borderColor: theme.tooltipBorder,
                            shadowColor: "#11191C",
                            shadowOffset: { width: 0, height: 4 },
                            shadowOpacity: theme.isDark ? 0.35 : 0.09,
                            shadowRadius: 14,
                          }}
                        >
                          <Text style={{ fontSize: 12, fontWeight: "600", color: theme.text }}>
                            {t(agentName)}
                          </Text>
                          {activeTask && (
                            <Text
                              numberOfLines={1}
                              style={{ fontSize: 11, color: theme.muted, maxWidth: 190 }}
                            >
                              {status}
                            </Text>
                          )}
                        </View>
                      )}
                    </View>
                  )}

                  <View style={[s.row, { gap: 8 }]}>
                    {section === "chat" && pending > 0 && (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t("Notifications, {0} unread or pending", {
                          "0": pending,
                        })}
                        onPress={() => open({ type: "notifications" })}
                        style={({ pressed }) => ({
                          height: 36,
                          width: 36,
                          borderRadius: 18,
                          backgroundColor: theme.pillBg,
                          borderWidth: 1,
                          borderColor: theme.pillBorder,
                          alignItems: "center",
                          justifyContent: "center",
                          opacity: pressed ? 0.75 : 1,
                        })}
                      >
                        <Bell size={15} color={theme.text} />
                        <View
                          pointerEvents="none"
                          style={{
                            width: 7,
                            height: 7,
                            borderRadius: 4,
                            position: "absolute",
                            top: 7,
                            right: 8,
                            backgroundColor: colors.blueDark,
                          }}
                        />
                      </Pressable>
                    )}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t("Console")}
                      onPress={() => goDesktop("console")}
                      style={({ pressed }) => ({
                        height: 36,
                        paddingHorizontal: 13,
                        borderRadius: 18,
                        backgroundColor: section === "console" ? theme.active : theme.pillBg,
                        borderWidth: 1,
                        borderColor: theme.pillBorder,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 6,
                        shadowColor: "#11191C",
                        shadowOffset: { width: 0, height: 2 },
                        shadowOpacity: theme.isDark ? 0.25 : 0.04,
                        shadowRadius: 8,
                        opacity: pressed ? 0.78 : 1,
                      })}
                    >
                      <FlaskConical size={14} color={theme.text} />
                      <Text style={{ fontSize: 13, fontWeight: "500", color: theme.text }}>
                        {t("Console")}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              )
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
              {isLibraryView ? (
                <LibraryScreen
                  key={libraryInitialCategory}
                  initialCategory={libraryInitialCategory}
                />
              ) : (
                section !== "chat" && (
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
                    <Text
                      style={[
                        s.title,
                        {
                          fontSize: desktop ? 28 : 25,
                          fontWeight: "700",
                          letterSpacing: -0.6,
                          color: desktop ? theme.text : colors.text,
                          marginBottom: desktop ? 20 : 22,
                        },
                      ]}
                    >
                      {t(title?.title)}
                    </Text>
                    <ErrorNotice error={error} />
                    <Screen />
                  </ScrollView>
                )
              )}
              <View
                style={{
                  display: section === "chat" ? "flex" : "none",
                  flex: 1,
                  width: "100%",
                  maxWidth: desktop ? 780 : 760,
                  alignSelf: "center",
                  paddingHorizontal: desktop ? 24 : 17,
                  paddingTop: desktop ? 6 : 0,
                  paddingBottom: desktop ? 14 : 0,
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

          {showInspector && (
            <CompanionPanel
              onClose={() => setInspectorOpen(false)}
              onOpenSettings={() => setSettingsOpen(true)}
              onEditPersona={(kind) => setPersonaEditKind(kind)}
              refreshToken={personaRefreshToken}
            />
          )}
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
        {!desktop && threadsOpen && <ThreadsSheet onClose={() => setThreadsOpen(false)} />}
        <SettingsModal
          visible={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          onSignOut={onSignOut}
          onOpenPersona={(kind) => setPersonaEditKind(kind)}
        />
        <PersonaEditorModal
          kind={personaEditKind}
          onClose={() => setPersonaEditKind(null)}
          onSaved={() => setPersonaRefreshToken((n) => n + 1)}
        />
        <Modal
          visible={spacePlaceholderOpen}
          transparent
          animationType="fade"
          onRequestClose={() => setSpacePlaceholderOpen(false)}
        >
          <Pressable onPress={() => setSpacePlaceholderOpen(false)} style={s.modalShade}>
            <Pressable
              onPress={() => {}}
              style={[s.sheet, { maxWidth: 420, padding: 24, gap: 12, backgroundColor: "#FFFFFF" }]}
            >
              <Text style={{ fontSize: 17, fontWeight: "700", color: colors.text }}>
                {t("Create space")}
              </Text>
              <Text style={s.muted}>
                {t("Custom spaces are paused for now while the design is being decided.")}
              </Text>
              <Button
                small
                primary
                onPress={() => setSpacePlaceholderOpen(false)}
                style={{ alignSelf: "flex-end", marginTop: 4 }}
              >
                {t("Got it")}
              </Button>
            </Pressable>
          </Pressable>
        </Modal>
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
