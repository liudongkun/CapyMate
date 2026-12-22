import {
  Archive,
  CalendarDays,
  FileText,
  MessageCircle,
  Monitor,
  Plus,
  RefreshCw,
  Settings2,
} from "lucide-react-native";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import type { ChatThreadSummary } from "../../../packages/domain/src/chat";
import { t, useLanguage } from "./i18n";
import { SpacesMenu } from "./spaces";
import { Button, colors, ErrorNotice, Field, LinkRow, Sheet, s } from "./ui";
import { useWorkspace } from "./workspace";

function newThreadId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export type Selection = { id: string; existing: boolean };

const ThreadContext = createContext<{
  enabled: boolean;
  selection: Selection;
  visited: Selection[];
  mainId: string;
  loading: boolean;
  error: string;
  retry: () => void;
  select: (selection: Selection) => void;
  start: () => void;
  claimPrompt: (id: number) => boolean;
} | null>(null);

export function ThreadsProvider({ children }: { children: ReactNode }) {
  useLanguage();
  const { workspace, navigate, api } = useWorkspace();
  const handledPrompt = useRef(0);
  const enabled = workspace.runtime.richThreads === true;
  const [selection, setSelection] = useState<Selection>({ id: "local", existing: false });
  const [visited, setVisited] = useState<Selection[]>([]);
  const [mainId, setMainId] = useState("local");
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setLoading(true);
    setError("");
    void api
      .request<{ threadId: string; existing: boolean }>("/api/main-thread")
      .then((main) => {
        if (!active) return;
        const next = { id: main.threadId, existing: main.existing };
        setMainId(next.id);
        setSelection(next);
        setVisited([next]);
        setLoading(false);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      active = false;
    };
  }, [api, enabled, attempt]);

  function select(next: Selection) {
    setSelection(next);
    setVisited((items) => (items.some((item) => item.id === next.id) ? items : [...items, next]));
    navigate("chat");
  }

  return (
    <ThreadContext.Provider
      value={{
        claimPrompt: (id) => {
          if (handledPrompt.current === id) return false;
          handledPrompt.current = id;
          return true;
        },
        enabled,
        mainId,
        visited,
        loading,
        error,
        retry: () => setAttempt((n) => n + 1),
        selection,
        select,
        start: () => select({ id: newThreadId(), existing: false }),
      }}
    >
      {children}
    </ThreadContext.Provider>
  );
}

export function useFuseThread() {
  const context = useContext(ThreadContext);
  if (!context) throw new Error("Threads provider is unavailable");
  return context;
}

export function ThreadsSheet({ onClose }: { onClose: () => void }) {
  useLanguage();
  const {
    enabled,
    selection,
    visited,
    mainId,
    loading,
    error: mainError,
    retry,
    select,
    start,
  } = useFuseThread();
  const { workspace, api, open, navigate, refresh } = useWorkspace();
  const [savedThreads, setSavedThreads] = useState<ChatThreadSummary[]>([]);
  const [threadsLoading, setThreadsLoading] = useState(false);
  const [threadsError, setThreadsError] = useState("");
  const [mutating, setMutating] = useState(false);
  const [editing, setEditing] = useState<string>();
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [archived, setArchived] = useState(false);

  const loadThreads = useCallback(async () => {
    if (!enabled) return;
    setThreadsLoading(true);
    setThreadsError("");
    try {
      const res = await api.request<{ threads: ChatThreadSummary[] }>(
        "/api/threads?includeArchived=true&limit=50",
      );
      setSavedThreads(res.threads ?? []);
    } catch (e) {
      setThreadsError(e instanceof Error ? e.message : String(e));
    } finally {
      setThreadsLoading(false);
    }
  }, [api, enabled]);

  useEffect(() => {
    void loadThreads();
  }, [loadThreads]);

  async function mutate(action: () => Promise<void>) {
    setError("");
    setMutating(true);
    try {
      await action();
      setEditing(undefined);
      await loadThreads();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setMutating(false);
    }
  }

  function go(section: "calendar" | "files" | "apps" | "interviews" | "spaces") {
    onClose();
    navigate(section);
  }

  return (
    <Sheet
      title={t("CapyMate")}
      subtitle={workspace.mode === "sample" ? t("Your workspace") : t(workspace.profile.name)}
      onClose={onClose}
    >
      <View style={{ gap: 14 }}>
        {enabled && loading ? (
          <>
            <ErrorNotice error={mainError} />
            {mainError ? (
              <Button onPress={retry}>{t("Retry main chat")}</Button>
            ) : (
              <ActivityIndicator color={colors.blueDark} />
            )}
          </>
        ) : enabled ? (
          <>
            <LinkRow
              icon={MessageCircle}
              title={t("Main chat")}
              detail={t("Your ongoing conversation")}
              onPress={() => {
                select({ id: mainId, existing: true });
                onClose();
              }}
            />
            <Button
              primary
              icon={Plus}
              onPress={() => {
                start();
                onClose();
              }}
            >
              {t("New side chat")}
            </Button>
            <View style={[s.between, { marginTop: 12 }]}>
              <Text style={s.heading}>{t("Side chats")}</Text>
              <Button small onPress={() => setArchived(!archived)}>
                {archived ? t("Show active") : t("Archived")}
              </Button>
            </View>
            {threadsLoading && <ActivityIndicator color={colors.blueDark} />}
            <ErrorNotice error={error || threadsError} />
            {!!threadsError && (
              <Button small onPress={() => void loadThreads()}>
                {t("Retry conversations")}
              </Button>
            )}
            {!archived &&
              visited
                .filter(
                  (item) =>
                    item.id !== mainId && !savedThreads.some((saved) => saved.id === item.id),
                )
                .map((item, index) => (
                  <LinkRow
                    key={item.id}
                    icon={MessageCircle}
                    title={t("Side chat {0}", { "0": index + 1 })}
                    detail={t("Open in this app")}
                    onPress={() => {
                      select(item);
                      onClose();
                    }}
                  />
                ))}
            {savedThreads
              .filter((thread) => thread.id !== mainId && thread.archived === archived)
              .map((thread) => (
                <View
                  key={thread.id}
                  style={{
                    paddingVertical: 12,
                    borderBottomWidth: 1,
                    borderBottomColor: colors.line,
                    gap: 10,
                  }}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("Open conversation: {0}", {
                      "0": thread.name || "Untitled conversation",
                    })}
                    accessibilityState={{ selected: selection.id === thread.id }}
                    onPress={() => {
                      select({ id: thread.id, existing: true });
                      onClose();
                    }}
                    style={[s.row, { gap: 10 }]}
                  >
                    <MessageCircle size={19} color={colors.text} />
                    <Text style={[s.text, { flex: 1 }]}>
                      {t(thread.name || "Untitled conversation")}
                    </Text>
                  </Pressable>
                  {editing === thread.id && (
                    <Field label={t("Conversation name")} value={name} onChangeText={setName} />
                  )}
                  <View style={[s.row, { gap: 8 }]}>
                    <Button
                      small
                      disabled={mutating || (editing === thread.id && !name.trim())}
                      onPress={() => {
                        if (editing === thread.id)
                          void mutate(async () => {
                            await api.request(
                              `/api/threads/${encodeURIComponent(thread.id)}`,
                              { name: name.trim() },
                              "PATCH",
                            );
                          });
                        else {
                          setEditing(thread.id);
                          setName(thread.name || "");
                        }
                      }}
                    >
                      {editing === thread.id ? t("Save name") : t("Rename")}
                    </Button>
                    <Button
                      small
                      icon={Archive}
                      disabled={mutating}
                      onPress={() =>
                        void mutate(async () => {
                          await api.request(
                            `/api/threads/${encodeURIComponent(thread.id)}`,
                            { archived: !thread.archived },
                            "PATCH",
                          );
                        })
                      }
                    >
                      {thread.archived ? t("Restore") : t("Archive")}
                    </Button>
                  </View>
                </View>
              ))}
            {!threadsLoading &&
              !threadsError &&
              !savedThreads.some(
                (thread) => thread.id !== mainId && thread.archived === archived,
              ) && (
                <Text style={s.muted}>
                  {archived
                    ? t("No archived conversations.")
                    : t("Keep a separate topic here. Your main chat is always available.")}
                </Text>
              )}
            <Text style={s.small}>
              {t(
                "Side chats keep their own conversation context. Your agent’s saved memory is shared.",
              )}
            </Text>
          </>
        ) : (
          <>
            <LinkRow
              icon={MessageCircle}
              title={t("Main chat")}
              detail={t("Saved in this workspace")}
              onPress={() => {
                navigate("chat");
                onClose();
              }}
            />
            <Text style={s.muted}>
              {t(
                "Your conversation is saved in this workspace. You can manage connections in Apps.",
              )}
            </Text>
          </>
        )}
        <View style={s.divider} />
        <LinkRow
          icon={Plus}
          title={t("Delegate task")}
          detail={t("A plan, document, or spending summary")}
          onPress={() => {
            onClose();
            open({ type: "delegate" });
          }}
        />
        <LinkRow
          icon={Monitor}
          title={t("Agent computer")}
          detail={t("Browser, sessions and documents")}
          onPress={() => {
            onClose();
            open({ type: "computer" });
          }}
        />
        <SpacesMenu onClose={onClose} />
        <LinkRow icon={CalendarDays} title={t("Calendar")} onPress={() => go("calendar")} />
        <LinkRow icon={CalendarDays} title={t("Interviews")} onPress={() => go("interviews")} />
        <LinkRow icon={FileText} title={t("Files")} onPress={() => go("files")} />
        <LinkRow icon={Settings2} title={t("Apps & settings")} onPress={() => go("apps")} />
        <Button small icon={RefreshCw} onPress={() => void mutate(refresh)}>
          {t("Refresh workspace")}
        </Button>
      </View>
    </Sheet>
  );
}
