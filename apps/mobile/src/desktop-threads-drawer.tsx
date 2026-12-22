import {
  Archive,
  FileText,
  Mail,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  X,
} from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  type TextStyle,
  View,
} from "react-native";
import type { ChatThreadSummary } from "../../../packages/domain/src/chat";
import { t, useLanguage } from "./i18n";
import { useTheme } from "./theme";
import { useFuseThread } from "./threads";
import { colors, ErrorNotice, s } from "./ui";
import { useWorkspace } from "./workspace";

const noFocusRing =
  Platform.OS === "web" ? ({ outlineStyle: "none" } as unknown as TextStyle) : undefined;

/**
 * Muse-style slide-in left thread & search drawer for desktop Web.
 * Anchored immediately next to the 56px slim icon rail.
 */
export function DesktopThreadsDrawer({
  focusSearch = false,
  onClose,
}: {
  focusSearch?: boolean;
  onClose: () => void;
}) {
  useLanguage();
  const theme = useTheme();
  const { enabled, selection, visited, mainId, select, start } = useFuseThread();
  const { workspace, api, open } = useWorkspace();
  const inputRef = useRef<TextInput>(null);
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [archived, setArchived] = useState(false);
  const [savedThreads, setSavedThreads] = useState<ChatThreadSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<string>();
  const [draftName, setDraftName] = useState("");

  const loadThreads = useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    setError("");
    try {
      const res = await api.request<{ threads: ChatThreadSummary[] }>(
        "/api/threads?includeArchived=true&limit=50",
      );
      setSavedThreads(res.threads ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [api, enabled]);

  useEffect(() => {
    void loadThreads();
  }, [loadThreads]);

  useEffect(() => {
    if (focusSearch) {
      const timer = setTimeout(() => inputRef.current?.focus(), 60);
      return () => clearTimeout(timer);
    }
  }, [focusSearch]);

  const q = query.trim().toLowerCase();

  const localVisited = !archived
    ? visited.filter(
        (item) => item.id !== mainId && !savedThreads.some((saved) => saved.id === item.id),
      )
    : [];

  const filteredSaved = savedThreads.filter(
    (thread) =>
      thread.id !== mainId &&
      thread.archived === archived &&
      (!q || (thread.name || "").toLowerCase().includes(q)),
  );

  const matchingMail = q
    ? workspace.mail
        .filter(
          (m) =>
            m.subject.toLowerCase().includes(q) ||
            m.sender.toLowerCase().includes(q) ||
            m.body.toLowerCase().includes(q),
        )
        .slice(0, 5)
    : [];

  const matchingFiles = q
    ? workspace.files.filter((f) => f.name.toLowerCase().includes(q)).slice(0, 5)
    : [];

  async function renameThread(id: string) {
    if (!draftName.trim()) return;
    try {
      await api.request(
        `/api/threads/${encodeURIComponent(id)}`,
        { name: draftName.trim() },
        "PATCH",
      );
      setEditing(undefined);
      await loadThreads();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function toggleArchive(thread: ChatThreadSummary) {
    try {
      await api.request(
        `/api/threads/${encodeURIComponent(thread.id)}`,
        { archived: !thread.archived },
        "PATCH",
      );
      await loadThreads();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <View
      style={{
        width: 262,
        backgroundColor: theme.surface,
        borderRightWidth: 1,
        borderRightColor: theme.line,
        paddingHorizontal: 12,
        paddingTop: 14,
        paddingBottom: 14,
        gap: 10,
      }}
    >
      <View style={[s.row, { gap: 6 }]}>
        <View
          style={{
            flex: 1,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            height: 36,
            borderRadius: 18,
            paddingHorizontal: 12,
            borderWidth: 1.5,
            borderColor: focused ? "#4A9EF5" : theme.inputBorder,
            backgroundColor: theme.surface,
          }}
        >
          <Search size={14} color={theme.muted} />
          <TextInput
            ref={inputRef}
            value={query}
            onChangeText={setQuery}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholder={t("Search")}
            placeholderTextColor={theme.muted}
            style={{
              flex: 1,
              fontSize: 13.5,
              color: theme.text,
              paddingVertical: 0,
              ...noFocusRing,
            }}
          />
          {!!query && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("Clear search")}
              onPress={() => setQuery("")}
            >
              <X size={13} color={colors.muted} />
            </Pressable>
          )}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("Conversation options")}
          onPress={() => setMenuOpen((prev) => !prev)}
          style={({ pressed }) => ({
            width: 30,
            height: 30,
            borderRadius: 15,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: menuOpen || pressed ? "#F1F2F3" : "transparent",
          })}
        >
          <MoreHorizontal size={16} color={colors.muted} />
        </Pressable>
      </View>

      {menuOpen && (
        <View
          style={{
            backgroundColor: "#FFFFFF",
            borderRadius: 14,
            borderWidth: 1,
            borderColor: "#E8EAEC",
            padding: 6,
            gap: 2,
          }}
        >
          <Pressable
            onPress={() => {
              setArchived((prev) => !prev);
              setMenuOpen(false);
            }}
            style={{ paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8 }}
          >
            <Text style={{ fontSize: 12.5, color: colors.text }}>
              {archived ? t("Show active") : t("Archived")}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => {
              setMenuOpen(false);
              void loadThreads();
            }}
            style={[s.row, { gap: 6, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8 }]}
          >
            <RefreshCw size={12} color={colors.muted} />
            <Text style={{ fontSize: 12.5, color: colors.text }}>{t("Refresh")}</Text>
          </Pressable>
          <Pressable
            onPress={onClose}
            style={{ paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8 }}
          >
            <Text style={{ fontSize: 12.5, color: colors.muted }}>{t("Collapse drawer")}</Text>
          </Pressable>
        </View>
      )}

      <ErrorNotice error={error} />

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 4 }}>
        <Pressable
          accessibilityRole="button"
          onPress={() => select({ id: mainId, existing: true })}
          style={({ pressed }) => ({
            height: 38,
            borderRadius: 12,
            paddingHorizontal: 12,
            justifyContent: "center",
            backgroundColor:
              selection.id === mainId ? theme.active : pressed ? theme.hover : "transparent",
          })}
        >
          <Text style={{ fontSize: 13.5, fontWeight: "600", color: theme.text }}>
            {t("Main chat")}
          </Text>
        </Pressable>

        {enabled && (
          <View style={{ marginTop: 6, gap: 3 }}>
            <View style={[s.between, { paddingHorizontal: 12, paddingVertical: 6 }]}>
              <Text style={{ fontSize: 12, fontWeight: "600", color: colors.muted }}>
                {archived ? t("Archived") : t("Side chats")}
              </Text>
              {!archived && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("New side chat")}
                  onPress={() => start()}
                  style={({ pressed }) => ({
                    width: 24,
                    height: 24,
                    borderRadius: 12,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: pressed ? "#ECEEEF" : "transparent",
                  })}
                >
                  <Plus size={15} color={colors.muted} />
                </Pressable>
              )}
            </View>

            {loading && <ActivityIndicator size="small" color={colors.blueDark} />}

            {localVisited.map((item, idx) => (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                onPress={() => select(item)}
                style={{
                  height: 36,
                  borderRadius: 10,
                  paddingHorizontal: 12,
                  justifyContent: "center",
                  backgroundColor: selection.id === item.id ? "#F0F1F2" : "transparent",
                }}
              >
                <Text numberOfLines={1} style={{ fontSize: 13, color: colors.text }}>
                  {t("Side chat {0}", { 0: idx + 1 })}
                </Text>
              </Pressable>
            ))}

            {filteredSaved.map((thread) => {
              const active = selection.id === thread.id;
              return (
                <View key={thread.id} style={{ gap: 4 }}>
                  {editing === thread.id ? (
                    <View
                      style={[
                        s.row,
                        {
                          gap: 6,
                          paddingHorizontal: 8,
                          paddingVertical: 4,
                          borderRadius: 10,
                          backgroundColor: "#F6F7F8",
                        },
                      ]}
                    >
                      <TextInput
                        value={draftName}
                        onChangeText={setDraftName}
                        autoFocus
                        onSubmitEditing={() => void renameThread(thread.id)}
                        style={{ flex: 1, fontSize: 13, color: colors.text, ...noFocusRing }}
                      />
                      <Pressable onPress={() => void renameThread(thread.id)}>
                        <Text style={{ fontSize: 12, fontWeight: "600", color: colors.blueDark }}>
                          {t("Save")}
                        </Text>
                      </Pressable>
                      <Pressable onPress={() => setEditing(undefined)}>
                        <X size={13} color={colors.muted} />
                      </Pressable>
                    </View>
                  ) : (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => select({ id: thread.id, existing: true })}
                      style={({ pressed }) => ({
                        minHeight: 36,
                        borderRadius: 10,
                        paddingHorizontal: 12,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 8,
                        backgroundColor: active ? "#F0F1F2" : pressed ? "#F6F7F8" : "transparent",
                      })}
                    >
                      <MessageCircle
                        size={13}
                        color={active ? colors.text : colors.muted}
                        style={{ opacity: 0.7 }}
                      />
                      <Text
                        numberOfLines={1}
                        style={{
                          flex: 1,
                          fontSize: 13,
                          fontWeight: active ? "600" : "400",
                          color: colors.text,
                        }}
                      >
                        {t(thread.name || "Untitled conversation")}
                      </Text>
                      {active && (
                        <View style={[s.row, { gap: 4 }]}>
                          <Pressable
                            accessibilityLabel={t("Rename")}
                            onPress={() => {
                              setEditing(thread.id);
                              setDraftName(thread.name || "");
                            }}
                          >
                            <Pencil size={12} color={colors.muted} />
                          </Pressable>
                          <Pressable
                            accessibilityLabel={thread.archived ? t("Restore") : t("Archive")}
                            onPress={() => void toggleArchive(thread)}
                          >
                            <Archive size={12} color={colors.muted} />
                          </Pressable>
                        </View>
                      )}
                    </Pressable>
                  )}
                </View>
              );
            })}

            {!loading && !filteredSaved.length && !localVisited.length && (
              <Text
                style={{ fontSize: 12, color: colors.muted, paddingHorizontal: 12, paddingTop: 4 }}
              >
                {q ? t("No matching conversations.") : t("No side chats yet.")}
              </Text>
            )}
          </View>
        )}

        {!!matchingMail.length && (
          <View
            style={{
              marginTop: 12,
              paddingTop: 10,
              borderTopWidth: 1,
              borderTopColor: "#F0F1F2",
              gap: 4,
            }}
          >
            <Text
              style={{
                fontSize: 11.5,
                fontWeight: "600",
                color: colors.muted,
                paddingHorizontal: 12,
              }}
            >
              {t("Mail")}
            </Text>
            {matchingMail.map((mail) => (
              <Pressable
                key={mail.id}
                onPress={() => open({ type: "mail", mail })}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingHorizontal: 12,
                  paddingVertical: 7,
                  borderRadius: 10,
                  backgroundColor: pressed ? "#F6F7F8" : "transparent",
                })}
              >
                <Mail size={13} color={colors.muted} />
                <Text numberOfLines={1} style={{ flex: 1, fontSize: 12.5, color: colors.text }}>
                  {mail.subject}
                </Text>
              </Pressable>
            ))}
          </View>
        )}

        {!!matchingFiles.length && (
          <View
            style={{
              marginTop: 10,
              paddingTop: 10,
              borderTopWidth: 1,
              borderTopColor: "#F0F1F2",
              gap: 4,
            }}
          >
            <Text
              style={{
                fontSize: 11.5,
                fontWeight: "600",
                color: colors.muted,
                paddingHorizontal: 12,
              }}
            >
              {t("Files")}
            </Text>
            {matchingFiles.map((file) => (
              <Pressable
                key={file.id}
                onPress={() => open({ type: "file", file })}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingHorizontal: 12,
                  paddingVertical: 7,
                  borderRadius: 10,
                  backgroundColor: pressed ? "#F6F7F8" : "transparent",
                })}
              >
                <FileText size={13} color={colors.muted} />
                <Text numberOfLines={1} style={{ flex: 1, fontSize: 12.5, color: colors.text }}>
                  {file.name}
                </Text>
              </Pressable>
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  );
}
