import { Check, ExternalLink } from "lucide-react-native";
import { createContext, useContext, useRef, useState } from "react";
import { ActivityIndicator, Linking, Pressable, Text, View } from "react-native";
import type { JevOption, JevPanel } from "../../../packages/domain/src/jev";
import { t, useLanguage } from "./i18n";
import {
  choiceAvailability,
  parseJevResult,
  retryChoiceAvailable,
  selectionText,
} from "./jev-actions";
import { useTheme } from "./theme";
import { Button, colors, ErrorNotice, s } from "./ui";

type JevInteraction = {
  threadId: string | null;
  busy: boolean;
  latestPanelId: string | null;
  latestUserText: string | null;
  send: (text: string) => Promise<void>;
  retry: (text: string) => Promise<void>;
  canRetry: boolean;
  confirmedSelection: (panelId: string) => string | null;
};

export const JevInteractionContext = createContext<JevInteraction>({
  threadId: null,
  busy: true,
  latestPanelId: null,
  latestUserText: null,
  canRetry: false,
  confirmedSelection: () => null,
  send: async () => {
    throw new Error("Open an active conversation to choose an option.");
  },
  retry: async () => {
    throw new Error("Open an active conversation to retry a choice.");
  },
});

function SourceLink({ title, url }: { title: string; url: string }) {
  useLanguage();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={t("Source: {0}", { "0": title })}
      onPress={() => void Linking.openURL(url)}
      style={({ pressed }) => [s.row, { gap: 4, opacity: pressed ? 0.65 : 1 }]}
    >
      <Text style={[s.small, { color: colors.blueDark, textDecorationLine: "underline" }]}>
        {t(title)}
      </Text>
      <ExternalLink size={12} color={colors.blueDark} />
    </Pressable>
  );
}

function ChoiceButton({
  panel,
  option,
  disabled,
  pending,
  selected,
  position,
  onChoose,
}: {
  panel: JevPanel;
  option: JevOption;
  disabled: boolean;
  pending: boolean;
  selected: boolean;
  position: number;
  onChoose: (optionId: string) => void;
}) {
  useLanguage();
  const theme = useTheme();
  if (panel.type === "comparison") {
    const caption = /exhibit/i.test(panel.title) ? "Choose this exhibit" : "Choose this option";
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("{0}: {1} (option {2})", {
          "0": caption,
          "1": option.label,
          "2": position,
        })}
        accessibilityState={{ disabled: disabled || pending, busy: pending, selected }}
        disabled={disabled || pending}
        onPress={() => onChoose(option.id)}
        style={({ pressed }) => [
          s.button,
          { alignSelf: "flex-start", backgroundColor: colors.blue },
          (disabled || pending) && { opacity: 0.5 },
          pressed && { transform: [{ scale: 0.98 }] },
        ]}
      >
        {pending ? (
          <ActivityIndicator size="small" color={colors.text} />
        ) : selected ? (
          <Check size={15} color={colors.text} />
        ) : null}
        <Text style={s.buttonText}>{t(caption)}</Text>
      </Pressable>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || pending, busy: pending, selected }}
      disabled={disabled || pending}
      onPress={() => onChoose(option.id)}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderRadius: 14,
        borderWidth: 1,
        borderStyle: "dashed",
        borderColor: selected ? "#4A9EF5" : theme.dashedBorder,
        backgroundColor: selected ? theme.bubbleUser : pressed ? theme.hover : theme.subtle,
        opacity: disabled && !selected ? 0.55 : 1,
      })}
    >
      {pending ? (
        <ActivityIndicator size="small" color={theme.text} />
      ) : selected ? (
        <Check size={14} color={theme.text} />
      ) : null}
      <Text style={{ fontSize: 13.5, fontWeight: "500", color: theme.text }}>
        {t(option.label)}
      </Text>
    </Pressable>
  );
}

export function JevToolCard({ result, loading }: { result: unknown; loading: boolean }) {
  useLanguage();
  const theme = useTheme();
  const interaction = useContext(JevInteractionContext);
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [confirmedId, setConfirmedId] = useState<string | null>(null);
  const [failedOptionId, setFailedOptionId] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState("");
  const pendingRef = useRef(false);
  if (loading) {
    return (
      <View style={[s.row, { gap: 10, padding: 14 }]}>
        <ActivityIndicator size="small" color={colors.blueDark} />
        <Text style={s.muted}>{t("Preparing choices…")}</Text>
      </View>
    );
  }

  const parsed = parseJevResult(result);
  if (!parsed) return <ErrorNotice error="The choices could not be displayed. Please retry." />;
  if (parsed.error) return <ErrorNotice error={parsed.error} />;
  const panel = parsed.panel;
  if (!panel) return null;

  const availability = choiceAvailability(
    panel,
    interaction.threadId || "",
    interaction.latestPanelId,
    interaction.busy,
    submittingId !== null ||
      confirmedId !== null ||
      interaction.confirmedSelection(panel.id) !== null,
  );
  const stale = availability === "wrong-thread" || availability === "stale";
  const selectedId = panel.selectedId || confirmedId || interaction.confirmedSelection(panel.id);
  const preferredOption = panel.preferredId
    ? panel.options.find((option) => option.id === panel.preferredId)
    : undefined;
  const disabled = availability !== "ready";

  async function choose(optionId: string, retrying = false) {
    const priorConfirmedId =
      panel?.selectedId || confirmedId || (panel && interaction.confirmedSelection(panel.id));
    if (
      !panel ||
      pendingRef.current ||
      priorConfirmedId ||
      (retrying
        ? !retryChoiceAvailable(
            panel,
            interaction.threadId || "",
            interaction.latestPanelId,
            failedOptionId,
            interaction.latestUserText,
            !!priorConfirmedId,
            !interaction.canRetry,
          ) || optionId !== failedOptionId
        : choiceAvailability(
            panel,
            interaction.threadId || "",
            interaction.latestPanelId,
            interaction.busy,
            false,
          ) !== "ready")
    )
      return;
    pendingRef.current = true;
    setSubmittingId(optionId);
    setSubmitError("");
    try {
      await (retrying ? interaction.retry : interaction.send)(selectionText(panel, optionId));
      setConfirmedId(optionId);
      setFailedOptionId(null);
    } catch (error) {
      setFailedOptionId(optionId);
      setSubmitError(error instanceof Error ? error.message : String(error));
    } finally {
      pendingRef.current = false;
      setSubmittingId(null);
    }
  }

  return (
    <View style={{ width: "100%", maxWidth: 440, gap: 8, marginTop: 2 }}>
      {!!panel.title && (
        <Text style={{ fontSize: 12.5, fontWeight: "600", color: theme.muted }}>
          {t(panel.title)}
        </Text>
      )}
      {panel.mode === "sample" && (
        <Text style={{ fontSize: 11, color: theme.muted }}>{t("Sample · scripted decisions")}</Text>
      )}
      {preferredOption && !selectedId && (
        <Text style={{ fontSize: 11, color: theme.muted }}>
          {t("Previous preference: {0}", { "0": preferredOption.label })}
        </Text>
      )}
      {stale && <Text style={{ fontSize: 11, color: theme.muted }}>{t("Earlier choices")}</Text>}
      {selectedId && (
        <Text style={{ fontSize: 11, color: theme.muted }}>{t("Choice submitted")}</Text>
      )}
      {panel.type === "clarification" ? (
        <View style={{ gap: 8 }}>
          {panel.options.map((option, index) => (
            <ChoiceButton
              key={option.id}
              panel={panel}
              option={option}
              disabled={disabled}
              pending={submittingId === option.id}
              selected={selectedId === option.id}
              position={index + 1}
              onChoose={(id) => void choose(id)}
            />
          ))}
        </View>
      ) : (
        <View style={{ gap: 10 }}>
          {panel.options.map((option, index) => (
            <View
              key={option.id}
              style={{
                borderRadius: 16,
                padding: 14,
                gap: 9,
                backgroundColor: theme.subtle,
                borderWidth: 1,
                borderColor: theme.line,
              }}
            >
              <Text style={[s.text, { fontWeight: "600", color: theme.text }]}>
                {t(option.label)}
              </Text>
              {!!option.details.length && (
                <Text style={[s.muted, { color: theme.muted }]}>
                  {t(option.details.map((detail) => `• ${detail}`).join("\n"))}
                </Text>
              )}
              <View style={{ gap: 5 }}>
                {option.sources.map((source) => (
                  <SourceLink key={`${option.id}-${source.url}`} {...source} />
                ))}
              </View>
              <ChoiceButton
                panel={panel}
                option={option}
                disabled={disabled}
                pending={submittingId === option.id}
                selected={selectedId === option.id}
                position={index + 1}
                onChoose={(id) => void choose(id)}
              />
            </View>
          ))}
        </View>
      )}
      <ErrorNotice error={submitError} />
      {failedOptionId && !selectedId && (
        <Button
          small
          disabled={
            !retryChoiceAvailable(
              panel,
              interaction.threadId || "",
              interaction.latestPanelId,
              failedOptionId,
              interaction.latestUserText,
              false,
              !interaction.canRetry || submittingId !== null,
            )
          }
          onPress={() => void choose(failedOptionId, true)}
        >
          {t("Retry choice")}
        </Button>
      )}
    </View>
  );
}
