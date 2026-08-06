import { Archive, RotateCcw, Square, Trash2 } from "lucide-react-native";
import { useEffect, useRef } from "react";
import { Alert, Animated, Pressable, StyleSheet, Text, View } from "react-native";
import type { Session } from "../domain/types";
import { alpha, useColors } from "../theme";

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
  const count = session.messageCount != null ? `${session.messageCount} 条` : "";
  const title =
    [projectName, count, session.title].filter(Boolean).join(" · ") || `会话 #${shortId}`;
  const status = archived
    ? { text: "已归档", color: c.muted }
    : session.running
      ? { text: "", color: c.success }
      : { text: "已停止", color: c.muted };

  const pulse = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (archived || !session.running) {
      pulse.setValue(1);
      return;
    }
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.3, duration: 800, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: 800, useNativeDriver: true }),
      ]),
    );
    animation.start();
    return () => animation.stop();
  }, [archived, pulse, session.running]);

  return (
    <View style={[styles.row, { borderBottomColor: c.border }, last && styles.lastRow]}>
      {session.running && !archived ? (
        <Animated.View style={[styles.statusDot, { backgroundColor: c.success, opacity: pulse }]} />
      ) : (
        <View style={[styles.statusDot, { backgroundColor: c.muted }]} />
      )}
      <Pressable
        style={styles.main}
        onPress={onOpen ? () => onOpen(session) : undefined}
        disabled={!onOpen}
        accessibilityLabel={`${title}，${status.text}`}
      >
        <Text style={[styles.title, { color: c.text }]} numberOfLines={1}>
          {title}
        </Text>
        {status.text ? (
          <Text style={[styles.subtitle, { color: status.color }]} numberOfLines={1}>
            {status.text}
          </Text>
        ) : null}
      </Pressable>
      {archived ? (
        <View style={styles.actions}>
          <Pressable
            style={styles.action}
            onPress={() => onUnarchive?.(session)}
            accessibilityLabel="取消归档会话"
          >
            <RotateCcw color={c.accent} size={13} />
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
            <Trash2 color={c.error} size={12} />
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
              <Square color={alpha(c.error, 0.75)} size={12} strokeWidth={2.4} />
            </Pressable>
          )}
          <Pressable
            style={styles.action}
            onPress={() => onArchive?.(session)}
            accessibilityLabel="归档会话"
          >
            <Archive color={c.muted} size={13} />
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 42,
    paddingVertical: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  lastRow: { borderBottomWidth: 0 },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  main: { flex: 1, justifyContent: "center" },
  actions: { flexDirection: "row", alignItems: "center" },
  action: { width: 28, height: 38, alignItems: "center", justifyContent: "center" },
  title: { fontSize: 14, lineHeight: 20, fontWeight: "700", flex: 1, textAlignVertical: "center" },
  subtitle: { fontSize: 12, marginTop: 1, flex: 1 },
});
