import { Pressable, StyleSheet, Text } from "react-native";
import { radii, useColors } from "../theme";
export function Chip({
  active,
  label,
  onPress,
}: {
  active: boolean;
  label: string;
  onPress: () => void;
}) {
  const c = useColors();
  return (
    <Pressable
      style={[
        styles.chip,
        {
          backgroundColor: active ? c.selected : c.surface,
        },
      ]}
      onPress={onPress}
    >
      <Text style={{ color: active ? c.accent : c.muted }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: { borderRadius: radii.chip, paddingHorizontal: 10, paddingVertical: 7 },
});
