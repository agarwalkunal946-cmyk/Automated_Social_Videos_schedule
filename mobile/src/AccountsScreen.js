import { Alert, Linking, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { api, BACKEND, connectUrl, PLATFORMS } from "./api";
import { Button, Card, colors } from "./ui";

const ORDER = ["youtube", "linkedin", "instagram", "x"];

export default function AccountsScreen({ accounts, config, refresh, refreshing, notify, onLogout, passwordRequired }) {
  async function connect(key) {
    // Sign-in happens in the browser; come back to the app afterwards and it refreshes on its own.
    await Linking.openURL(connectUrl(key));
  }

  function disconnect(key) {
    Alert.alert(`Disconnect ${PLATFORMS[key].name}?`, "Scheduled posts for it will fail until you connect again.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Disconnect",
        style: "destructive",
        onPress: async () => {
          try { await api(`/social/${key}`, { method: "DELETE" }); notify(`${PLATFORMS[key].name} disconnected.`, "info"); refresh(); }
          catch (error) { notify(error.message, "error"); }
        },
      },
    ]);
  }

  return (
    <ScrollView
      contentContainerStyle={s.page}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} colors={[colors.accent]} />}
    >
      <Text style={s.kicker}>CONNECTED ACCOUNTS</Text>
      <Text style={s.title}>Accounts</Text>
      <Text style={s.sub}>Connect a channel to schedule approved clips to it.</Text>

      {ORDER.map((key) => {
        const account = accounts?.[key] || {};
        const state = !account.enabled ? "Coming soon" : account.connected ? `Connected${account.display_name ? ` · ${account.display_name}` : ""}` : account.configured ? "Not connected" : "App keys missing on the server";
        return (
          <Card key={key} style={s.card}>
            <View style={s.head}>
              <View style={[s.dot, { backgroundColor: PLATFORMS[key].color }]} />
              <Text style={s.name}>{PLATFORMS[key].name}</Text>
              <Text style={[s.state, account.connected && { color: colors.good }]}>{state}</Text>
            </View>
            {account.note ? <Text style={s.note}>{account.note}</Text> : null}
            {account.enabled ? (
              account.connected ? (
                <Button small title="Disconnect" variant="ghost" onPress={() => disconnect(key)} style={s.btn} />
              ) : (
                <Button small title={`Connect ${PLATFORMS[key].name}`} onPress={() => connect(key)} disabled={!account.configured} style={s.btn} />
              )
            ) : null}
          </Card>
        );
      })}

      <Card style={s.card}>
        <Text style={s.name}>Server</Text>
        <Text style={s.note}>{BACKEND}</Text>
        <Text style={s.note}>
          Editor: {config?.ai?.label || "…"} · Speech: {config?.local_transcription_available ? "ready" : "…"} · Rendering: {config?.video_rendering_available ? "ready" : "…"}
        </Text>
        <Text style={s.note}>Free hosting sleeps after 15 minutes. A restart clears clips and signed-in accounts, so connect again if they disappear.</Text>
        {passwordRequired ? <Button small title="Sign out" variant="danger" onPress={onLogout} style={s.btn} /> : null}
      </Card>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  page: { padding: 18, paddingBottom: 40 },
  kicker: { color: colors.accent, fontWeight: "800", fontSize: 12, letterSpacing: 1.5 },
  title: { color: colors.text, fontSize: 28, fontWeight: "800", marginTop: 4 },
  sub: { color: colors.text2, fontSize: 14, marginTop: 4, marginBottom: 4 },
  card: { marginTop: 12 },
  head: { flexDirection: "row", alignItems: "center", gap: 10 },
  dot: { width: 12, height: 12, borderRadius: 6 },
  name: { color: colors.text, fontWeight: "800", fontSize: 16, flex: 1 },
  state: { color: colors.text2, fontSize: 12, fontWeight: "700", maxWidth: "55%", textAlign: "right" },
  note: { color: colors.text2, fontSize: 12, marginTop: 8, lineHeight: 17 },
  btn: { marginTop: 12, alignSelf: "flex-start" },
});
