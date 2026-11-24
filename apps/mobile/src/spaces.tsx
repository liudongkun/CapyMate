import { Code2, FolderOpen, Plus, RefreshCw, Save, Sparkles } from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import type { CreativeSpace, SpaceState, SpaceSummary } from "../../../packages/domain/src/spaces";
import { getLocale, t, useLanguage } from "./i18n";
import SpaceFrame from "./SpaceFrame";
import { Button, colors, Empty, ErrorNotice, Field, LinkRow, Sheet, s } from "./ui";
import { useWorkspace } from "./workspace";

function useSpaces() {
  const { api } = useWorkspace();
  const [spaces, setSpaces] = useState<SpaceSummary[]>([]);
  const [error, setError] = useState("");
  const refresh = useCallback(async () => {
    try {
      const next = await api.request<SpaceSummary[]>("/api/spaces");
      setSpaces(next);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [api]);
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const next = await api.request<SpaceSummary[]>("/api/spaces");
        if (active) {
          setSpaces(next);
          setError("");
        }
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : String(e));
      }
    };
    void load();
    const timer = setInterval(() => void load(), 10000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [api]);
  return { spaces, error, refresh };
}

export function SpacesMenu({ onClose }: { onClose: () => void }) {
  useLanguage();
  const { open, navigate } = useWorkspace();
  const { spaces, error } = useSpaces();
  return (
    <View style={{ gap: 8, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 18 }}>
      <Text style={s.muted}>{t("Spaces")}</Text>
      {spaces.slice(0, 12).map((space) => (
        <LinkRow
          key={space.id}
          icon={FolderOpen}
          title={space.title}
          onPress={() => {
            onClose();
            open({ type: "space", spaceId: space.id });
          }}
        />
      ))}
      <Button
        small
        icon={Plus}
        onPress={() => {
          onClose();
          open({ type: "space-create" });
        }}
      >
        {t("Create space")}
      </Button>
      {spaces.length > 0 && (
        <Button
          small
          onPress={() => {
            onClose();
            navigate("spaces");
          }}
        >
          {t("All spaces")}
        </Button>
      )}
      <ErrorNotice error={error} />
    </View>
  );
}

export function SpacesScreen() {
  useLanguage();
  const { open, ask } = useWorkspace();
  const { spaces, error, refresh } = useSpaces();
  return (
    <View style={{ gap: 18 }}>
      <Text style={s.muted}>{t("Create a small app, save it here, and keep using it.")}</Text>
      <View style={[s.row, { gap: 10, flexWrap: "wrap" }]}>
        <Button primary icon={Plus} onPress={() => open({ type: "space-create" })}>
          {t("Create space")}
        </Button>
        <Button
          icon={Sparkles}
          onPress={() =>
            ask(
              t(
                "Create a space for a daily planner with time blocks, todos and notes. Use a white, gray and blue style and persist its data with the space bridge.",
              ),
            )
          }
        >
          {t("Create with chat")}
        </Button>
        <Button small icon={RefreshCw} onPress={() => void refresh().catch(() => {})}>
          {t("Refresh")}
        </Button>
      </View>
      <ErrorNotice error={error} />
      {spaces.map((space) => (
        <Pressable
          key={space.id}
          accessibilityRole="button"
          accessibilityLabel={t("Open space: {0}", { 0: space.title })}
          onPress={() => open({ type: "space", spaceId: space.id })}
          style={({ pressed }) => ({
            padding: 20,
            gap: 8,
            backgroundColor: pressed ? "#F5F8FD" : "#FFF",
            borderWidth: 1,
            borderColor: "#ECEEF1",
            borderRadius: 10,
          })}
        >
          <FolderOpen size={24} color="#3488FF" />
          <Text style={s.heading}>{space.title}</Text>
          {!!space.description && <Text style={s.muted}>{space.description}</Text>}
          <Text style={s.small}>
            {t("Updated {0} · version {1}", {
              0: new Date(space.updatedAt).toLocaleString(getLocale()),
              1: space.revision,
            })}
          </Text>
        </Pressable>
      ))}
      {!spaces.length && !error && (
        <Empty
          icon={FolderOpen}
          title={t("Your first space")}
          detail={t(
            "Start with a blank page or daily planner, or ask your assistant to build something for you.",
          )}
        />
      )}
    </View>
  );
}

export function SpaceCreator() {
  useLanguage();
  const { api, close, open } = useWorkspace();
  const [title, setTitle] = useState("");
  const [template, setTemplate] = useState<"blank" | "daily">("blank");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function create() {
    setBusy(true);
    setError("");
    try {
      const result = await api.request<CreativeSpace>("/api/spaces", {
        title: title.trim(),
        template,
      });
      open({ type: "space", spaceId: result.id });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet title={t("Create space")} onClose={close}>
      <Field
        label="Space name"
        value={title}
        onChangeText={setTitle}
        maxLength={80}
        placeholder={t("For example: Daily planner")}
      />
      <Text style={[s.heading, { marginBottom: 12 }]}>{t("Start from")}</Text>
      <View style={[s.row, { gap: 10, marginBottom: 18, flexWrap: "wrap" }]}>
        <Button primary={template === "blank"} onPress={() => setTemplate("blank")}>
          {t("Blank page")}
        </Button>
        <Button
          primary={template === "daily"}
          onPress={() => {
            setTemplate("daily");
            if (!title) setTitle(t("Daily planner"));
          }}
        >
          {t("Daily planner")}
        </Button>
      </View>
      <ErrorNotice error={error} />
      <Button
        primary
        icon={Plus}
        busy={busy}
        disabled={!title.trim()}
        onPress={() => void create()}
      >
        {t("Create space")}
      </Button>
    </Sheet>
  );
}

export function SpaceDetail({ spaceId }: { spaceId: string }) {
  useLanguage();
  const { api, close, ask } = useWorkspace();
  const [space, setSpace] = useState<CreativeSpace>();
  const [initialData, setInitialData] = useState<Record<string, unknown>>();
  const [frameKey, setFrameKey] = useState(0);
  const [editor, setEditor] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [html, setHtml] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("Saved");
  const dataRevision = useRef(0);
  const pending = useRef<Record<string, unknown> | null>(null);
  const draining = useRef(false);
  const mounted = useRef(true);
  const load = useCallback(async () => {
    const [next, data] = await Promise.all([
      api.request<CreativeSpace>(`/api/spaces/${spaceId}`),
      api.request<SpaceState>(`/api/spaces/${spaceId}/data`),
    ]);
    if (!mounted.current) return;
    pending.current = null;
    dataRevision.current = data.revision;
    setSpace(next);
    setTitle(next.title);
    setDescription(next.description);
    setHtml(next.html);
    setInitialData(data.value);
    setFrameKey((value) => value + 1);
    setStatus("Saved");
    setError("");
  }, [api, spaceId]);
  useEffect(() => {
    mounted.current = true;
    void load().catch((e) => {
      if (mounted.current) setError(e.message);
    });
    return () => {
      mounted.current = false;
    };
  }, [load]);
  async function saveData(value: Record<string, unknown>) {
    pending.current = value;
    if (draining.current) return;
    draining.current = true;
    if (mounted.current) setStatus("Saving…");
    try {
      while (pending.current) {
        const nextValue = pending.current;
        pending.current = null;
        let saved: SpaceState;
        try {
          saved = await api.request<SpaceState>(`/api/spaces/${spaceId}/data`, {
            revision: dataRevision.current,
            value: nextValue,
          });
        } catch (e) {
          // A successful write may have lost its response. Read before retrying.
          const current = await api.request<SpaceState>(`/api/spaces/${spaceId}/data`);
          if (JSON.stringify(current.value) !== JSON.stringify(nextValue)) throw e;
          saved = current;
        }
        dataRevision.current = saved.revision;
      }
      if (mounted.current) {
        setStatus("Saved");
        setError("");
      }
    } catch (e) {
      if (mounted.current) {
        setStatus("Not saved");
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      draining.current = false;
    }
  }
  async function saveCode() {
    if (!space) return;
    setBusy(true);
    setError("");
    try {
      const next = await api.request<CreativeSpace>(`/api/spaces/${spaceId}`, {
        title,
        description,
        html,
        revision: space.revision,
      });
      setSpace(next);
      setEditor(false);
      const data = await api.request<SpaceState>(`/api/spaces/${spaceId}/data`);
      dataRevision.current = data.revision;
      setInitialData(data.value);
      setFrameKey((value) => value + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet wide title={space?.title ?? t("Space")} subtitle={t(status)} onClose={close}>
      <ErrorNotice error={error} />
      {!space || !initialData ? (
        <ActivityIndicator color={colors.blueDark} />
      ) : (
        <View style={{ gap: 14 }}>
          <View style={[s.row, { gap: 8, flexWrap: "wrap" }]}>
            <Button
              small
              icon={Code2}
              disabled={status === "Saving…"}
              onPress={() => setEditor(!editor)}
            >
              {t(editor ? "Preview" : "Edit space")}
            </Button>
            <Button
              small
              icon={Sparkles}
              onPress={() => {
                close();
                ask(
                  t(
                    "Read space {0} first, then help me improve it. Ask what I want changed before editing.",
                    { 0: spaceId },
                  ),
                );
              }}
            >
              {t("Modify with chat")}
            </Button>
            <Button
              small
              disabled={draining.current}
              onPress={() => void load().catch((e) => setError(e.message))}
            >
              {t("Reload saved version")}
            </Button>
          </View>
          {editor ? (
            <>
              <Field label="Space name" value={title} onChangeText={setTitle} maxLength={80} />
              <Field
                label="Description"
                value={description}
                onChangeText={setDescription}
                maxLength={500}
              />
              <Text style={s.small}>
                {t(
                  "Use self-contained HTML. Read window.openfuseSpace.state and call window.openfuseSpace.save(object) to save app data.",
                )}
              </Text>
              <TextInput
                accessibilityLabel={t("Space HTML")}
                multiline
                value={html}
                onChangeText={setHtml}
                maxLength={150000}
                autoCapitalize="none"
                autoCorrect={false}
                style={{
                  minHeight: 350,
                  maxHeight: 520,
                  borderWidth: 1,
                  borderColor: colors.line,
                  borderRadius: 8,
                  padding: 12,
                  fontFamily: "monospace",
                  fontSize: 13,
                  color: colors.text,
                  backgroundColor: "#FFF",
                  textAlignVertical: "top",
                }}
              />
              <Button
                primary
                icon={Save}
                busy={busy}
                disabled={!title.trim() || !html.trim()}
                onPress={() => void saveCode()}
              >
                {t("Save space")}
              </Button>
            </>
          ) : (
            <SpaceFrame
              key={`${spaceId}:${frameKey}`}
              html={space.html}
              initialState={initialData}
              onChange={(value) => void saveData(value)}
              onError={(message) => {
                setError(message);
                setStatus("Not saved");
              }}
            />
          )}
        </View>
      )}
    </Sheet>
  );
}
