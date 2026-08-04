import { Pressable, Text } from "react-native";

export function Chip({
  active,
  label,
  onPress,
}: {
  active: boolean;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      className={`px-2.5 py-1.5 rounded border border-[0.5px] ${
        active ? "border-accent bg-selected" : "border-border bg-surface"
      }`}
      onPress={onPress}
    >
      <Text className={active ? "text-accent" : "text-muted"}>{label}</Text>
    </Pressable>
  );
}
