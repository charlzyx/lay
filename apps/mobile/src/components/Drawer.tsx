import { ChevronRight, FolderOpen, Laptop } from "lucide-react-native";
import { useEffect, useState, type ReactNode } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Host, Project } from "../domain/types";
import { useColors } from "../theme";

export type DrawerGroup = { host: Host; projects: Project[] };

export function Drawer({
  visible,
  onClose,
  groups,
  selectedHostId,
  selectedProjectId,
  onSelect,
  title = "设备与项目",
  children,
}: {
  visible: boolean;
  onClose: () => void;
  groups: DrawerGroup[];
  selectedHostId?: string;
  selectedProjectId?: string;
  onSelect: (hostId: string, projectId: string) => void;
  title?: string;
  children?: ReactNode;
}) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const [expandedHosts, setExpandedHosts] = useState<Record<string, boolean>>({});
  const slide = useSharedValue(-320);

  useEffect(() => {
    if (visible) {
      setExpandedHosts((prev) => {
        if (selectedHostId && prev[selectedHostId] !== false) return prev;
        return selectedHostId ? { ...prev, [selectedHostId]: true } : prev;
      });
      slide.value = -320;
      slide.value = withSpring(0, { damping: 24, stiffness: 260, mass: 0.8 });
    }
  }, [visible, selectedHostId, slide]);

  const drawerStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: slide.value }],
  }));

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="关闭抽屉" />
        <Animated.View
          style={[
            styles.drawer,
            {
              backgroundColor: c.surface,
              borderRightColor: c.border,
              paddingTop: insets.top + 12,
            },
            drawerStyle,
          ]}
        >
          <Text style={[styles.title, { color: c.text }]}>{title}</Text>
          {children ?? (
            <ScrollView showsVerticalScrollIndicator={false}>
            {groups.map(({ host, projects }) => {
              const expanded = expandedHosts[host.id] !== false;
              const hostSelected = host.id === selectedHostId;
              return (
                <View key={host.id} style={styles.hostGroup}>
                  <Pressable
                    style={styles.hostHeader}
                    onPress={() =>
                      setExpandedHosts((prev) => ({ ...prev, [host.id]: !expanded }))
                    }
                    accessibilityLabel={`展开或收起${host.displayName || host.hostname}`}
                  >
                    <View style={styles.hostIdentity}>
                      <View
                        style={[
                          styles.dot,
                          { backgroundColor: host.online ? c.success : c.muted },
                        ]}
                      />
                      <Laptop color={hostSelected ? c.accent : c.muted} size={14} />
                      <Text
                        style={[
                          styles.hostName,
                          { color: hostSelected ? c.accent : c.text },
                        ]}
                        numberOfLines={1}
                      >
                        {host.displayName || host.hostname}
                      </Text>
                    </View>
                    <ChevronRight
                      color={c.muted}
                      size={14}
                      style={expanded ? styles.chevronOpen : undefined}
                    />
                  </Pressable>
                  {expanded &&
                    projects.map((project) => {
                      const selected = project.id === selectedProjectId;
                      return (
                        <Pressable
                          key={project.id}
                          style={[
                            styles.projectRow,
                            selected && { backgroundColor: c.selected },
                          ]}
                          onPress={() => {
                            onSelect(host.id, project.id);
                            onClose();
                          }}
                          accessibilityLabel={`选择项目 ${project.name}`}
                        >
                          <FolderOpen color={selected ? c.accent : c.muted} size={13} />
                          <Text
                            style={[
                              styles.projectName,
                              { color: selected ? c.accent : c.text },
                            ]}
                            numberOfLines={1}
                          >
                            {project.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                </View>
              );
            })}
          </ScrollView>
          )}
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, flexDirection: "row" },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.4)" },
  drawer: {
    width: 280,
    height: "100%",
    paddingHorizontal: 14,
    borderRightWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },
  title: { fontSize: 16, fontWeight: "800", marginBottom: 4 },
  hostGroup: { gap: 2, marginBottom: 6 },
  hostHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  hostIdentity: { flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  hostName: { flex: 1, fontSize: 13, fontWeight: "700" },
  chevronOpen: { transform: [{ rotate: "90deg" }] },
  projectRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 8,
    paddingLeft: 20,
    paddingRight: 8,
    borderRadius: 8,
  },
  projectName: { flex: 1, fontSize: 13 },
});
