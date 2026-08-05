import { Archive, RotateCcw, Square } from "lucide-react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { Session } from "../domain/types";
import { useColors } from "../theme";

export function SessionRow({
  session,
  projectName,
  onOpen,
  onArchive,
  onUnarchive,
  onStop,
}: {
  session: Session;
  projectName?: string;
  onOpen?: (s: Session) => void;
  onArchive?: (s: Session) => void;
  onUnarchive?: (s: Session) => void;
  onStop?: (s: Session) => void;
}) {
  const c = useColors();
  const archived = Boolean(session.archivedAt);
  const shortId = session.id.slice(0, 7);
  const title = projectName ? `${projectName} · #${shortId}` : `会话 #${shortId}`;
  return (
    <View style={[styles.row, { borderBottomColor: c.border }]}>
      <View
        style={[
          styles.statusDot,
          { backgroundColor: archived ? c.muted : session.running ? c.success : c.muted },
        ]}
        accessibilityLabel={archived ? "已归档" : session.running ? "运行中" : "已停止"}
      />
      <Pressable
        style={styles.main}
        onPress={onOpen ? () => onOpen(session) : undefined}
        disabled={!onOpen}
        accessibilityLabel={`${title}，${archived ? "已归档" : session.running ? "运行中" : "已停止"}`}
      >
        <Text style={[styles.title, { color: c.text }]} numberOfLines={1}>
          {title}
        </Text>
      </Pressable>
      {archived ? (
        <Pressable
          style={styles.action}
          onPress={() => onUnarchive?.(session)}
          accessibilityLabel="取消归档会话"
        >
          <RotateCcw color={c.accent} size={16} />
        </Pressable>
      ) : (
        <View style={styles.actions}>
          {session.running && (
            <Pressable
              style={styles.action}
              onPress={() => onStop?.(session)}
              accessibilityLabel="停止会话"
            >
              <Square color={c.error} size={14} fill={c.error} />
            </Pressable>
          )}
          <Pressable
            style={styles.action}
            onPress={() => onArchive?.(session)}
            accessibilityLabel="归档会话"
          >
            <Archive color={c.muted} size={16} />
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 48,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
  main: { flex: 1, justifyContent: "center" },
  actions: { flexDirection: "row", alignItems: "center" },
  action: { width: 34, height: 40, alignItems: "center", justifyContent: "center" },
  title: { fontSize: 14, lineHeight: 20, fontWeight: "700", flex: 1, textAlignVertical: "center" },
});
