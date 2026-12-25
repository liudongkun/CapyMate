export interface StoredAuthPrefs {
  token?: string;
  apiUrl?: string;
}

const TOKEN_KEY = "capymate.token";
const API_URL_KEY = "capymate.apiUrl";

export async function readAuthPrefs(): Promise<StoredAuthPrefs> {
  try {
    const token = window.localStorage.getItem(TOKEN_KEY) || undefined;
    const apiUrl = window.localStorage.getItem(API_URL_KEY) || undefined;
    return { token, apiUrl };
  } catch {
    return {};
  }
}

export async function writeAuthPrefs(prefs: StoredAuthPrefs): Promise<void> {
  try {
    if (prefs.token) window.localStorage.setItem(TOKEN_KEY, prefs.token);
    else window.localStorage.removeItem(TOKEN_KEY);
    if (prefs.apiUrl) window.localStorage.setItem(API_URL_KEY, prefs.apiUrl);
    else window.localStorage.removeItem(API_URL_KEY);
  } catch {
    // Non-fatal when storage is blocked.
  }
}
