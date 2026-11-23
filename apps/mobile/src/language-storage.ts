import {
  documentDirectory,
  getInfoAsync,
  readAsStringAsync,
  writeAsStringAsync,
} from "expo-file-system/legacy";

function preferencePath() {
  if (!documentDirectory) throw new Error("Language preferences cannot be saved on this device.");
  return `${documentDirectory}openfuse-language.txt`;
}

export async function readLanguagePreference() {
  const path = preferencePath();
  return (await getInfoAsync(path)).exists ? readAsStringAsync(path) : null;
}

export async function writeLanguagePreference(language: string) {
  await writeAsStringAsync(preferencePath(), language);
}
