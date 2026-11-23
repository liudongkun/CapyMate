import { browserConsoleLanguage } from "./browser-console-language";
import { t, useLanguage } from "./i18n";
export default function BrowserConsole({
  url,
  title = "Remote browser session console",
  sandboxed = false,
}: {
  url: string;
  title?: string;
  sandboxed?: boolean;
}) {
  const language = useLanguage();
  return (
    <iframe
      title={t(title)}
      src={browserConsoleLanguage(url, language)}
      sandbox={sandboxed ? "allow-scripts allow-same-origin allow-pointer-lock" : undefined}
      referrerPolicy={sandboxed ? "no-referrer" : undefined}
      style={{ height: 540, width: "100%", border: 0, borderRadius: 12, background: "#FFF" }}
    />
  );
}
