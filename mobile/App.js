import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, KeyboardAvoidingView, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { api, loadToken, login, saveToken, setAuthLostHandler } from "./src/api";
import { Button, Card, colors } from "./src/ui";
import CreateScreen from "./src/CreateScreen";
import ReviewScreen from "./src/ReviewScreen";
import AccountsScreen from "./src/AccountsScreen";

const TABS = [
  ["create", "Create", "＋"],
  ["review", "Review", "☷"],
  ["accounts", "Accounts", "⚭"],
];

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Main />
    </SafeAreaProvider>
  );
}

function Main() {
  const insets = useSafeAreaInsets();
  const [phase, setPhase] = useState("waking"); // waking | login | ready | offline
  const [passwordRequired, setPasswordRequired] = useState(false);
  const [tab, setTab] = useState("create");
  const [posts, setPosts] = useState([]);
  const [accounts, setAccounts] = useState({});
  const [config, setConfig] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [toasts, setToasts] = useState([]);
  const appState = useRef(AppState.currentState);

  const notify = useCallback((message, type = "info") => {
    const id = Math.random().toString(36).slice(2);
    setToasts((current) => [...current.slice(-2), { id, message, type }]);
    setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), type === "error" ? 6500 : 3800);
  }, []);

  const loadAll = useCallback(async () => {
    const [settings, savedPosts, socialAccounts] = await Promise.all([api("/config"), api("/posts"), api("/social/accounts")]);
    setConfig(settings);
    setPosts(savedPosts || []);
    setAccounts(socialAccounts || {});
  }, []);

  const boot = useCallback(async () => {
    setPhase("waking");
    try {
      const token = await loadToken();
      const health = await api("/health", { timeout: 150000 });
      setPasswordRequired(Boolean(health?.password_required));
      if (health?.password_required && !token) {
        setPhase("login");
        return;
      }
      await loadAll();
      setPhase("ready");
    } catch (error) {
      if (error.status === 401) setPhase("login");
      else setPhase("offline");
    }
  }, [loadAll]);

  useEffect(() => {
    setAuthLostHandler(() => setPhase("login"));
    boot();
  }, [boot]);

  // Coming back from the browser after connecting an account: refresh what changed.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (appState.current.match(/inactive|background/) && next === "active" && phase === "ready") {
        loadAll().catch(() => {});
      }
      appState.current = next;
    });
    return () => subscription.remove();
  }, [phase, loadAll]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try { await loadAll(); } catch (error) { notify(error.message, "error"); } finally { setRefreshing(false); }
  }, [loadAll, notify]);

  async function logout() {
    await saveToken("");
    setPosts([]);
    setPhase("login");
  }

  const reviewCount = posts.filter((post) => post.status === "review").length;

  return (
    <View style={[s.root, { paddingTop: insets.top }]}>
      <View style={s.header}>
        <View style={s.brandMark}><Text style={s.brandMarkText}>▶</Text></View>
        <Text style={s.brand}>clipflow</Text>
        <View style={s.headerRight}>
          <View style={[s.statusDot, { backgroundColor: phase === "ready" ? colors.good : phase === "offline" ? colors.bad : colors.warn }]} />
          <Text style={s.headerText}>{phase === "ready" ? config?.ai?.label || "Online" : phase === "offline" ? "Offline" : phase === "login" ? "Locked" : "Waking up…"}</Text>
        </View>
      </View>

      <View style={s.body}>
        {phase === "waking" && (
          <View style={s.center}>
            <ActivityIndicator color={colors.accent} size="large" />
            <Text style={s.centerTitle}>Waking up the server…</Text>
            <Text style={s.centerText}>Free hosting sleeps when nobody uses it. The first start can take up to a minute.</Text>
          </View>
        )}
        {phase === "offline" && (
          <View style={s.center}>
            <Text style={s.centerTitle}>Can't reach the server</Text>
            <Text style={s.centerText}>Check your internet connection and try again.</Text>
            <Button title="Try again" onPress={boot} style={{ marginTop: 18 }} />
          </View>
        )}
        {phase === "login" && <LoginScreen onUnlocked={async () => { await loadAll(); setPhase("ready"); }} />}
        {phase === "ready" && tab === "create" && (
          <CreateScreen
            accounts={accounts}
            notify={notify}
            onCreated={(created) => { setPosts((current) => [...created, ...current]); setTab("review"); }}
          />
        )}
        {phase === "ready" && tab === "review" && <ReviewScreen posts={posts} setPosts={setPosts} refresh={refresh} refreshing={refreshing} notify={notify} />}
        {phase === "ready" && tab === "accounts" && (
          <AccountsScreen accounts={accounts} config={config} refresh={refresh} refreshing={refreshing} notify={notify} onLogout={logout} passwordRequired={passwordRequired} />
        )}
      </View>

      {phase === "ready" && (
        <View style={[s.tabs, { paddingBottom: Math.max(insets.bottom, 10) }]}>
          {TABS.map(([key, label, icon]) => (
            <Pressable key={key} style={s.tab} onPress={() => setTab(key)}>
              <Text style={[s.tabIcon, tab === key && s.tabActive]}>{icon}</Text>
              <Text style={[s.tabLabel, tab === key && s.tabActive]}>{label}</Text>
              {key === "review" && reviewCount > 0 && <View style={s.badge}><Text style={s.badgeText}>{reviewCount}</Text></View>}
            </Pressable>
          ))}
        </View>
      )}

      <View style={[s.toasts, { bottom: insets.bottom + 84 }]} pointerEvents="none">
        {toasts.map((toast) => (
          <View key={toast.id} style={[s.toast, toast.type === "error" && s.toastError, toast.type === "success" && s.toastSuccess]}>
            <Text style={s.toastText}>{toast.message}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function LoginScreen({ onUnlocked }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!password.trim()) return;
    setBusy(true);
    setError("");
    try {
      await login(password.trim());
      await onUnlocked();
    } catch (failure) {
      setError(failure.status === 401 ? "Wrong password. Try again." : failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView style={s.center} behavior="padding">
      <Card style={s.loginCard}>
        <Text style={s.centerTitle}>Private workspace</Text>
        <Text style={s.centerText}>Enter the password you use on the website.</Text>
        <TextInput
          style={s.input}
          secureTextEntry
          autoFocus
          value={password}
          onChangeText={setPassword}
          onSubmitEditing={submit}
          placeholder="Password"
          placeholderTextColor={colors.text3}
        />
        {error ? <Text style={s.error}>{error}</Text> : null}
        <Button title="Unlock" onPress={submit} busy={busy} disabled={!password.trim()} />
      </Card>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 18, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.line },
  brandMark: { width: 30, height: 30, borderRadius: 9, backgroundColor: colors.accentSoft, alignItems: "center", justifyContent: "center" },
  brandMarkText: { color: colors.accent, fontSize: 14 },
  brand: { color: colors.text, fontSize: 20, fontWeight: "800" },
  headerRight: { marginLeft: "auto", flexDirection: "row", alignItems: "center", gap: 6, maxWidth: "55%" },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  headerText: { color: colors.text2, fontSize: 12, fontWeight: "600" },
  body: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  centerTitle: { color: colors.text, fontSize: 20, fontWeight: "800", marginTop: 14, textAlign: "center" },
  centerText: { color: colors.text2, fontSize: 14, marginTop: 6, textAlign: "center", lineHeight: 20 },
  loginCard: { width: "100%", gap: 12 },
  input: { color: colors.text, backgroundColor: colors.panel2, borderRadius: 12, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16 },
  error: { color: colors.bad, fontSize: 13 },
  tabs: { flexDirection: "row", borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.panel, paddingTop: 8 },
  tab: { flex: 1, alignItems: "center", gap: 2 },
  tabIcon: { color: colors.text3, fontSize: 18 },
  tabLabel: { color: colors.text3, fontSize: 12, fontWeight: "700" },
  tabActive: { color: colors.accent },
  badge: { position: "absolute", top: -4, right: "28%", backgroundColor: colors.accent, borderRadius: 9, minWidth: 18, paddingHorizontal: 5, alignItems: "center" },
  badgeText: { color: "#fff", fontSize: 11, fontWeight: "800" },
  toasts: { position: "absolute", left: 16, right: 16, gap: 8 },
  toast: { backgroundColor: colors.panel2, borderRadius: 12, borderWidth: 1, borderColor: colors.line, padding: 12 },
  toastError: { borderColor: colors.bad },
  toastSuccess: { borderColor: colors.good },
  toastText: { color: colors.text, fontSize: 13 },
});
