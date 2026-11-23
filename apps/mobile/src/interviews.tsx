import { CalendarDays, Mail, RefreshCw } from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import { AppState, Platform, Text, View } from "react-native";
import type { AgentTask } from "../../../packages/domain/src/agent";
import type {
  InterviewBook,
  InterviewEvent,
  InterviewItem,
} from "../../../packages/domain/src/interviews";
import { TaskCard } from "./agent-ui";
import { getLocale, t, useLanguage } from "./i18n";
import { Button, Card, Chip, colors, Empty, ErrorNotice, SectionHeading, s } from "./ui";
import { useWorkspace } from "./workspace";

function interviewTime(value?: string, timeZone?: string) {
  if (!value) return t("No confirmed time");
  return new Date(value).toLocaleString(getLocale(), {
    month: "short",
    day: "numeric",
    year: "numeric",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  });
}

const changeLabels = { invite: "Invitation", reschedule: "Reschedule", cancel: "Cancellation" };
const outcomeLabels = {
  applied: "Applied",
  duplicate: "Duplicate notice",
  outdated: "Older notice ignored",
  needs_review: "Needs confirmation",
};

function InterviewCard({ item }: { item: InterviewItem }) {
  useLanguage();
  const { open } = useWorkspace();
  const [expanded, setExpanded] = useState(false);
  function source(event: InterviewEvent) {
    open({ type: "mail", mail: event.mail });
  }
  return (
    <Card style={{ gap: 12 }}>
      <View style={[s.between, { gap: 10 }]}>
        <Text style={[s.heading, { flex: 1 }]}>
          {item.company} · {item.round}
        </Text>
        <Chip
          tint={
            item.status === "cancelled"
              ? colors.orange
              : item.status === "needs_review"
                ? colors.lavender
                : colors.green
          }
        >
          {t(
            item.status === "cancelled"
              ? "Cancelled"
              : item.status === "needs_review"
                ? "Needs confirmation"
                : "Scheduled",
          )}
        </Chip>
      </View>
      <Text selectable style={s.small}>
        {t("Interview ID: {0}", { 0: item.reference })}
      </Text>
      {item.status === "cancelled" ? (
        <Text style={s.muted}>
          {t("This interview is cancelled. Its reminder has been removed.")}
        </Text>
      ) : (
        <>
          <Text style={s.text}>{interviewTime(item.start, item.timeZone)}</Text>
          <Text style={s.small}>
            {t("Ends at {0} · {1}", {
              0: interviewTime(item.end, item.timeZone),
              1: item.timeZone,
            })}
          </Text>
          {!!item.location && <Text style={s.muted}>{item.location}</Text>}
        </>
      )}
      {item.status === "needs_review" && (
        <Text style={s.muted}>
          {t("Conflicting source notices need confirmation. Reminders are suspended.")}
        </Text>
      )}
      {item.reminder && (
        <View
          style={{
            backgroundColor: item.reminder.status === "due" ? colors.sky : colors.canvas,
            padding: 12,
            borderRadius: 12,
            gap: 4,
          }}
        >
          <Text style={s.text}>
            {t(
              item.reminder.status === "due"
                ? "Interview reminder is due"
                : item.reminder.status === "missed"
                  ? "Interview has already started"
                  : "Reminder planned",
            )}
          </Text>
          <Text style={s.small}>
            {t("24 hours before · {0}", { 0: interviewTime(item.reminder.at, item.timeZone) })}
          </Text>
        </View>
      )}
      <Button small onPress={() => setExpanded(!expanded)}>
        {t(expanded ? "Hide change history" : "View change history")}
      </Button>
      {expanded &&
        item.history.map((change) => (
          <View
            key={change.event.mail.id}
            style={{ gap: 7, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 12 }}
          >
            <Text style={s.heading}>
              {t(changeLabels[change.event.action])} · {t(outcomeLabels[change.outcome])}
            </Text>
            <Text selectable style={s.muted}>
              {change.event.mail.subject}
            </Text>
            <Text style={s.small}>
              {t("Sent {0} · received {1}", {
                0: interviewTime(change.event.mail.date),
                1: interviewTime(change.receivedAt),
              })}
            </Text>
            {change.previousStart &&
              change.event.start &&
              change.outcome === "applied" &&
              change.previousStart !== change.event.start && (
                <Text style={s.text}>
                  {t("Changed from {0} to {1}", {
                    0: interviewTime(change.previousStart, change.event.timeZone),
                    1: interviewTime(change.event.start, change.event.timeZone),
                  })}
                </Text>
              )}
            {!!change.reason && <Text style={s.muted}>{t(change.reason)}</Text>}
            <Text selectable style={s.small}>
              {t("From: {0}", { 0: change.event.mail.from })}
            </Text>
            <Button small icon={Mail} onPress={() => source(change.event)}>
              {t("Open source email")}
            </Button>
          </View>
        ))}
    </Card>
  );
}

export function InterviewsScreen() {
  useLanguage();
  const { api, workspace, open } = useWorkspace();
  const [data, setData] = useState<{ book: InterviewBook; task: AgentTask | null }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [demoMessage, setDemoMessage] = useState("");
  const refresh = useCallback(async () => {
    const result = await api.request<{ book: InterviewBook; task: AgentTask | null }>(
      "/api/interviews",
    );
    setData(result);
    setError("");
  }, [api]);
  useEffect(() => {
    let active = true,
      polling = false;
    const poll = async () => {
      if (
        !active ||
        polling ||
        AppState.currentState === "background" ||
        (Platform.OS === "web" && document.hidden)
      )
        return;
      polling = true;
      try {
        const result = await api.request<{ book: InterviewBook; task: AgentTask | null }>(
          "/api/interviews",
        );
        if (active) {
          setData(result);
          setError("");
        }
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : String(e));
      } finally {
        polling = false;
      }
    };
    void poll();
    const interval = setInterval(() => void poll(), 3000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [api]);
  async function run(scenario?: string) {
    setBusy(true);
    setError("");
    setDemoMessage("");
    try {
      await api.request(
        scenario ? "/api/interviews/demo" : "/api/interviews/sync",
        scenario ? { scenario } : {},
      );
      setDemoMessage(
        scenario
          ? "Example mail added. The worker will update this page."
          : "Interview tracking started. The worker checks mail every minute.",
      );
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const items = data?.book.items ?? [];
  const reviewChanges = items.flatMap((item) =>
    item.history.filter((change) => change.outcome === "needs_review"),
  );
  return (
    <View style={{ gap: 18 }}>
      <Text style={s.muted}>
        {t("Follow interview invitations, reschedules and cancellations with source evidence.")}
      </Text>
      <Card style={{ gap: 12 }}>
        <Text style={s.text}>
          {t(
            "Supported emails include company, round, interview ID, action, full start/end timestamps and time zone. Unclear notices are kept for confirmation.",
          )}
        </Text>
        <Text style={s.small}>
          {t(
            "Reminders appear here 24 hours before the current arrangement. Keep the backend running. Each check reads up to 20 matching mail threads.",
          )}
        </Text>
        <Button primary busy={busy} icon={RefreshCw} onPress={() => void run()}>
          {t("Sync interview mail")}
        </Button>
        {!!data?.book.checkedAt && (
          <Text style={s.small}>
            {t("Last synced: {0}", { 0: interviewTime(data.book.checkedAt) })}
          </Text>
        )}
        {!!demoMessage && (
          <Text accessibilityLiveRegion="polite" style={s.muted}>
            {t(demoMessage)}
          </Text>
        )}
        <ErrorNotice error={error} />
      </Card>
      {workspace.mode === "sample" && (
        <Card style={{ gap: 12 }}>
          <SectionHeading title={t("Interview example emails")} />
          <Text style={s.muted}>
            {t(
              "Add an invitation, then a reschedule. Try duplicates, a late old notice, a second round and cancellation. These emails stay in the sample mailbox.",
            )}
          </Text>
          <View style={[s.row, { flexWrap: "wrap", gap: 8 }]}>
            {(
              [
                ["invite", "Invitation email"],
                ["reschedule", "Reschedule email"],
                ["duplicate", "Repeat the reschedule"],
                ["late", "Deliver an old invitation"],
                ["second_round", "Second-round invitation"],
                ["cancel", "Cancellation email"],
              ] as const
            ).map(([scenario, label]) => (
              <Button key={scenario} small busy={busy} onPress={() => void run(scenario)}>
                {t(label)}
              </Button>
            ))}
          </View>
        </Card>
      )}
      {data?.task && <TaskCard task={data.task} compact />}
      {items.map((item) => (
        <InterviewCard key={item.id} item={item} />
      ))}
      {data && items.length === 0 && (
        <Empty
          icon={CalendarDays}
          title={t("No interviews tracked yet")}
          detail={t("Sync your inbox or add a sample invitation to begin.")}
        />
      )}
      {(!!data?.book.issues.length || reviewChanges.length > 0) && (
        <Card style={{ gap: 14 }}>
          <SectionHeading title={t("Notices needing confirmation")} />
          {(data?.book.issues ?? []).map((issue) => (
            <View key={issue.id} style={{ gap: 7 }}>
              <Text style={s.heading}>{issue.mail.subject}</Text>
              <Text style={s.muted}>{t(issue.reason)}</Text>
              <Button small onPress={() => open({ type: "mail", mail: issue.mail })}>
                {t("Open source email")}
              </Button>
            </View>
          ))}
          {reviewChanges.map((change) => (
            <View key={change.event.mail.id} style={{ gap: 7 }}>
              <Text style={s.heading}>{change.event.mail.subject}</Text>
              <Text style={s.muted}>{t(change.reason)}</Text>
              <Button small onPress={() => open({ type: "mail", mail: change.event.mail })}>
                {t("Open source email")}
              </Button>
            </View>
          ))}
        </Card>
      )}
    </View>
  );
}
