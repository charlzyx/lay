import { Text, View } from "react-native";

export function Header({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <View className="px-5 pt-3.5 pb-4 border-b border-[0.5px] border-border gap-0.5">
      <Text className="text-muted text-xs font-bold tracking-wider">{subtitle}</Text>
      <Text className="text-text text-3xl font-extrabold">{title}</Text>
    </View>
  );
}
