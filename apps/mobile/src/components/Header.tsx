import { StyleSheet, Text, View } from "react-native";
import { useColors } from "../theme";

export function Header({ title, subtitle }: { title: string; subtitle: string }) {
  const c = useColors();
  return (
    <View style={[styles.wrap, { borderBottomColor: c.border }]}>
      <Text style={[styles.eyebrow, { color: c.muted }]}>{subtitle}</Text>
      <Text style={[styles.title, { color: c.text }]}>{title}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: 20, paddingTop: 14, paddingBottom: 16, borderBottomWidth: StyleSheet.hairlineWidth, gap: 2 },
  eyebrow: { fontSize: 12, fontWeight: "700", letterSpacing: 0.3 },
  title: { fontSize: 27, fontWeight: "800" },
});
