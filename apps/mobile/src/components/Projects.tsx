import { Plus } from "lucide-react-native";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { Project, Session } from "../domain/types";
import { useColors } from "../theme";
import { Empty } from "./Empty";
import { SessionRow } from "./SessionRow";

export function Projects({
  connected, projects, sessions, name, directory, expanded,
  onNameChange, onDirectoryChange, onExpand, onAdd, onCreate, onOpen,
}: {
  connected: boolean; projects: Project[]; sessions: Session[];
  name: string; directory: string; expanded: string;
  onNameChange: (v: string) => void; onDirectoryChange: (v: string) => void;
  onExpand: (id: string) => void; onAdd: () => void;
  onCreate: (projectId: string) => void; onOpen: (s: Session) => void;
}) {
  const c = useColors();
  if (!connected) return <Empty text="在“我的”中连接一台设备后管理项目。" />;

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <TextInput
        style={[styles.field, { color: c.text, borderColor: c.border }]}
        value={directory} onChangeText={onDirectoryChange}
        placeholder="Host 项目目录" placeholderTextColor={c.muted}
      />
      <View style={styles.inline}>
        <TextInput
          style={[styles.field, styles.flex, { color: c.text, borderColor: c.border }]}
          value={name} onChangeText={onNameChange}
          placeholder="项目名称（可选）" placeholderTextColor={c.muted}
        />
        <Pressable style={[styles.smallBtn, { backgroundColor: c.accent }]} onPress={onAdd}>
          <Plus color="#fff" size={18} />
        </Pressable>
      </View>

      {projects.map((project) => (
        <View key={project.id} style={[styles.row, { borderColor: c.border }]}>
          <Pressable onPress={() => onExpand(expanded === project.id ? "" : project.id)}>
            <Text style={[styles.rowTitle, { color: c.text }]}>{project.name}</Text>
            <Text style={[styles.meta, { color: c.muted }]}>
              {project.directory} · {project.sessionCount} 个会话
            </Text>
          </Pressable>
          {expanded === project.id && (
            <View style={styles.children}>
              <Pressable onPress={() => onCreate(project.id)}>
                <Text style={[styles.link, { color: c.accent }]}>新建会话</Text>
              </Pressable>
              {sessions.filter((s) => s.projectId === project.id).map((session) => (
                <SessionRow key={session.id} session={session} onOpen={onOpen} />
              ))}
            </View>
          )}
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 20, gap: 12 },
  field: { minHeight: 46, borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, paddingHorizontal: 14, fontSize: 14 },
  flex: { flex: 1 },
  inline: { flexDirection: "row", alignItems: "center", gap: 8 },
  smallBtn: { minHeight: 42, borderRadius: 4, alignItems: "center", justifyContent: "center", paddingHorizontal: 12 },
  row: { paddingVertical: 13, borderBottomWidth: StyleSheet.hairlineWidth, gap: 4 },
  rowTitle: { fontSize: 16, fontWeight: "700" },
  meta: { fontSize: 13, lineHeight: 19 },
  children: { gap: 2, paddingTop: 8 },
  link: { fontSize: 14, fontWeight: "700", paddingVertical: 6, textAlign: "center" },
});
