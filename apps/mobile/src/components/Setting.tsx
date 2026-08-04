import { Pressable, Switch, Text, View } from "react-native";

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
  return (
    <Pressable
      className="min-h-[66px] flex-row items-center justify-between gap-3 border-b border-[0.5px] border-border"
      onPress={onChange}
    >
      <View className="flex-1">
        <Text className="text-text text-base font-bold">{title}</Text>
        <Text className="text-muted text-sm">{description}</Text>
      </View>
      {icon || (
        <Switch
          value={value}
          onValueChange={onChange}
          trackColor={{ false: "#383151", true: "#5630dc" }}
        />
      )}
    </Pressable>
  );
}
