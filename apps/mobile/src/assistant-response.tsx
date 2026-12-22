import { useCallback, useEffect, useRef, useState } from "react";
import { Linking, Text, type TextStyle } from "react-native";
import Markdown, { type MarkdownStyles, type RenderRules } from "react-native-markdown-renderer";
import { assistantMarkdown, isSafeAssistantUrl } from "./assistant-markdown";
import { t, useLanguage } from "./i18n";
import { colors, ErrorNotice } from "./ui";

const textStyle = { color: colors.text, fontSize: 16, lineHeight: 24 };
const style: Partial<MarkdownStyles> = {
  text: textStyle,
  paragraph: { marginTop: 0, marginBottom: 6 },
  list: { marginBottom: 6 },
  headingContainer: { marginTop: 8, marginBottom: 4 },
  heading1: { fontSize: 21, lineHeight: 27 },
  heading2: { fontSize: 19, lineHeight: 25 },
  heading3: { fontSize: 17, lineHeight: 23 },
  link: { color: colors.blueDark, textDecorationLine: "underline" },
  codeInline: { backgroundColor: "#E2E4E7", color: colors.text },
  codeBlock: { backgroundColor: "#E2E4E7", color: colors.text },
};
const renderCodeBlock: RenderRules["fence"] = (node, _children, _parent, styles) => (
  <Text key={node.key} selectable style={styles.codeBlock as TextStyle}>
    {t(node.content.replace(/\n$/, ""))}
  </Text>
);
const rules: RenderRules = {
  textgroup: (node, children) => (
    <Text key={node.key} selectable style={textStyle}>
      {t(children)}
    </Text>
  ),
  image: (node) => (
    <Text key={node.key} selectable style={{ color: colors.muted }}>
      {node.attributes.alt ? t("[Image: {0}]", { "0": node.attributes.alt }) : t("[Image]")}
    </Text>
  ),
  code_block: renderCodeBlock,
  fence: renderCodeBlock,
};

/**
 * Smoothly reveals incoming tokens for the active streaming bubble (never replays historical messages).
 * Prevents sudden 32-token jumps on fast models while keeping up cleanly at 60fps.
 */
function useSmoothStreamingText(
  content: string,
  streaming: boolean,
): { text: string; active: boolean } {
  const everStreamed = useRef(streaming);
  if (streaming) everStreamed.current = true;
  const [shown, setShown] = useState(() =>
    streaming ? Math.min(content.length, 2) : content.length,
  );
  const targetRef = useRef(content.length);
  targetRef.current = content.length;

  useEffect(() => {
    if (!everStreamed.current) {
      setShown(content.length);
      return;
    }
    if (shown >= content.length) return;
    let rafId: number | undefined;
    let timerId: ReturnType<typeof setTimeout> | undefined;
    const step = () => {
      setShown((prev) => {
        const target = targetRef.current;
        if (prev >= target) return target;
        const remaining = target - prev;
        // Reveal smoothly (~2-4 chars/frame on short bursts, accelerates automatically on long bursts)
        const delta = Math.max(2, Math.ceil(remaining / 7));
        return Math.min(target, prev + delta);
      });
    };
    if (typeof requestAnimationFrame === "function") {
      rafId = requestAnimationFrame(step);
    } else {
      timerId = setTimeout(step, 16);
    }
    return () => {
      if (rafId !== undefined && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafId);
      }
      if (timerId !== undefined) clearTimeout(timerId);
    };
  }, [content.length, shown, streaming]);

  if (!everStreamed.current) return { text: content, active: false };
  let end = Math.min(shown, content.length);
  if (end < content.length && /[\uD800-\uDBFF]$/.test(content.slice(0, end))) end += 1;
  const clipped = content.slice(0, end);
  const active = streaming || end < content.length;
  return { text: clipped, active };
}

export function AssistantResponse({
  content,
  streaming = false,
}: {
  content: string;
  streaming?: boolean;
}) {
  useLanguage();
  const [linkError, setLinkError] = useState("");
  const onLinkPress = useCallback((url: string) => {
    if (!isSafeAssistantUrl(url)) return false;
    setLinkError("");
    void Linking.openURL(url).catch((error) =>
      setLinkError(error instanceof Error ? error.message : String(error)),
    );
    return false;
  }, []);
  const { text, active } = useSmoothStreamingText(content, streaming);
  return (
    <>
      <Markdown
        markdownit={assistantMarkdown}
        style={style}
        rules={rules}
        onLinkPress={onLinkPress}
      >
        {active ? `${text} ▍` : text}
      </Markdown>
      <ErrorNotice error={linkError} />
    </>
  );
}
