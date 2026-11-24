import { useEffect, useId, useMemo, useRef } from "react";
import { t, useLanguage } from "./i18n";
import { spaceDocument } from "./space-document";

export default function SpaceFrame({
  html,
  initialState,
  onChange,
  onError,
}: {
  html: string;
  initialState: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void;
  onError: (message: string) => void;
}) {
  useLanguage();
  const channel = useId();
  const frame = useRef<HTMLIFrameElement>(null);
  const change = useRef(onChange);
  const failure = useRef(onError);
  failure.current = onError;
  change.current = onChange;
  const source = useMemo(
    () => spaceDocument(html, initialState, channel),
    [html, initialState, channel],
  );
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (
        event.source !== frame.current?.contentWindow ||
        event.data?.channel !== channel ||
        event.data?.type !== "openfuse-space-state"
      )
        return;
      try {
        const value = event.data.value;
        if (!value || typeof value !== "object" || Array.isArray(value)) return;
        if (new TextEncoder().encode(JSON.stringify(value)).length > 100000) {
          failure.current("Space data is too large.");
          return;
        }
        change.current(value);
      } catch {
        /* Ignore malformed messages from the embedded page. */
      }
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [channel]);
  return (
    <iframe
      ref={frame}
      title={t("Space preview")}
      srcDoc={source}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      style={{
        width: "100%",
        height: 640,
        border: "1px solid #ECEEF1",
        borderRadius: 8,
        background: "#FFF",
      }}
    />
  );
}
