import { Platform } from "react-native";
import { readApiPayload } from "./api-response";

const rawApiUrl = process.env.EXPO_PUBLIC_API_URL?.trim();
export const API_URL = (
  rawApiUrl === "same-origin" && Platform.OS === "web" && typeof window !== "undefined"
    ? window.location.origin
    : rawApiUrl || (Platform.OS === "android" ? "http://10.0.2.2:8787" : "http://localhost:8787")
).replace(/\/$/, "");

let activeApiUrl = API_URL;

export function getApiUrl(): string {
  return activeApiUrl;
}

export function normalizeApiUrl(input: string): string {
  const trimmed = input.trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^/\s]+/i.test(trimmed)) {
    throw new Error("Server URL must start with http:// or https://.");
  }
  return trimmed;
}

export function setApiUrl(input?: string): string {
  activeApiUrl = input?.trim() ? normalizeApiUrl(input) : API_URL;
  return activeApiUrl;
}

export interface AuthConfig {
  mode: "sample" | "live";
  allowSignup: boolean;
  inviteRequired: boolean;
  hasUsers: boolean;
}

export interface AuthUser {
  username: string;
  userId: string;
  displayName: string;
  role: "admin" | "user";
  status: "active" | "disabled";
  createdAt: string;
  lastLoginAt?: string;
}

export interface AuthIdentity {
  owner: string;
  username: string;
  displayName: string;
  role: "admin" | "user";
  status: "active" | "disabled";
  mode: "sample" | "live";
}

export class FuseApi {
  constructor(readonly token: string) {}
  async request<T>(path: string, body?: unknown, method?: string): Promise<T> {
    const response = await fetch(`${activeApiUrl}${path}`, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: {
        Authorization: `Bearer ${this.token}`,
        ...(body === undefined || body instanceof FormData
          ? {}
          : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
    });
    const payload = await readApiPayload<T>(response);
    return payload;
  }
  url(path: string) {
    return path.startsWith("http") ? path : `${activeApiUrl}${path}`;
  }
}

export async function fetchAuthConfig(baseUrl = activeApiUrl): Promise<AuthConfig> {
  const response = await fetch(`${baseUrl}/api/auth/config`);
  return readApiPayload<AuthConfig>(response, "Could not reach the CapyMate server.");
}

export async function loginAccount(input: {
  username: string;
  password: string;
}): Promise<{ token: string; mode: "sample" | "live"; user: AuthUser }> {
  const response = await fetch(`${activeApiUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return readApiPayload<{ token: string; mode: "sample" | "live"; user: AuthUser }>(
    response,
    "Could not sign in.",
  );
}

export async function registerAccount(input: {
  username: string;
  password: string;
  displayName?: string;
  inviteCode?: string;
}): Promise<{ token: string; mode: "sample" | "live"; user: AuthUser }> {
  const response = await fetch(`${activeApiUrl}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return readApiPayload<{ token: string; mode: "sample" | "live"; user: AuthUser }>(
    response,
    "Could not create your account.",
  );
}

export async function fetchMe(token: string): Promise<AuthIdentity> {
  const response = await fetch(`${activeApiUrl}/api/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return readApiPayload<AuthIdentity>(response, "Session expired. Sign in again.");
}

export async function createSession(
  accessKey?: string,
): Promise<{ token: string; mode: "sample" | "live" }> {
  const response = await fetch(`${activeApiUrl}/api/session`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accessKey }),
  });
  const payload = await readApiPayload<{ token: string; mode: "sample" | "live" }>(
    response,
    "Could not open your workspace.",
  );
  return payload;
}
