import { LinearGradient } from "expo-linear-gradient";
import { StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { alpha, useColors } from "../theme";

type PageHeaderProps = {
  title: string;
  subtitle: string;
  value: string | number;
  label: string;
};

export function PageHeader({ title, subtitle, value, label }: PageHeaderProps) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        styles.header,
        { backgroundColor: c.background, borderBottomColor: c.border, paddingTop: insets.top + 10 },
      ]}
    >
      <LinearGradient
        colors={[alpha(c.accent, 0.26), alpha(c.accent, 0.08), "transparent"]}
        start={{ x: 1, y: 0 }}
        end={{ x: 0, y: 1 }}
        style={styles.glow}
      />
      <View style={styles.row}>
        <View style={styles.copy}>
          <Text numberOfLines={1} style={[styles.title, { color: c.text }]}>
            {title}
          </Text>
          <Text numberOfLines={1} style={[styles.subtitle, { color: c.muted }]}>
            {subtitle}
          </Text>
        </View>
        <View style={styles.stat}>
          <Text style={[styles.value, { color: c.accent }]}>{value}</Text>
          <Text numberOfLines={1} style={[styles.label, { color: c.muted }]}>
            {label}
          </Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    overflow: "hidden",
    paddingHorizontal: 20,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  glow: {
    position: "absolute",
    top: -170,
    right: -110,
    width: 340,
    height: 340,
    borderRadius: 170,
  },
  row: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 16 },
  copy: { flex: 1, minWidth: 0, gap: 3 },
  title: { fontSize: 26, lineHeight: 33, fontWeight: "800", letterSpacing: -0.5 },
  subtitle: { flex: 1, fontSize: 13, lineHeight: 19 },
  stat: { alignItems: "center", justifyContent: "center", paddingTop: 4 },
  value: { fontSize: 22, lineHeight: 27, fontWeight: "800" },
  label: { fontSize: 11, lineHeight: 14, fontWeight: "700" },
});
