import { useSyncExternalStore } from "react";
import { Platform } from "react-native";

export type ThemeMode = "light" | "dark" | "system";
export type AccentId = "sky" | "rose" | "lilac" | "peach" | "mint" | "slate";

export const ACCENT_OPTIONS: ReadonlyArray<{
  id: AccentId;
  label: string;
  swatch: string;
  lightBubble: string;
  lightText: string;
  darkBubble: string;
  darkText: string;
}> = [
  {
    id: "sky",
    label: "Sky",
    swatch: "#9FD1FF",
    lightBubble: "#C3E4FF",
    lightText: "#11191C",
    darkBubble: "#1E4C7A",
    darkText: "#F2F7FC",
  },
  {
    id: "rose",
    label: "Rose",
    swatch: "#F5A8C5",
    lightBubble: "#FAD4E5",
    lightText: "#1F1218",
    darkBubble: "#6A2742",
    darkText: "#FCEEF4",
  },
  {
    id: "lilac",
    label: "Lilac",
    swatch: "#C4B5FD",
    lightBubble: "#E5DDFD",
    lightText: "#171421",
    darkBubble: "#40316C",
    darkText: "#F3EFFE",
  },
  {
    id: "peach",
    label: "Peach",
    swatch: "#FDBA8C",
    lightBubble: "#FDE2CC",
    lightText: "#231710",
    darkBubble: "#6E3B1F",
    darkText: "#FDF2E9",
  },
  {
    id: "mint",
    label: "Mint",
    swatch: "#9ADFB7",
    lightBubble: "#D1F0DE",
    lightText: "#112017",
    darkBubble: "#1F5438",
    darkText: "#EBF9F0",
  },
  {
    id: "slate",
    label: "Graphite",
    swatch: "#1F2937",
    lightBubble: "#1F2937",
    lightText: "#FFFFFF",
    darkBubble: "#374151",
    darkText: "#F9FAFB",
  },
];

export interface ThemePalette {
  isDark: boolean;
  mode: ThemeMode;
  accentId: AccentId;
  canvas: string;
  rail: string;
  surface: string;
  subtle: string;
  hover: string;
  active: string;
  text: string;
  muted: string;
  line: string;
  bubbleAssistant: string;
  bubbleUser: string;
  bubbleUserText: string;
  inputBg: string;
  inputBorder: string;
  inputFocusBorder: string;
  tooltipBg: string;
  tooltipBorder: string;
  pillBg: string;
  pillBorder: string;
  badgeText: string;
  cardGlow: string;
  dashedBorder: string;
}

const MODE_KEY = "capymate_theme_mode";
const ACCENT_KEY = "capymate_theme_accent";

function readStorage(key: string): string | null {
  if (Platform.OS !== "web" || typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  if (Platform.OS !== "web" || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}

function readSystemDark(): boolean {
  if (Platform.OS !== "web" || typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

const initialMode = (() => {
  const saved = readStorage(MODE_KEY);
  return saved === "dark" || saved === "system" || saved === "light" ? saved : "light";
})();

const initialAccent = (() => {
  const saved = readStorage(ACCENT_KEY);
  return ACCENT_OPTIONS.some((item) => item.id === saved) ? (saved as AccentId) : "sky";
})();

let currentState: { mode: ThemeMode; accentId: AccentId; systemDark: boolean } = {
  mode: initialMode,
  accentId: initialAccent,
  systemDark: readSystemDark(),
};

const listeners = new Set<() => void>();

function applyWebBodyTheme(palette: ThemePalette): void {
  if (Platform.OS !== "web" || typeof document === "undefined") return;
  document.documentElement.style.colorScheme = palette.isDark ? "dark" : "light";
  document.body.style.backgroundColor = palette.canvas;
  document.body.style.color = palette.text;
}

function emit(): void {
  applyWebBodyTheme(buildPalette());
  for (const listener of listeners) listener();
}

let mediaAttached = false;
function ensureMediaListener(): void {
  if (
    mediaAttached ||
    Platform.OS !== "web" ||
    typeof window === "undefined" ||
    !window.matchMedia
  ) {
    return;
  }
  mediaAttached = true;
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  const onChange = (event: MediaQueryListEvent) => {
    currentState = { ...currentState, systemDark: event.matches };
    if (currentState.mode === "system") emit();
  };
  mq.addEventListener?.("change", onChange);
}

function buildPalette(): ThemePalette {
  const isDark =
    currentState.mode === "dark" || (currentState.mode === "system" && currentState.systemDark);
  const accent =
    ACCENT_OPTIONS.find((item) => item.id === currentState.accentId) ?? ACCENT_OPTIONS[0];
  if (isDark) {
    return {
      isDark: true,
      mode: currentState.mode,
      accentId: accent.id,
      canvas: "#141517",
      rail: "#191B1E",
      surface: "#1E2024",
      subtle: "#25282D",
      hover: "#2B2F36",
      active: "#30343C",
      text: "#F3F4F6",
      muted: "#9CA3AF",
      line: "#2C3037",
      bubbleAssistant: "#22252B",
      bubbleUser: accent.darkBubble,
      bubbleUserText: accent.darkText,
      inputBg: "#1E2024",
      inputBorder: "#32363E",
      inputFocusBorder: "#4A9EF5",
      tooltipBg: "#25282D",
      tooltipBorder: "#353A43",
      pillBg: "#1E2024",
      pillBorder: "#32363E",
      badgeText: "#E5E7EB",
      cardGlow: "rgba(255,255,255,0.08)",
      dashedBorder: "#4B5563",
    };
  }
  return {
    isDark: false,
    mode: currentState.mode,
    accentId: accent.id,
    canvas: "#FFFFFF",
    rail: "#FAFAFA",
    surface: "#FFFFFF",
    subtle: "#F6F6F7",
    hover: "#F1F2F3",
    active: "#ECEEEF",
    text: "#11191C",
    muted: "#697176",
    line: "#ECEEEF",
    bubbleAssistant: "#F1F1EF",
    bubbleUser: accent.lightBubble,
    bubbleUserText: accent.lightText,
    inputBg: "#FFFFFF",
    inputBorder: "#E8EAEB",
    inputFocusBorder: "#9AD0F9",
    tooltipBg: "#FFFFFF",
    tooltipBorder: "#EBEBED",
    pillBg: "#FFFFFF",
    pillBorder: "#E8EAEC",
    badgeText: "#11191C",
    cardGlow: "rgba(255,255,255,0.22)",
    dashedBorder: "#CFD4DA",
  };
}

let cachedSnapshot = buildPalette();

function subscribe(listener: () => void): () => void {
  ensureMediaListener();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): ThemePalette {
  return cachedSnapshot;
}

export function setThemeMode(mode: ThemeMode): void {
  if (currentState.mode === mode) return;
  currentState = { ...currentState, mode };
  cachedSnapshot = buildPalette();
  writeStorage(MODE_KEY, mode);
  emit();
}

export function setAccentId(accentId: AccentId): void {
  if (currentState.accentId === accentId) return;
  currentState = { ...currentState, accentId };
  cachedSnapshot = buildPalette();
  writeStorage(ACCENT_KEY, accentId);
  emit();
}

export function useTheme(): ThemePalette {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
