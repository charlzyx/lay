import { StyleSheet, Text, View } from "react-native";
import { useColors } from "../theme";

export function Header({ title, subtitle }: { title: string; subtitle: string }) {
  const c = useColors();
  return (
    <View style={[styles.wrap, { borderBottomColor: c.border }]}>
      <Text style={[styles.title, { color: c.text }]}>{title}</Text>
      <Text style={[styles.description, { color: c.muted }]}>{subtitle}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 3,
  },
  title: { fontSize: 27, fontWeight: "800" },
  description: { fontSize: 13, lineHeight: 19 },
});
