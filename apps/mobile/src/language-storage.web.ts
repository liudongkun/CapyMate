const key = "openfuse.language";

export async function readLanguagePreference() {
  return window.localStorage.getItem(key);
}

export async function writeLanguagePreference(language: string) {
  window.localStorage.setItem(key, language);
}
