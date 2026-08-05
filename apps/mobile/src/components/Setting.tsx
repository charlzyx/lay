import { Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { useColors } from "../theme";

export function Setting({
  title,
  description,
  value,
  onChange,
  icon,
}: {
  title: string;
  description: string;
  value: boolean;
  onChange: () => void;
  icon?: React.ReactNode;
}) {
  const c = useColors();
  return (
    <Pressable style={[styles.row, { borderBottomColor: c.border }]} onPress={onChange}>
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
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 66,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  flex: { flex: 1 },
  title: { fontSize: 16, fontWeight: "700" },
  desc: { fontSize: 13, lineHeight: 19 },
});
