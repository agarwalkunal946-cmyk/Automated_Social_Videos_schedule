import { useState } from "react";
import { Alert, FlatList, Modal, Platform, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from "react-native";
import { useVideoPlayer, VideoView } from "expo-video";
import { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { api, formatDateTime, mediaUrl, PLATFORMS, STATUS_LABELS } from "./api";
import { Button, Card, Chip, colors, StatusPill } from "./ui";

const FILTERS = [["all", "All"], ["review", "Needs review"], ["approved", "Approved"], ["scheduled", "Scheduled"]];

function PlayerModal({ uri, title, onClose }) {
  const player = useVideoPlayer(uri, (instance) => {
    instance.loop = true;
    instance.play();
  });
  return (
    <Modal visible animationType="slide" onRequestClose={onClose} transparent>
      <View style={s.playerBackdrop}>
        <View style={s.playerBox}>
          <Text style={s.playerTitle} numberOfLines={2}>{title}</Text>
          <VideoView player={player} style={s.video} nativeControls contentFit="contain" fullscreenOptions={{ enable: true }} />
          <Button title="Close" variant="ghost" onPress={onClose} />
        </View>
      </View>
    </Modal>
  );
}

/** Opens the Android date picker, then the time picker. Resolves with a Date, or null if cancelled. */
function pickDateTime() {
  return new Promise((resolve) => {
    const start = new Date(Date.now() + 60 * 60 * 1000);
    start.setMinutes(0, 0, 0);
    DateTimePickerAndroid.open({
      value: start,
      mode: "date",
      minimumDate: new Date(),
      onDismiss: () => resolve(null),
      onValueChange: (_, day) => {
        DateTimePickerAndroid.open({
          value: start,
          mode: "time",
          is24Hour: false,
          onDismiss: () => resolve(null),
          onValueChange: (__, time) => {
            const chosen = new Date(day);
            chosen.setHours(time.getHours(), time.getMinutes(), 0, 0);
            resolve(chosen);
          },
        });
      },
    });
  });
}

function ClipCard({ post, onChange, onRemove, onPlay, notify }) {
  const [busy, setBusy] = useState("");
  const [drafts, setDrafts] = useState(post.copy || {});

  async function patch(body, label) {
    setBusy(label);
    try {
      const updated = await api(`/posts/${post.id}`, { method: "PATCH", body, timeout: 5 * 60 * 1000 });
      onChange(updated);
      return updated;
    } finally {
      setBusy("");
    }
  }

  async function approve() {
    try { await patch({ status: "approved" }, "approve"); notify("Approved. Schedule it when you're ready.", "success"); }
    catch (error) { notify(error.message, "error"); }
  }

  async function schedule() {
    if (Platform.OS !== "android") return;
    const when = await pickDateTime();
    if (!when) return;
    if (when <= new Date()) { notify("Choose a future date and time.", "error"); return; }
    try {
      if (post.status !== "approved") await patch({ status: "approved" }, "schedule");
      const saved = await patch({ status: "scheduled", scheduled_at: when.toISOString() }, "schedule");
      notify(`Scheduled for ${formatDateTime(saved.scheduled_at)}.`, "success");
    } catch (error) {
      notify(error.message, "error");
    }
  }

  async function unschedule() {
    try { await patch({ status: "approved", scheduled_at: null }, "unschedule"); notify("Moved back to approved.", "info"); }
    catch (error) { notify(error.message, "error"); }
  }

  async function saveCaption(platform) {
    if ((drafts[platform] || "") === (post.copy?.[platform] || "")) return;
    try { await patch({ copy: { ...post.copy, [platform]: drafts[platform] || "" } }, "caption"); notify(`${PLATFORMS[platform]?.name} caption saved.`, "success"); }
    catch (error) { notify(error.message, "error"); }
  }

  function confirmDelete() {
    Alert.alert("Delete this clip?", "It is removed from the app. Posts already on YouTube or LinkedIn stay there.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          setBusy("delete");
          try { await api(`/posts/${post.id}`, { method: "DELETE" }); onRemove(post.id); notify("Clip deleted.", "success"); }
          catch (error) { notify(error.message, "error"); setBusy(""); }
        },
      },
    ]);
  }

  const errors = Object.entries(post.platform_results || {}).filter(([, result]) => result?.error);

  return (
    <Card style={s.card}>
      <View style={s.cardHead}>
        <Text style={s.cardTitle} numberOfLines={2}>{post.title}</Text>
        <StatusPill status={post.status} label={STATUS_LABELS[post.status] || post.status} />
      </View>
      <Text style={s.meta}>{post.duration} · {post.edit_settings?.aspect_ratio || ""} · from {post.source}</Text>
      {post.scheduled_at ? <Text style={s.when}>⏰ {formatDateTime(post.scheduled_at)}</Text> : null}
      {post.clip_url ? (
        <Pressable style={s.play} onPress={() => onPlay(post)}>
          <Text style={s.playIcon}>▶</Text>
          <Text style={s.playText}>Play clip</Text>
        </Pressable>
      ) : null}
      {post.reason ? <Text style={s.reason}>{post.reason}</Text> : null}
      {(post.platforms || []).map((platform) => (
        <View key={platform} style={s.caption}>
          <Text style={[s.captionLabel, { color: PLATFORMS[platform]?.color || colors.text2 }]}>{PLATFORMS[platform]?.name || platform}</Text>
          <TextInput
            style={s.captionInput}
            multiline
            value={drafts[platform] ?? ""}
            onChangeText={(text) => setDrafts((current) => ({ ...current, [platform]: text }))}
            onEndEditing={() => saveCaption(platform)}
            editable={post.status !== "published"}
          />
        </View>
      ))}
      {errors.map(([platform, result]) => (
        <Text key={platform} style={s.error}>{PLATFORMS[platform]?.name}: {result.error}</Text>
      ))}
      <View style={s.actions}>
        <Button small title="Delete" variant="danger" onPress={confirmDelete} busy={busy === "delete"} disabled={Boolean(busy)} />
        <View style={s.actionsRight}>
          {(post.status === "review" || post.status === "failed") && <Button small title="✓ Approve" onPress={approve} busy={busy === "approve"} disabled={Boolean(busy)} />}
          {(post.status === "approved" || post.status === "review" || post.status === "failed") && <Button small title="Schedule" variant="ghost" onPress={schedule} busy={busy === "schedule"} disabled={Boolean(busy)} />}
          {post.status === "scheduled" && <Button small title="Unschedule" variant="ghost" onPress={unschedule} busy={busy === "unschedule"} disabled={Boolean(busy)} />}
        </View>
      </View>
    </Card>
  );
}

export default function ReviewScreen({ posts, setPosts, refresh, refreshing, notify }) {
  const [filter, setFilter] = useState("all");
  const [playing, setPlaying] = useState(null);
  const shown = posts.filter((post) => filter === "all" || post.status === filter);

  const upsert = (updated) => setPosts((current) => current.map((item) => (item.id === updated.id ? updated : item)));
  const remove = (id) => setPosts((current) => current.filter((item) => item.id !== id));

  return (
    <View style={s.page}>
      <FlatList
        data={shown}
        keyExtractor={(item) => item.id}
        contentContainerStyle={s.list}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} colors={[colors.accent]} />}
        ListHeaderComponent={
          <View>
            <Text style={s.kicker}>YOUR WORKFLOW</Text>
            <Text style={s.title}>Review queue</Text>
            <View style={s.filters}>
              {FILTERS.map(([key, label]) => (
                <Chip key={key} label={`${label} ${key === "all" ? posts.length : posts.filter((post) => post.status === key).length}`} active={filter === key} onPress={() => setFilter(key)} />
              ))}
            </View>
          </View>
        }
        ListEmptyComponent={
          <Card style={s.empty}>
            <Text style={s.emptyTitle}>{posts.length ? "Nothing in this filter" : "No clips yet"}</Text>
            <Text style={s.meta}>{posts.length ? "Choose another filter." : "Create clips from a video and they will wait here for your approval. Pull down to refresh."}</Text>
          </Card>
        }
        renderItem={({ item }) => <ClipCard post={item} onChange={upsert} onRemove={remove} onPlay={setPlaying} notify={notify} />}
      />
      {playing ? <PlayerModal uri={mediaUrl(playing.clip_url)} title={playing.title} onClose={() => setPlaying(null)} /> : null}
    </View>
  );
}

const s = StyleSheet.create({
  page: { flex: 1 },
  list: { padding: 18, paddingBottom: 40 },
  kicker: { color: colors.accent, fontWeight: "800", fontSize: 12, letterSpacing: 1.5 },
  title: { color: colors.text, fontSize: 28, fontWeight: "800", marginTop: 4 },
  filters: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 14, marginBottom: 6 },
  card: { marginTop: 12 },
  cardHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 10 },
  cardTitle: { color: colors.text, fontSize: 16, fontWeight: "800", flex: 1 },
  meta: { color: colors.text2, fontSize: 12, marginTop: 4 },
  when: { color: "#5ab0ff", fontSize: 13, marginTop: 6, fontWeight: "700" },
  play: { marginTop: 12, height: 120, borderRadius: 14, backgroundColor: "#000", borderWidth: 1, borderColor: colors.line, alignItems: "center", justifyContent: "center", gap: 6 },
  playIcon: { color: "#fff", fontSize: 28 },
  playText: { color: colors.text2, fontSize: 12, fontWeight: "700" },
  reason: { color: colors.text2, fontSize: 13, marginTop: 10, lineHeight: 18 },
  caption: { marginTop: 12 },
  captionLabel: { fontSize: 12, fontWeight: "800", marginBottom: 6 },
  captionInput: { color: colors.text, backgroundColor: colors.panel2, borderRadius: 10, borderWidth: 1, borderColor: colors.line, padding: 10, minHeight: 64, textAlignVertical: "top", fontSize: 13 },
  error: { color: colors.bad, fontSize: 12, marginTop: 8 },
  actions: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 14, gap: 8 },
  actionsRight: { flexDirection: "row", gap: 8 },
  empty: { marginTop: 16, alignItems: "center" },
  emptyTitle: { color: colors.text, fontWeight: "800", fontSize: 16 },
  playerBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.85)", justifyContent: "center", padding: 16 },
  playerBox: { backgroundColor: colors.panel, borderRadius: 18, padding: 14, gap: 12 },
  playerTitle: { color: colors.text, fontWeight: "800", fontSize: 15 },
  video: { width: "100%", height: 420, backgroundColor: "#000", borderRadius: 12 },
});
