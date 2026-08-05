import { LinearGradient } from "expo-linear-gradient";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { alpha, radii, useColors } from "../theme";

export function ActionButtons({
  cancelLabel = "取消",
  confirmLabel = "确认",
  confirmDisabled = false,
  onCancel,
  onConfirm,
}: {
  cancelLabel?: string;
  confirmLabel?: string;
  confirmDisabled?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const c = useColors();
  return (
    <View style={styles.row}>
      <Pressable style={[styles.button, { backgroundColor: c.surface }]} onPress={onCancel}>
        <Text style={[styles.cancelText, { color: c.text }]}>{cancelLabel}</Text>
      </Pressable>
      <Pressable
        style={[styles.button, styles.confirm, { overflow: "hidden" }]}
        onPress={onConfirm}
        disabled={confirmDisabled}
      >
        <LinearGradient
          colors={confirmDisabled ? [c.muted, c.muted] : [c.accent, alpha(c.accent, 0.7)]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
        <Text style={styles.confirmText}>{confirmLabel}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 10, paddingTop: 4, paddingBottom: 4 },
  button: {
    flex: 1,
    minHeight: 42,
    borderRadius: radii.button,
    alignItems: "center",
    justifyContent: "center",
  },
  confirm: { overflow: "hidden" },
  cancelText: { fontSize: 15, fontWeight: "700" },
  confirmText: { color: "#fff", fontSize: 15, fontWeight: "700" },
});
