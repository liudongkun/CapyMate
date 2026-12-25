import { ChevronDown, ChevronUp, Server } from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  type AuthConfig,
  createSession,
  fetchAuthConfig,
  getApiUrl,
  loginAccount,
  normalizeApiUrl,
  registerAccount,
} from "./api";
import { t, useLanguage } from "./i18n";
import { Button, Card, colors, ErrorNotice, Field, Mascot, s } from "./ui";

type AuthMode = "login" | "register" | "key";

export function AuthScreen({
  initialApiUrl,
  initialError = "",
  onServerUrlChange,
  onAuthenticated,
}: {
  initialApiUrl: string;
  initialError?: string;
  onServerUrlChange: (url: string) => Promise<void>;
  onAuthenticated: (token: string) => Promise<void>;
}) {
  useLanguage();
  const [mode, setMode] = useState<AuthMode>("login");
  const [serverDraft, setServerDraft] = useState(initialApiUrl);
  const [showServer, setShowServer] = useState(Platform.OS !== "web");
  const [authConfig, setAuthConfig] = useState<AuthConfig | null>(null);
  const [serverStatus, setServerStatus] = useState<"checking" | "online" | "offline">("checking");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [accessKey, setAccessKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError);

  const probeServer = useCallback(async (url: string) => {
    setServerStatus("checking");
    try {
      const cfg = await fetchAuthConfig(url);
      setAuthConfig(cfg);
      setServerStatus("online");
      if (!cfg.hasUsers && cfg.allowSignup) {
        setMode("register");
      }
    } catch {
      setAuthConfig(null);
      setServerStatus("offline");
    }
  }, []);

  useEffect(() => {
    void probeServer(getApiUrl());
  }, [probeServer]);

  async function applyServerUrl() {
    setError("");
    try {
      const normalized = normalizeApiUrl(serverDraft);
      setServerDraft(normalized);
      await onServerUrlChange(normalized);
      await probeServer(normalized);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function submit() {
    setBusy(true);
    setError("");
    try {
      if (mode === "key") {
        const session = await createSession(accessKey || undefined);
        await onAuthenticated(session.token);
        return;
      }
      if (!username.trim() || !password) {
        throw new Error("Enter your username and password.");
      }
      if (mode === "register") {
        if (password.length < 8) {
          throw new Error("Password must be at least 8 characters.");
        }
        if (password !== confirmPassword) {
          throw new Error("Passwords do not match.");
        }
        const res = await registerAccount({
          username: username.trim(),
          password,
          displayName: displayName.trim() || undefined,
          inviteCode: inviteCode.trim() || undefined,
        });
        await onAuthenticated(res.token);
        return;
      }
      const res = await loginAccount({ username: username.trim(), password });
      await onAuthenticated(res.token);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const tabs: Array<{ id: AuthMode; label: string }> = [
    { id: "login", label: "Sign in" },
    { id: "register", label: "Create account" },
    { id: "key", label: "Access key" },
  ];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.canvas }}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={{
            flexGrow: 1,
            justifyContent: "center",
            alignItems: "center",
            padding: 24,
          }}
          keyboardShouldPersistTaps="handled"
        >
          <View style={{ width: "100%", maxWidth: 420, gap: 18, alignItems: "center" }}>
            <Mascot size={68} />
            <Text
              style={{
                fontSize: 30,
                color: colors.text,
                letterSpacing: -0.9,
                fontWeight: "600",
                textAlign: "center",
              }}
            >
              {t("Welcome to CapyMate.")}
            </Text>
            <Text style={[s.muted, { textAlign: "center" }]}>
              {t("A little room for your day.")}
            </Text>

            <Card style={{ width: "100%", gap: 4 }}>
              <View
                style={{
                  flexDirection: "row",
                  backgroundColor: "#F2F3F5",
                  borderRadius: 16,
                  padding: 4,
                  marginBottom: 14,
                }}
              >
                {tabs.map((tab) => {
                  const active = mode === tab.id;
                  return (
                    <Pressable
                      key={tab.id}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: active }}
                      onPress={() => {
                        setMode(tab.id);
                        setError("");
                      }}
                      style={{
                        flex: 1,
                        height: 36,
                        borderRadius: 12,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: active ? "#FFFFFF" : "transparent",
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 13,
                          fontWeight: active ? "600" : "500",
                          color: active ? colors.text : colors.muted,
                        }}
                      >
                        {t(tab.label)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <ErrorNotice error={error} />

              {mode === "key" ? (
                <>
                  <Field
                    label={t("Workspace access key")}
                    value={accessKey}
                    onChangeText={setAccessKey}
                    secureTextEntry
                    placeholder={t("Required for a live workspace")}
                  />
                  <Text style={[s.small, { marginBottom: 12 }]}>
                    {t("Single-owner key mode. Use Sign in or Create account for separate users.")}
                  </Text>
                </>
              ) : (
                <>
                  <Field
                    label={t("Username")}
                    value={username}
                    onChangeText={setUsername}
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder={t("e.g. alice or alice@example.com")}
                  />
                  {mode === "register" && (
                    <Field
                      label={t("Display name")}
                      value={displayName}
                      onChangeText={setDisplayName}
                      placeholder={t("Optional nickname")}
                    />
                  )}
                  <Field
                    label={t("Password")}
                    value={password}
                    onChangeText={setPassword}
                    secureTextEntry
                    placeholder={t(
                      mode === "register" ? "At least 8 characters" : "Enter your password",
                    )}
                  />
                  {mode === "register" && (
                    <Field
                      label={t("Confirm password")}
                      value={confirmPassword}
                      onChangeText={setConfirmPassword}
                      secureTextEntry
                      placeholder={t("Repeat your password")}
                    />
                  )}
                  {mode === "register" && authConfig?.inviteRequired && (
                    <Field
                      label={t("Invite code")}
                      value={inviteCode}
                      onChangeText={setInviteCode}
                      autoCapitalize="none"
                      autoCorrect={false}
                      placeholder={t("Ask the admin for an invite code")}
                    />
                  )}
                  {mode === "register" && authConfig && !authConfig.hasUsers && (
                    <Text style={[s.small, { marginBottom: 10, color: colors.blueDark }]}>
                      {t("The first account created becomes the admin.")}
                    </Text>
                  )}
                  {mode === "register" && authConfig && !authConfig.allowSignup && (
                    <Text style={[s.small, { marginBottom: 10, color: colors.danger }]}>
                      {t("Registration is closed. Ask an admin to create your account.")}
                    </Text>
                  )}
                </>
              )}

              <Button
                primary
                disabled={
                  busy || (mode === "register" && authConfig !== null && !authConfig.allowSignup)
                }
                onPress={() => void submit()}
              >
                {busy ? (
                  <ActivityIndicator size="small" color={colors.text} />
                ) : mode === "login" ? (
                  t("Sign in")
                ) : mode === "register" ? (
                  t("Create account")
                ) : (
                  t("Open workspace")
                )}
              </Button>

              <View
                style={{
                  marginTop: 14,
                  borderTopWidth: 1,
                  borderTopColor: colors.line,
                  paddingTop: 12,
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setShowServer((v) => !v)}
                  style={[s.between, { paddingVertical: 2 }]}
                >
                  <View style={[s.row, { gap: 8 }]}>
                    <Server size={14} color={colors.muted} />
                    <View
                      style={{
                        width: 7,
                        height: 7,
                        borderRadius: 4,
                        backgroundColor:
                          serverStatus === "online"
                            ? "#22A06B"
                            : serverStatus === "checking"
                              ? "#D9A400"
                              : colors.danger,
                      }}
                    />
                    <Text style={s.small}>
                      {t("Server")}: {getApiUrl()}
                    </Text>
                  </View>
                  {showServer ? (
                    <ChevronUp size={15} color={colors.muted} />
                  ) : (
                    <ChevronDown size={15} color={colors.muted} />
                  )}
                </Pressable>
                {showServer && (
                  <View style={{ marginTop: 10, gap: 6 }}>
                    <Field
                      label={t("Server URL")}
                      value={serverDraft}
                      onChangeText={setServerDraft}
                      autoCapitalize="none"
                      autoCorrect={false}
                      placeholder="http://192.168.5.7:8081"
                    />
                    <Button small onPress={() => void applyServerUrl()}>
                      {t("Save server URL")}
                    </Button>
                    <Text style={s.small}>
                      {t(
                        "On iPhone, use your LAN IP (Wi-Fi), Tailscale IP, or HTTPS cloud URL instead of localhost.",
                      )}
                    </Text>
                  </View>
                )}
              </View>
            </Card>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
