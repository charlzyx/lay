import { Pressable, StyleSheet, Text, View } from "react-native";
import type { Session } from "../domain/types";
import { useColors } from "../theme";

export function SessionRow({ session, projectName, onOpen }: {
  session: Session; projectName?: string; onOpen: (s: Session) => void;
}) {
  const c = useColors();
  return (
    <Pressable style={[styles.row, { borderBottomColor: c.border }]} onPress={() => onOpen(session)}>
      <View style={styles.between}>
        <Text style={[styles.title, { color: c.text }]}>{projectName || session.directory}</Text>
        <Text style={{ color: session.running ? c.success : c.muted }}>{session.running ? "运行中" : "已停止"}</Text>
      </View>
      <Text style={[styles.meta, { color: c.muted }]}>
        {session.running ? "轻触打开" : "轻触恢复"} · {session.id.slice(0, 8)}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { paddingVertical: 13, borderBottomWidth: StyleSheet.hairlineWidth, gap: 4 },
  between: { flexDirection: "row", justifyContent: "space-between", gap: 10 },
  title: { fontSize: 16, fontWeight: "700" },
  meta: { fontSize: 13, lineHeight: 19 },
});
