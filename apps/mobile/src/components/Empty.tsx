import { Text, View } from "react-native";

export function Empty({ text }: { text: string }) {
  return (
    <View className="py-12 items-center">
      <Text className="text-muted text-sm text-center leading-relaxed">{text}</Text>
    </View>
  );
}
