import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

export const colors = {
  bg: "#0b0b10",
  panel: "#15151d",
  panel2: "#1d1d28",
  line: "#2a2a38",
  text: "#f2f2f7",
  text2: "#a9a9b8",
  text3: "#71717f",
  accent: "#8b7bff",
  accentSoft: "rgba(139, 123, 255, 0.16)",
  good: "#3ddc97",
  warn: "#ffbe55",
  bad: "#ff6b6b",
};

export function Button({ title, onPress, variant = "primary", disabled, busy, small, style }) {
  const look = styles[`btn_${variant}`] || styles.btn_primary;
  const textLook = styles[`btnText_${variant}`] || styles.btnText_primary;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      style={({ pressed }) => [styles.btn, small && styles.btnSmall, look, (disabled || busy) && styles.disabled, pressed && styles.pressed, style]}
    >
      {busy ? <ActivityIndicator color={variant === "primary" ? "#fff" : colors.text} size="small" /> : null}
      <Text style={[styles.btnText, small && styles.btnTextSmall, textLook]}>{title}</Text>
    </Pressable>
  );
}

export function Chip({ label, active, onPress, color }) {
  return (
    <Pressable onPress={onPress} style={[styles.chip, active && styles.chipActive, active && color ? { borderColor: color } : null]}>
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </Pressable>
  );
}

export function Card({ children, style }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function StatusPill({ status, label }) {
  const tone = {
    review: colors.warn,
    approved: colors.accent,
    scheduled: "#5ab0ff",
    published: colors.good,
    failed: colors.bad,
  }[status] || colors.text3;
  return (
    <View style={[styles.pill, { borderColor: tone }]}>
      <Text style={[styles.pillText, { color: tone }]}>{label}</Text>
    </View>
  );
}

export const styles = StyleSheet.create({
  btn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 13, paddingHorizontal: 18, borderRadius: 14 },
  btnSmall: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10 },
  btn_primary: { backgroundColor: colors.accent },
  btn_ghost: { backgroundColor: colors.panel2, borderWidth: 1, borderColor: colors.line },
  btn_danger: { backgroundColor: "rgba(255, 107, 107, 0.12)", borderWidth: 1, borderColor: "rgba(255, 107, 107, 0.4)" },
  btnText: { fontSize: 15, fontWeight: "700" },
  btnTextSmall: { fontSize: 13 },
  btnText_primary: { color: "#fff" },
  btnText_ghost: { color: colors.text },
  btnText_danger: { color: colors.bad },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.8 },
  chip: { paddingVertical: 8, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.panel2 },
  chipActive: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  chipText: { color: colors.text2, fontWeight: "600", fontSize: 13 },
  chipTextActive: { color: colors.text },
  card: { backgroundColor: colors.panel, borderRadius: 18, borderWidth: 1, borderColor: colors.line, padding: 16 },
  pill: { borderWidth: 1, borderRadius: 999, paddingVertical: 3, paddingHorizontal: 9 },
  pillText: { fontSize: 11, fontWeight: "700" },
});
