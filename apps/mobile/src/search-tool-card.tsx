import { Search } from "lucide-react-native";
import { useContext, useState } from "react";
import { ActivityIndicator, Linking, Text, View } from "react-native";
import { z } from "zod";
import { BrowserRunContext } from "./browser-tool-card";
import { t, useLanguage } from "./i18n";
import { Card, colors, ErrorNotice, s } from "./ui";

const resultSchema = z.object({
  results: z.array(z.object({ url: z.url({ protocol: /^https?$/ }), title: z.string().nullish() })),
  warnings: z.array(z.string()),
  truncated: z.boolean(),
});

export function SearchToolCard({ result, loading }: { result: unknown; loading: boolean }) {
  useLanguage();
  const { active } = useContext(BrowserRunContext);
  const [linkError, setLinkError] = useState("");
  let value = result;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      value = undefined;
    }
  }
  const error = z.object({ error: z.string() }).safeParse(value);
  const parsed = resultSchema.safeParse(value);
  const working = loading && active;
  const failure = error.success
    ? error.data.error
    : !loading && !parsed.success
      ? "Search did not return readable results."
      : "";
  const sources = parsed.success
    ? [...new Map(parsed.data.results.map((source) => [source.url, source])).values()]
    : [];
  const count = sources.length;
  return (
    <Card
      style={{ padding: 14, gap: 10, backgroundColor: "#EEEEF0", maxWidth: 440, width: "100%" }}
    >
      <View style={[s.row, { gap: 10 }]}>
        {working ? (
          <ActivityIndicator size="small" color={colors.blueDark} />
        ) : (
          <Search size={18} color={colors.blueDark} />
        )}
        <Text style={s.text}>
          {failure
            ? t("Search failed")
            : working
              ? t("Searching the web…")
              : loading
                ? t("Search stopped")
                : count
                  ? t("Found {0} {1}", { "0": count, "1": count === 1 ? "source" : "sources" })
                  : t("No sources found")}
        </Text>
      </View>
      {!loading && parsed.success && (
        <>
          {sources.map((source) => (
            <Text
              key={source.url}
              accessibilityRole="link"
              style={[s.text, { color: colors.blueDark }]}
              onPress={() => {
                setLinkError("");
                void Linking.openURL(source.url).catch(() =>
                  setLinkError("Could not open this source."),
                );
              }}
            >
              {t(source.title || source.url)}
            </Text>
          ))}
          {parsed.data.truncated && (
            <Text style={s.small}>{t("Some search results or excerpts were omitted.")}</Text>
          )}
          {[...new Set(parsed.data.warnings)].map((warning) => (
            <Text key={warning} style={s.small}>
              {t(warning)}
            </Text>
          ))}
        </>
      )}
      <ErrorNotice error={failure || linkError} />
    </Card>
  );
}
