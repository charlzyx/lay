import { Archive, RotateCcw, Square, Trash2 } from "lucide-react-native";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import type { Session } from "../domain/types";
import { useColors } from "../theme";

export function SessionRow({
  session,
  projectName,
  onOpen,
  onArchive,
  onUnarchive,
  onStop,
  onDelete,
  last = false,
}: {
  session: Session;
  projectName?: string;
  onOpen?: (s: Session) => void;
  onArchive?: (s: Session) => void;
  onUnarchive?: (s: Session) => void;
  onStop?: (s: Session) => void;
  onDelete?: (s: Session) => void;
  last?: boolean;
}) {
  const c = useColors();
  const archived = Boolean(session.archivedAt);
  const shortId = session.id.slice(0, 7);
  const title = projectName ? `${projectName} · #${shortId}` : `会话 #${shortId}`;
  const status = archived
    ? { text: "已归档", color: c.muted }
    : session.running
      ? session.attached
        ? { text: "使用中", color: c.success }
        : { text: "运行中", color: c.success }
      : { text: "已停止", color: c.muted };
  return (
    <View style={[styles.row, { borderBottomColor: c.border }, last && styles.lastRow]}>
      <View
        style={[styles.statusDot, { backgroundColor: status.color }]}
        accessibilityLabel={status.text}
      />
      <Pressable
        style={styles.main}
        onPress={onOpen ? () => onOpen(session) : undefined}
        disabled={!onOpen}
        accessibilityLabel={`${title}，${status.text}`}
      >
        <Text style={[styles.title, { color: c.text }]} numberOfLines={1}>
          {title}
        </Text>
        <Text style={[styles.subtitle, { color: status.color }]} numberOfLines={1}>
          {status.text}
          {session.model ? ` · ${session.model}` : ""}
        </Text>
      </Pressable>
      {archived ? (
        <View style={styles.actions}>
          <Pressable
            style={styles.action}
            onPress={() => onUnarchive?.(session)}
            accessibilityLabel="取消归档会话"
          >
            <RotateCcw color={c.accent} size={16} />
          </Pressable>
          <Pressable
            style={styles.action}
            onPress={() => {
              Alert.alert(
                "删除会话",
                `确定删除 ${title}？删除后无法恢复。`,
                [
                  { text: "取消", style: "cancel" },
                  {
                    text: "删除",
                    style: "destructive",
                    onPress: () => onDelete?.(session),
                  },
                ],
              );
            }}
            accessibilityLabel="删除会话"
          >
            <Trash2 color={c.error} size={15} />
          </Pressable>
        </View>
      ) : (
        <View style={styles.actions}>
          {session.running && (
            <Pressable
              style={styles.action}
              onPress={() => onStop?.(session)}
              accessibilityLabel="停止会话"
            >
              <Square color={c.error} size={15} strokeWidth={2} />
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
  lastRow: { borderBottomWidth: 0 },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
  main: { flex: 1, justifyContent: "center" },
  actions: { flexDirection: "row", alignItems: "center" },
  action: { width: 34, height: 40, alignItems: "center", justifyContent: "center" },
  title: { fontSize: 14, lineHeight: 20, fontWeight: "700", flex: 1, textAlignVertical: "center" },
  subtitle: { fontSize: 12, marginTop: 1, flex: 1 },
});
