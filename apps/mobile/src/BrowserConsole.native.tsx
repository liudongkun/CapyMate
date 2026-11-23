import { useState } from "react";
import { View } from "react-native";
import { WebView } from "react-native-webview";
import { browserConsoleLanguage } from "./browser-console-language";
import { useLanguage } from "./i18n";
import { ErrorNotice } from "./ui";
// `title` labels the web iframe; the native WebView has no equivalent.
export default function BrowserConsole({
  url,
}: {
  url: string;
  title?: string;
  sandboxed?: boolean;
}) {
  const language = useLanguage();
  const [error, setError] = useState("");
  return (
    <View>
      <ErrorNotice error={error} />
      <WebView
        source={{ uri: browserConsoleLanguage(url, language) }}
        onError={(event) => setError(event.nativeEvent.description)}
        style={{ height: 520, borderRadius: 12 }}
      />
    </View>
  );
}
