import { Text } from "react-native";
import { t, useLanguage } from "./i18n";
export default function SpaceFrame(_props: {
  html: string;
  initialState: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void;
  onError: (message: string) => void;
}) {
  useLanguage();
  return <Text>{t("Open the web app to use interactive space previews.")}</Text>;
}
