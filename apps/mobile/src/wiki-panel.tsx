import { BookOpen, FilePlus2, RefreshCw, Search, ShieldAlert } from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type {
  WikiCompileStats,
  WikiExternalSyncResult,
  WikiIngestResult,
  WikiLintReport,
  WikiOverview,
  WikiPageDetail,
  WikiSearchHit,
} from "../../../packages/domain/src/wiki";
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
import { useWorkspace } from "./workspace";

const kindTints: Record<string, string> = {
  topic: colors.sky,
  entity: colors.lavender,
  index: colors.green,
  log: "#F1F2F3",
  source: colors.orange,
};

export function WikiPanel() {
  useLanguage();
  const { api, notify } = useWorkspace();
  const [overview, setOverview] = useState<WikiOverview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [createStubs, setCreateStubs] = useState(true);
  const [lastStats, setLastStats] = useState<WikiCompileStats | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchHits, setSearchHits] = useState<WikiSearchHit[] | null>(null);
  const [activePage, setActivePage] = useState<WikiPageDetail | null>(null);

  const loadOverview = useCallback(async () => {
    setError("");
    try {
      const data = await api.request<WikiOverview>("/api/wiki/overview");
      setOverview(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [api]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  async function runAction(fn: () => Promise<void>, successMessage?: string) {
    setBusy(true);
    setError("");
    try {
      await fn();
      await loadOverview();
      if (successMessage) notify(t(successMessage));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function openPage(path: string) {
    setBusy(true);
    setError("");
    try {
      const detail = await api.request<WikiPageDetail>(
        `/api/wiki/page?path=${encodeURIComponent(path)}`,
      );
      setActivePage(detail);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function runSearch() {
    setBusy(true);
    setError("");
    try {
      const res = await api.request<{ hits: WikiSearchHit[] }>(
        `/api/wiki/search?q=${encodeURIComponent(searchQuery.trim())}`,
      );
      setSearchHits(res.hits);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: 16 }}>
      <ErrorNotice error={error} />

      <Card style={{ gap: 12 }}>
        <View style={s.between}>
          <SectionHeading title={t("Personal LLM Wiki")} />
          <View style={[s.row, { gap: 6, flexWrap: "wrap" }]}>
            <Chip tint={overview?.enabled ? colors.green : "#F1F2F3"}>
              {overview?.enabled ? t("Plugin enabled") : t("Plugin disabled")}
            </Chip>
            <Button
              small
              busy={busy}
              onPress={() =>
                void runAction(async () => {
                  const res = await api.request<WikiExternalSyncResult>(
                    "/api/wiki/sync-external",
                    {},
                  );
                  if (!res.configured) {
                    notify(
                      t("Set WIKI_EXTERNAL_VAULT_DIR on the server to sync an external vault."),
                    );
                  } else {
                    notify(
                      t("Synced vault: {0} new, {1} skipped, {2} pages.", {
                        0: res.importedCount,
                        1: res.skippedCount,
                        2: res.pagesSynced,
                      }),
                    );
                  }
                })
              }
            >
              {t("Sync external vault")}
            </Button>
            <Button small icon={RefreshCw} busy={busy} onPress={() => void loadOverview()}>
              {t("Refresh")}
            </Button>
          </View>
        </View>
        <Text style={s.muted}>
          {t(
            "Obsidian-compatible 3-layer Markdown knowledge base (SCHEMA.md + immutable raw/ + compiled wiki/). No vector database required.",
          )}
        </Text>
        <CheckRow
          label={t("Enable LLM Wiki tools in chat")}
          checked={Boolean(overview?.enabled)}
          onPress={() => {
            const next = !overview?.enabled;
            void runAction(
              async () => {
                await api.request("/api/wiki/toggle", { enabled: next });
              },
              next ? "LLM Wiki enabled." : "LLM Wiki disabled.",
            );
          }}
        />
        {overview && (
          <View style={{ gap: 8 }}>
            <View style={[s.row, { gap: 8, flexWrap: "wrap" }]}>
              <Chip tint={colors.orange}>{t("Raw sources: {0}", { 0: overview.totalRaw })}</Chip>
              <Chip tint={colors.sky}>{t("Compiled pages: {0}", { 0: overview.totalPages })}</Chip>
              <Chip tint={overview.lint.brokenLinks.length ? colors.orange : colors.green}>
                {t("Broken links: {0}", { 0: overview.lint.brokenLinks.length })}
              </Chip>
              <Chip tint={overview.lint.conflicts.length ? colors.orange : colors.green}>
                {t("Conflicts: {0}", { 0: overview.lint.conflicts.length })}
              </Chip>
            </View>
            <Text selectable style={s.small}>
              {t("Vault path: {0}", { 0: overview.rootDir })}
            </Text>
          </View>
        )}
      </Card>

      <Card style={{ gap: 12 }}>
        <SectionHeading title={t("Ingest & compile raw source")} />
        <Field
          label={t("Source title")}
          value={title}
          onChangeText={setTitle}
          placeholder={t("e.g. KV-Cache optimization notes")}
        />
        <Field
          label={t("Tags (comma separated)")}
          value={tagsText}
          onChangeText={setTagsText}
          placeholder={t("agent, memory, paper")}
        />
        <Field
          label={t("Markdown content")}
          value={content}
          onChangeText={setContent}
          placeholder={t("Paste notes, interview prep, or paper takeaways here...")}
          multiline
        />
        <CheckRow
          label={t("Auto-create stub pages for unresolved [[links]]")}
          checked={createStubs}
          onPress={() => setCreateStubs(!createStubs)}
        />
        <Button
          primary
          small
          icon={FilePlus2}
          busy={busy}
          disabled={!title.trim() || !content.trim()}
          onPress={() =>
            void runAction(async () => {
              const tags = tagsText
                .split(/[,，]/)
                .map((item) => item.trim())
                .filter(Boolean);
              const res = await api.request<WikiIngestResult>("/api/wiki/ingest", {
                title: title.trim(),
                content: content.trim(),
                tags,
                useModel: true,
                createStubEntities: createStubs,
              });
              setLastStats(res.compileStats ?? null);
              setTitle("");
              setContent("");
              setTagsText("");
              if (res.updatedPages[0]) {
                await openPage(res.updatedPages[0].path);
              }
            }, "Source compiled into wiki.")
          }
        >
          {t("Compile into Wiki")}
        </Button>
        {lastStats && (
          <View style={[s.row, { gap: 8, flexWrap: "wrap" }]}>
            <Chip tint={colors.sky}>
              {t("Related read: {0}", { 0: lastStats.relatedPagesRead })}
            </Chip>
            <Chip tint={colors.green}>
              {t("Backlinks added: {0}", { 0: lastStats.backlinksAdded })}
            </Chip>
            <Chip tint={colors.lavender}>
              {t("Stubs created: {0}", { 0: lastStats.stubsCreated })}
            </Chip>
            <Chip tint={lastStats.conflictsFound ? colors.orange : colors.green}>
              {t("Conflicts found: {0}", { 0: lastStats.conflictsFound })}
            </Chip>
          </View>
        )}
      </Card>

      <Card style={{ gap: 12 }}>
        <View style={s.between}>
          <SectionHeading title={t("Browse & search wiki")} />
          <Button
            small
            icon={ShieldAlert}
            busy={busy}
            onPress={() =>
              void runAction(async () => {
                const report = await api.request<WikiLintReport>("/api/wiki/lint", {});
                notify(
                  t("Wiki audit: {0} broken links, {1} conflicts.", {
                    0: report.brokenLinks.length,
                    1: report.conflicts.length,
                  }),
                );
              })
            }
          >
            {t("Run wiki lint")}
          </Button>
        </View>
        <View style={[s.row, { gap: 8, flexWrap: "wrap", alignItems: "flex-end" }]}>
          <View style={{ flex: 1, minWidth: 200 }}>
            <Field
              label={t("Search wiki")}
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder={t("Search topic, entity, or tag")}
            />
          </View>
          <Button small icon={Search} busy={busy} onPress={() => void runSearch()}>
            {t("Search")}
          </Button>
        </View>

        {searchHits && (
          <View style={{ gap: 8 }}>
            {searchHits.length === 0 ? (
              <Empty
                icon={BookOpen}
                title={t("No matching wiki pages.")}
                detail={t("Ingest a source note above or try a different keyword.")}
              />
            ) : (
              searchHits.map((hit) => (
                <Pressable
                  key={hit.path}
                  onPress={() => void openPage(hit.path)}
                  style={{
                    backgroundColor: colors.canvas,
                    padding: 12,
                    borderRadius: 14,
                    gap: 4,
                  }}
                >
                  <View style={[s.row, { gap: 6, flexWrap: "wrap" }]}>
                    <Chip tint={kindTints[hit.kind] ?? colors.sky}>{hit.kind}</Chip>
                    <Text style={{ fontWeight: "600", color: colors.text }}>{hit.title}</Text>
                    <Text style={s.small}>{hit.path}</Text>
                  </View>
                  <Text style={s.muted}>{hit.snippet}</Text>
                </Pressable>
              ))
            )}
          </View>
        )}

        <View style={[s.row, { gap: 8, flexWrap: "wrap" }]}>
          <Button small icon={BookOpen} onPress={() => void openPage("SCHEMA.md")}>
            SCHEMA.md
          </Button>
          {(overview?.pages ?? []).map((page) => (
            <Pressable
              key={page.path}
              onPress={() => void openPage(page.path)}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 12,
                backgroundColor: kindTints[page.kind] ?? colors.canvas,
              }}
            >
              <Text style={s.small}>{page.title}</Text>
            </Pressable>
          ))}
        </View>

        {activePage && (
          <View
            style={{
              gap: 8,
              backgroundColor: colors.canvas,
              padding: 14,
              borderRadius: 16,
            }}
          >
            <View style={[s.row, { gap: 6, flexWrap: "wrap" }]}>
              <Chip tint={kindTints[activePage.kind] ?? colors.sky}>{activePage.kind}</Chip>
              <Text style={{ fontWeight: "700", color: colors.text }}>{activePage.title}</Text>
              <Text style={s.small}>{activePage.path}</Text>
            </View>
            <Text selectable style={s.small}>
              {activePage.content}
            </Text>
          </View>
        )}
      </Card>
    </View>
  );
}
