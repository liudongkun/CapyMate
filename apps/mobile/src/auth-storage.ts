import {
  documentDirectory,
  getInfoAsync,
  readAsStringAsync,
  writeAsStringAsync,
} from "expo-file-system/legacy";

export interface StoredAuthPrefs {
  token?: string;
  apiUrl?: string;
}

function prefsPath() {
  if (!documentDirectory) throw new Error("Auth preferences cannot be saved on this device.");
  return `${documentDirectory}capymate-auth.json`;
}

export async function readAuthPrefs(): Promise<StoredAuthPrefs> {
  try {
    const path = prefsPath();
    if (!(await getInfoAsync(path)).exists) return {};
    const parsed = JSON.parse(await readAsStringAsync(path)) as StoredAuthPrefs;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export async function writeAuthPrefs(prefs: StoredAuthPrefs): Promise<void> {
  try {
    await writeAsStringAsync(prefsPath(), JSON.stringify(prefs));
  } catch {
    // Non-fatal: session remains active in memory.
  }
}
