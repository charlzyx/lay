import { Plus } from "lucide-react-native";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { Project, Session } from "../domain/types";
import { Empty } from "./Empty";
import { SessionRow } from "./SessionRow";

export function Projects({
  connected,
  projects,
  sessions,
  name,
  directory,
  expanded,
  onNameChange,
  onDirectoryChange,
  onExpand,
  onAdd,
  onCreate,
  onOpen,
}: {
  connected: boolean;
  projects: Project[];
  sessions: Session[];
  name: string;
  directory: string;
  expanded: string;
  onNameChange: (v: string) => void;
  onDirectoryChange: (v: string) => void;
  onExpand: (id: string) => void;
  onAdd: () => void;
  onCreate: (projectId: string) => void;
  onOpen: (session: Session) => void;
}) {
  if (!connected) {
    return <Empty text="在“我的”中连接一台设备后管理项目。" />;
  }

  return (
    <ScrollView contentContainerStyle={{ padding: 20, gap: 12 }}>
      <TextInput
        className="min-h-[46px] border border-[0.5px] border-border rounded-lg px-3.5 text-sm text-text bg-white"
        value={directory}
        onChangeText={onDirectoryChange}
        placeholder="Host 项目目录"
        placeholderTextColor="#aaa4c1"
      />
      <View className="flex-row items-center gap-2">
        <TextInput
          className="flex-1 min-h-[46px] border border-[0.5px] border-border rounded-lg px-3.5 text-sm text-text bg-white"
          value={name}
          onChangeText={onNameChange}
          placeholder="项目名称（可选）"
          placeholderTextColor="#aaa4c1"
        />
        <Pressable className="min-h-[42px] px-3 bg-accent rounded items-center justify-center" onPress={onAdd}>
          <Plus color="#fff" size={18} />
        </Pressable>
      </View>

      {projects.map((project) => (
        <View key={project.id} className="py-3 border-b border-[0.5px] border-border gap-1">
          <Pressable onPress={() => onExpand(expanded === project.id ? "" : project.id)}>
            <Text className="text-text text-base font-bold">{project.name}</Text>
            <Text className="text-muted text-sm leading-5">
              {project.directory} · {project.sessionCount} 个会话
            </Text>
          </Pressable>
          {expanded === project.id && (
            <View className="gap-0.5 pt-2">
              <Pressable onPress={() => onCreate(project.id)}>
                <Text className="text-accent text-sm font-bold py-1.5 text-center">新建会话</Text>
              </Pressable>
              {sessions
                .filter((s) => s.projectId === project.id)
                .map((session) => (
                  <SessionRow key={session.id} session={session} onOpen={onOpen} />
                ))}
            </View>
          )}
        </View>
      ))}
    </ScrollView>
  );
}
