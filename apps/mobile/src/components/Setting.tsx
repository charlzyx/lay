import { Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { useColors } from "../theme";

export function Setting({
  title,
  description,
  value,
  onChange,
  icon,
  last,
}: {
  title: string;
  description: string;
  value: boolean;
  onChange: () => void;
  icon?: React.ReactNode;
  last?: boolean;
}) {
  const c = useColors();
  return (
    <Pressable style={[styles.row, last && styles.lastRow]} onPress={onChange}>
      <View style={styles.flex}>
        <Text style={[styles.title, { color: c.text }]}>{title}</Text>
        <Text style={[styles.desc, { color: c.muted }]}>{description}</Text>
      </View>
      {icon || (
        <Switch
          value={value}
          onValueChange={onChange}
          trackColor={{ false: c.border, true: c.accent }}
          thumbColor={c.surface}
          ios_backgroundColor={c.border}
        />
      )}
      {!last && <View style={[styles.divider, { backgroundColor: c.border }]} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 66,
    paddingHorizontal: 15,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  lastRow: { paddingBottom: 0 },
  divider: {
    position: "absolute",
    left: 15,
    right: 0,
    bottom: 0,
    height: StyleSheet.hairlineWidth,
  },
  flex: { flex: 1 },
  title: { fontSize: 16, fontWeight: "700" },
  desc: { fontSize: 13, lineHeight: 19 },
});
