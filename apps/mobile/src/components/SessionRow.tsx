import type { Session } from "../domain/types";
import { Pressable, Text, View } from "react-native";

export function SessionRow({
  session,
  projectName,
  onOpen,
}: {
  session: Session;
  projectName?: string;
  onOpen: (session: Session) => void;
}) {
  return (
    <Pressable
      className="py-3 border-b border-[0.5px] border-border gap-1"
      onPress={() => onOpen(session)}
    >
      <View className="flex-row justify-between gap-2.5">
        <Text className="text-text text-base font-bold">
          {projectName || session.directory}
        </Text>
        <Text className={session.running ? "text-success" : "text-muted"}>
          {session.running ? "运行中" : "已停止"}
        </Text>
      </View>
      <Text className="text-muted text-sm">
        {session.running ? "轻触打开" : "轻触恢复"} · {session.id.slice(0, 8)}
      </Text>
    </Pressable>
  );
}
