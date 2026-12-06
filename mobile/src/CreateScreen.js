import { useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import { api, newJobId, PLATFORMS, uploadVideo } from "./api";
import { Button, Card, Chip, colors } from "./ui";

const FORMATS = [["auto", "Auto"], ["9:16", "9:16 Shorts"], ["1:1", "Square"], ["16:9", "Wide"]];
const CAPTIONS = [["auto", "Auto"], ["white", "White"], ["yellow", "Yellow"], ["off", "Off"]];
const STEP_LABELS = {
  starting: "Starting…",
  analyzing: "Reading the video",
  transcribing: "Listening to the speech",
  planning: "Picking the best moments",
  rendering: "Rendering clips",
  done: "Done",
};

/** Same instructions the website adds to the prompt. */
function buildPrompt({ prompt, clipCount, format, captions }) {
  const lines = [prompt.trim()];
  lines.push(`Make ${clipCount} clip${clipCount > 1 ? "s" : ""} if the video has enough distinct strong moments.`);
  if (format === "9:16") lines.push("Use a 9:16 vertical canvas.");
  if (format === "1:1") lines.push("Use a 1:1 square canvas.");
  if (format === "16:9") lines.push("Use a 16:9 horizontal canvas.");
  if (captions === "off") lines.push("Do not add subtitles.");
  if (captions === "white" || captions === "yellow") lines.push(`Add ${captions} subtitles positioned at the bottom.`);
  return lines.filter(Boolean).join("\n").slice(0, 2000);
}

export default function CreateScreen({ accounts, notify, onCreated }) {
  // Platforms switched on in the backend (ENABLED_PLATFORMS); YouTube and LinkedIn until it answers.
  const enabled = Object.keys(PLATFORMS).filter((key) => (accounts?.[key] ? accounts[key].enabled : ["youtube", "linkedin"].includes(key)));
  const [asset, setAsset] = useState(null);
  const [fileId, setFileId] = useState("");
  const [uploadPct, setUploadPct] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [clipCount, setClipCount] = useState(2);
  const [format, setFormat] = useState("auto");
  const [captions, setCaptions] = useState("auto");
  const [platforms, setPlatforms] = useState(["youtube", "linkedin"]);
  const [generating, setGenerating] = useState(false);
  const [progress, setProgress] = useState(null);
  const [startedAt, setStartedAt] = useState(0);
  const [, setTick] = useState(0);
  const pollRef = useRef(null);

  useEffect(() => () => clearInterval(pollRef.current), []);
  useEffect(() => {
    if (!generating) return undefined;
    const timer = setInterval(() => setTick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [generating]);

  async function pickVideo() {
    const result = await DocumentPicker.getDocumentAsync({ type: "video/*", copyToCacheDirectory: true });
    if (result.canceled || !result.assets?.length) return;
    const picked = result.assets[0];
    setAsset(picked);
    setFileId("");
    setUploadPct(0);
    setUploading(true);
    try {
      const uploaded = await uploadVideo(picked, setUploadPct);
      setFileId(uploaded.file_id);
      notify("Video uploaded. Now describe the edit.", "success");
    } catch (error) {
      setAsset(null);
      notify(error.message, "error");
    } finally {
      setUploading(false);
    }
  }

  function togglePlatform(key) {
    setPlatforms((current) => (current.includes(key) ? current.filter((item) => item !== key) : [...current, key]));
  }

  async function generate() {
    const chosen = platforms.filter((key) => enabled.includes(key));
    if (!fileId || !chosen.length) {
      notify(!fileId ? "Upload a video first." : "Choose at least one platform.", "error");
      return;
    }
    const jobId = newJobId();
    setGenerating(true);
    setStartedAt(Date.now());
    setProgress({ stage: "starting" });
    const controller = new AbortController();
    // The free host's proxy can drop the long edit request even though the edit finishes,
    // so the progress check can also finish the job: on "done" it loads the new clips itself.
    const viaProgress = new Promise((resolve, reject) => {
      let started = false;
      pollRef.current = setInterval(async () => {
        try {
          const current = await api(`/progress/${jobId}`, { timeout: 15000 });
          setProgress(current);
          if (current.stage !== "waiting") started = true;
          if (current.stage === "done" && Array.isArray(current.post_ids)) {
            const ids = new Set(current.post_ids);
            const all = await api("/posts");
            resolve({ posts: (all || []).filter((post) => ids.has(post.id)), warnings: current.warnings || [] });
          } else if (current.stage === "error") {
            reject(new Error(current.detail || "Editing failed."));
          } else if (started && current.stage === "waiting") {
            reject(new Error("The server restarted while editing (it may have run out of memory). Try a shorter video."));
          }
        } catch { /* keep the last step */ }
      }, 2500);
    });
    const viaRequest = api("/generate", {
      method: "POST",
      timeout: 30 * 60 * 1000,
      signal: controller.signal,
      body: { file_id: fileId, prompt: buildPrompt({ prompt, clipCount, format, captions }), platforms: chosen, clip_count: clipCount, job_id: jobId },
    }).catch((error) => {
      // Dropped connection or proxy timeout: keep waiting for the progress check instead.
      if (error.network || [502, 503, 504].includes(error.status)) return new Promise(() => {});
      throw error;
    });
    try {
      const data = await Promise.race([viaRequest, viaProgress]);
      const created = data?.posts || [];
      notify(`${created.length} clip${created.length === 1 ? "" : "s"} ready for review.`, "success");
      if (data?.warnings?.length) notify(`Not applied: ${data.warnings.join(" · ")}`, "info");
      setAsset(null);
      setFileId("");
      setPrompt("");
      onCreated(created);
    } catch (error) {
      notify(error.message, "error");
    } finally {
      clearInterval(pollRef.current);
      controller.abort();
      setGenerating(false);
      setProgress(null);
    }
  }

  const elapsed = startedAt ? Math.round((Date.now() - startedAt) / 1000) : 0;

  return (
    <ScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
      <Text style={s.kicker}>STUDIO</Text>
      <Text style={s.title}>Create clips</Text>
      <Text style={s.sub}>Upload a video, tell the AI what to make, then review the clips.</Text>

      <Card style={s.gap}>
        <Text style={s.label}>1 · VIDEO</Text>
        {asset ? (
          <View style={s.fileBox}>
            <Text style={s.fileName} numberOfLines={1}>{asset.name}</Text>
            <Text style={s.fileMeta}>
              {asset.size ? `${(asset.size / 1048576).toFixed(1)} MB · ` : ""}
              {uploading ? `Uploading ${Math.round(uploadPct * 100)}%` : fileId ? "Uploaded ✓" : ""}
            </Text>
            {uploading && <View style={s.bar}><View style={[s.barFill, { width: `${Math.round(uploadPct * 100)}%` }]} /></View>}
          </View>
        ) : (
          <Text style={s.hint}>MP4, MOV, WEBM or M4V with clear speech. Short videos (1–3 min) work best on the free server.</Text>
        )}
        <Button title={asset ? "Choose another video" : "Choose video"} variant={asset ? "ghost" : "primary"} onPress={pickVideo} disabled={uploading || generating} />
      </Card>

      <Card style={s.gap}>
        <Text style={s.label}>2 · DESCRIBE THE EDIT</Text>
        <TextInput
          style={s.input}
          multiline
          maxLength={500}
          value={prompt}
          onChangeText={setPrompt}
          placeholder="e.g. Find the 2 most useful tips and start each clip right on the main point."
          placeholderTextColor={colors.text3}
          editable={!generating}
        />
        <Text style={s.small}>CLIPS</Text>
        <View style={s.row}>{[1, 2, 3, 4].map((count) => <Chip key={count} label={String(count)} active={clipCount === count} onPress={() => setClipCount(count)} />)}</View>
        <Text style={s.small}>FORMAT</Text>
        <View style={s.row}>{FORMATS.map(([key, label]) => <Chip key={key} label={label} active={format === key} onPress={() => setFormat(key)} />)}</View>
        <Text style={s.small}>CAPTIONS</Text>
        <View style={s.row}>{CAPTIONS.map(([key, label]) => <Chip key={key} label={label} active={captions === key} onPress={() => setCaptions(key)} />)}</View>
        <Text style={s.small}>PUBLISH TO</Text>
        <View style={s.row}>
          {enabled.map((key) => <Chip key={key} label={PLATFORMS[key].name} color={PLATFORMS[key].color} active={platforms.includes(key)} onPress={() => togglePlatform(key)} />)}
        </View>
      </Card>

      {generating ? (
        <Card style={[s.gap, s.progressCard]}>
          <Text style={s.progressTitle}>{STEP_LABELS[progress?.stage] || "Working…"}</Text>
          {progress?.detail ? <Text style={s.hint}>{progress.detail}</Text> : null}
          <Text style={s.small}>{`${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")} elapsed · the free server is slow, keep the app open`}</Text>
        </Card>
      ) : null}

      <Button title={generating ? "Editing video…" : "Edit video with AI"} onPress={generate} busy={generating} disabled={!fileId || uploading} style={s.gap} />
    </ScrollView>
  );
}

const s = StyleSheet.create({
  page: { padding: 18, paddingBottom: 40 },
  gap: { marginTop: 14 },
  kicker: { color: colors.accent, fontWeight: "800", fontSize: 12, letterSpacing: 1.5 },
  title: { color: colors.text, fontSize: 28, fontWeight: "800", marginTop: 4 },
  sub: { color: colors.text2, fontSize: 14, marginTop: 4 },
  label: { color: colors.text3, fontSize: 12, fontWeight: "800", letterSpacing: 1.2, marginBottom: 10 },
  small: { color: colors.text3, fontSize: 11, fontWeight: "800", letterSpacing: 1.1, marginTop: 14, marginBottom: 8 },
  hint: { color: colors.text2, fontSize: 13, marginBottom: 12, lineHeight: 19 },
  fileBox: { backgroundColor: colors.panel2, borderRadius: 12, padding: 12, marginBottom: 12 },
  fileName: { color: colors.text, fontWeight: "700" },
  fileMeta: { color: colors.text2, fontSize: 12, marginTop: 3 },
  bar: { height: 6, borderRadius: 3, backgroundColor: colors.line, marginTop: 8, overflow: "hidden" },
  barFill: { height: 6, backgroundColor: colors.accent },
  input: { minHeight: 90, color: colors.text, backgroundColor: colors.panel2, borderRadius: 12, borderWidth: 1, borderColor: colors.line, padding: 12, textAlignVertical: "top", fontSize: 14 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  progressCard: { borderColor: colors.accent },
  progressTitle: { color: colors.text, fontWeight: "800", fontSize: 16, marginBottom: 4 },
});
