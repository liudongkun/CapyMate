import { View } from "react-native";
import { t, useLanguage } from "./i18n";
import { Field } from "./ui";
export interface DateFieldsProps {
  label: string;
  date: string;
  time: string;
  allDay: boolean;
  onChange: (date: string, time: string) => void;
}
export default function DateFields({ label, date, time, allDay, onChange }: DateFieldsProps) {
  useLanguage();
  return (
    <View style={{ flexDirection: "row", gap: 12 }}>
      <View style={{ flex: 1.2 }}>
        <Field
          label={t("{0} date", { "0": label })}
          value={date}
          onChangeText={(value) => onChange(value, time)}
          placeholder={t("YYYY-MM-DD")}
          keyboardType="numbers-and-punctuation"
        />
      </View>
      {!allDay && (
        <View style={{ flex: 1 }}>
          <Field
            label={t("{0} time", { "0": label })}
            value={time}
            onChangeText={(value) => onChange(date, value)}
            placeholder={t("HH:MM (24-hour)")}
            keyboardType="numbers-and-punctuation"
          />
        </View>
      )}
    </View>
  );
}
