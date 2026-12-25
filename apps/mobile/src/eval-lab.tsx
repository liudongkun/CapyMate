import {
  Activity,
  Download,
  ExternalLink,
  FlaskConical,
  Play,
  RefreshCw,
} from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import { Linking, Platform, Pressable, Text, View } from "react-native";
import type {
  AgentTraceKind,
  AgentTraceRecord,
  EvalRunRecord,
  EvalSuiteId,
  EvalSuiteSummary,
  TraceExportFormat,
} from "../../../packages/domain/src/evals";
import { getApiUrl } from "./api";
import { t, useLanguage } from "./i18n";
import { Button, Card, Chip, colors, Empty, ErrorNotice, SectionHeading, s } from "./ui";
import { useWorkspace } from "./workspace";

interface EvalOverviewResponse {
  summary: {
    totalSuites: number;
    passedSuites: number;
    liveRunsCount: number;
    traceCount: number;
  };
  suites: EvalSuiteSummary[];
  recentRuns: EvalRunRecord[];
}

interface TracesResponse {
  traces: AgentTraceRecord[];
  stats: {
    total: number;
    byKind: Record<AgentTraceKind, number>;
    avgDurationMs: number;
  };
}

const traceKindTints: Record<AgentTraceKind, string> = {
  chat_turn: colors.blue,
  proactive_event: colors.orange,
  action_gate: colors.lavender,
  eval_run: colors.green,
};

const statusTints: Record<"ok" | "error" | "blocked", string> = {
  ok: colors.green,
  blocked: colors.orange,
  error: "#FBEFED",
};

function shortStamp(iso?: string | null): string {
  if (!iso) return "—";
  return iso.replace("T", " ").slice(0, 19);
}

function downloadJsonOnWeb(filename: string, data: unknown) {
  if (Platform.OS !== "web" || typeof document === "undefined") return;
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function EvalLabPanel() {
  useLanguage();
  const { api, notify } = useWorkspace();
  const [view, setView] = useState<"suites" | "traces">("suites");
  const [overview, setOverview] = useState<EvalOverviewResponse | null>(null);
  const [tracesData, setTracesData] = useState<TracesResponse | null>(null);
  const [traceFilter, setTraceFilter] = useState<AgentTraceKind | "all">("all");
  const [runningSuite, setRunningSuite] = useState<EvalSuiteId | null>(null);
  const [expandedSuite, setExpandedSuite] = useState<string | null>(null);
  const [expandedTrace, setExpandedTrace] = useState<string | null>(null);
  const [exportPreview, setExportPreview] = useState<{
    format: TraceExportFormat;
    json: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const traceQuery = traceFilter === "all" ? "" : `?kind=${traceFilter}`;
      const [ov, tr] = await Promise.all([
        api.request<EvalOverviewResponse>("/api/evals/overview"),
        api.request<TracesResponse>(`/api/evals/traces${traceQuery}`),
      ]);
      setOverview(ov);
      setTracesData(tr);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [api, traceFilter]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function runSuite(suiteId: EvalSuiteId) {
    setRunningSuite(suiteId);
    setError("");
    try {
      const res = await api.request<{ run: EvalRunRecord }>(`/api/evals/run/${suiteId}`, {});
      await loadAll();
      notify(
        t(res.run.passed ? "Eval passed: {0}" : "Eval finished with issues: {0}", {
          0: res.run.scoreSummary,
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunningSuite(null);
    }
  }

  async function exportTraces(format: TraceExportFormat) {
    setLoading(true);
    setError("");
    try {
      const payload = await api.request<Record<string, unknown>>(
        `/api/evals/traces/export?format=${format}`,
      );
      const formatted = JSON.stringify(payload, null, 2);
      setExportPreview({ format, json: formatted.slice(0, 4000) });
      downloadJsonOnWeb(`openfuse-traces-${format}.json`, payload);
      notify(t("Trace bundle exported ({0}).", { 0: format.toUpperCase() }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <View style={{ gap: 16 }}>
      <Card style={{ gap: 12 }}>
        <View style={s.between}>
          <SectionHeading title={t("Agent Eval Lab & Traces")} />
          <View style={[s.row, { gap: 8 }]}>
            <Button
              small
              primary
              icon={ExternalLink}
              onPress={() => {
                const target = `${getApiUrl()}/eval-dashboard`;
                if (Platform.OS === "web" && typeof window !== "undefined") {
                  window.open(target, "_blank", "noopener,noreferrer");
                } else {
                  void Linking.openURL(target);
                }
              }}
            >
              {t("Full-screen dashboard")}
            </Button>
            <Button small icon={RefreshCw} busy={loading} onPress={() => void loadAll()}>
              {t("Refresh")}
            </Button>
          </View>
        </View>
        <Text style={s.muted}>
          {t(
            "Built-in evaluation scorecard, live experiment runner, and OTel/Langfuse-compatible trace viewer.",
          )}
        </Text>
        {overview && (
          <View style={[s.row, { gap: 8, flexWrap: "wrap" }]}>
            <Chip tint={colors.green}>
              {t("Suites passed: {0} / {1}", {
                0: overview.summary.passedSuites,
                1: overview.summary.totalSuites,
              })}
            </Chip>
            <Chip tint={colors.sky}>
              {t("Live runs: {0}", { 0: overview.summary.liveRunsCount })}
            </Chip>
            <Chip tint={colors.lavender}>
              {t("Traces: {0}", { 0: tracesData?.stats.total ?? overview.summary.traceCount })}
            </Chip>
            {tracesData && (
              <Chip>{t("Avg latency: {0} ms", { 0: tracesData.stats.avgDurationMs })}</Chip>
            )}
          </View>
        )}
        <View style={[s.row, { gap: 8, flexWrap: "wrap" }]}>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: view === "suites" }}
            onPress={() => setView("suites")}
            style={[s.button, view === "suites" ? s.primary : s.secondary, { minHeight: 38 }]}
          >
            <FlaskConical size={15} color={colors.text} />
            <Text style={s.buttonText}>{t("Benchmark suites")}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: view === "traces" }}
            onPress={() => setView("traces")}
            style={[s.button, view === "traces" ? s.primary : s.secondary, { minHeight: 38 }]}
          >
            <Activity size={15} color={colors.text} />
            <Text style={s.buttonText}>{t("Runtime traces")}</Text>
          </Pressable>
          <Button small icon={Download} busy={loading} onPress={() => void exportTraces("otel")}>
            {t("Export OTel")}
          </Button>
          <Button
            small
            icon={Download}
            busy={loading}
            onPress={() => void exportTraces("langfuse")}
          >
            {t("Export Langfuse")}
          </Button>
        </View>
        {exportPreview && (
          <View style={{ gap: 6, backgroundColor: colors.canvas, padding: 12, borderRadius: 14 }}>
            <View style={s.between}>
              <Text style={s.heading}>
                {t("Exported preview ({0})", { 0: exportPreview.format.toUpperCase() })}
              </Text>
              <Button small onPress={() => setExportPreview(null)}>
                {t("Hide preview")}
              </Button>
            </View>
            <Text selectable style={s.small}>
              {exportPreview.json}
            </Text>
          </View>
        )}
      </Card>

      <ErrorNotice error={error} />

      {view === "suites" && (
        <View style={{ gap: 14 }}>
          {overview?.suites.map((suite) => {
            const run = suite.latestRun;
            const isExpanded = expandedSuite === suite.id;
            const isRunning = runningSuite === suite.id;
            return (
              <Card key={suite.id} style={{ gap: 10 }}>
                <View style={[s.between, { gap: 8 }]}>
                  <Text style={[s.heading, { flex: 1 }]}>{suite.name}</Text>
                  <Chip tint={run?.passed ? colors.green : run ? "#FBEFED" : "#F1F2F3"}>
                    {run ? (run.passed ? "PASS" : "FAIL") : t("No run")}
                  </Chip>
                </View>
                <Text style={s.muted}>{suite.description}</Text>
                {run && (
                  <>
                    <Text style={s.text}>{run.scoreSummary}</Text>
                    <View style={[s.row, { gap: 6, flexWrap: "wrap" }]}>
                      {run.metrics.map((metric) => (
                        <Chip
                          key={metric.label}
                          tint={
                            metric.status === "pass"
                              ? colors.sky
                              : metric.status === "warn"
                                ? colors.orange
                                : "#FBEFED"
                          }
                        >
                          {metric.baseline
                            ? `${metric.label}: ${metric.value} (vs ${metric.baseline})`
                            : `${metric.label}: ${metric.value}`}
                        </Chip>
                      ))}
                    </View>
                    <Text style={s.small}>
                      {t("Source: {0} · Updated: {1}", {
                        0: run.source === "live_run" ? t("Live run") : t("Baseline snapshot"),
                        1: shortStamp(run.ranAt),
                      })}
                      {run.durationMs > 0 ? ` · ${run.durationMs}ms` : ""}
                    </Text>
                  </>
                )}
                <View style={[s.row, { gap: 8, flexWrap: "wrap" }]}>
                  <Button
                    small
                    primary
                    icon={Play}
                    busy={isRunning}
                    disabled={!suite.runnableOnline || runningSuite !== null}
                    onPress={() => void runSuite(suite.id)}
                  >
                    {suite.requiresLiveApi ? t("Run live API eval") : t("Run eval now")}
                  </Button>
                  {run && (
                    <Button small onPress={() => setExpandedSuite(isExpanded ? null : suite.id)}>
                      {t(isExpanded ? "Hide raw JSON" : "View raw JSON")}
                    </Button>
                  )}
                </View>
                {isExpanded && run && (
                  <View style={{ backgroundColor: colors.canvas, padding: 12, borderRadius: 12 }}>
                    <Text selectable style={s.small}>
                      {JSON.stringify(run.rawPayload, null, 2).slice(0, 4000)}
                    </Text>
                  </View>
                )}
              </Card>
            );
          })}

          {!!overview?.recentRuns.length && (
            <Card style={{ gap: 10 }}>
              <SectionHeading title={t("Recent live experiment runs")} />
              {overview.recentRuns.map((item) => (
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
                    <Chip tint={item.passed ? colors.green : "#FBEFED"}>
                      {item.passed ? "PASS" : "FAIL"}
                    </Chip>
                    <Chip>{item.suiteId}</Chip>
                    <Chip>{`${item.durationMs} ms`}</Chip>
                  </View>
                  <Text style={s.text}>{item.scoreSummary}</Text>
                  <Text style={s.small}>{shortStamp(item.ranAt)}</Text>
                </View>
              ))}
            </Card>
          )}
        </View>
      )}

      {view === "traces" && (
        <View style={{ gap: 14 }}>
          <View style={[s.row, { gap: 8, flexWrap: "wrap" }]}>
            {(["all", "chat_turn", "proactive_event", "action_gate", "eval_run"] as const).map(
              (kind) => (
                <Button
                  key={kind}
                  small
                  primary={traceFilter === kind}
                  onPress={() => setTraceFilter(kind)}
                >
                  {kind === "all" ? t("All traces") : kind}
                </Button>
              ),
            )}
          </View>

          {!tracesData?.traces.length ? (
            <Empty
              icon={Activity}
              title={t("No runtime traces yet")}
              detail={t(
                "Send a chat turn, trigger a proactive poll, or run an eval suite to inspect spans here.",
              )}
            />
          ) : (
            tracesData.traces.map((trace) => {
              const isOpen = expandedTrace === trace.id;
              return (
                <Card key={trace.id} style={{ gap: 8 }}>
                  <View style={[s.row, { gap: 6, flexWrap: "wrap" }]}>
                    <Chip tint={traceKindTints[trace.kind]}>{trace.kind}</Chip>
                    <Chip tint={statusTints[trace.status]}>{trace.status}</Chip>
                    <Chip>{`${trace.durationMs} ms`}</Chip>
                    <Chip>{t("{0} spans", { 0: trace.spans.length })}</Chip>
                  </View>
                  <Text style={s.heading}>{trace.title}</Text>
                  <Text style={s.muted}>{trace.summary}</Text>
                  <View style={s.between}>
                    <Text style={s.small}>{shortStamp(trace.createdAt)}</Text>
                    <Button small onPress={() => setExpandedTrace(isOpen ? null : trace.id)}>
                      {t(isOpen ? "Hide spans" : "Inspect spans")}
                    </Button>
                  </View>
                  {isOpen && (
                    <View
                      style={{
                        gap: 8,
                        backgroundColor: colors.canvas,
                        padding: 12,
                        borderRadius: 14,
                      }}
                    >
                      {trace.spans.map((span) => (
                        <View
                          key={span.spanId}
                          style={{
                            gap: 4,
                            paddingTop: 8,
                            borderTopWidth: 1,
                            borderTopColor: colors.line,
                          }}
                        >
                          <View style={[s.row, { gap: 6, flexWrap: "wrap" }]}>
                            <Chip tint={colors.sky}>{span.kind}</Chip>
                            <Chip tint={statusTints[span.status]}>{span.status}</Chip>
                            <Text style={s.heading}>{span.name}</Text>
                            <Text style={s.small}>{`${span.durationMs} ms`}</Text>
                          </View>
                          <Text selectable style={s.small}>
                            {Object.entries(span.attributes)
                              .filter(([, v]) => v !== null)
                              .map(([k, v]) => `${k}=${String(v)}`)
                              .join(" · ")}
                          </Text>
                        </View>
                      ))}
                    </View>
                  )}
                </Card>
              );
            })
          )}
        </View>
      )}
    </View>
  );
}
