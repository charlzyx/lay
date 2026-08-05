import { ChevronDown, ChevronRight, Laptop, Plus, X } from "lucide-react-native";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useState } from "react";
import type { Host, ModelOption, Project, Session, ThinkingLevel } from "../domain/types";
import { useColors } from "../theme";
import { Chip } from "./Chip";
import { Empty } from "./Empty";
import { SessionRow } from "./SessionRow";

export function Projects({
  hosts,
  connectedIds,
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
  onArchive,
  onStop,
  creatingProjectId,
  models,
  selectedModel,
  selectedThinkingLevel,
  onSelectModel,
  onSelectThinkingLevel,
  onCancelCreate,
}: {
  hosts: Host[];
  connectedIds: string[];
  projects: Project[];
  sessions: Session[];
  name: string;
  directory: string;
  expanded: string;
  onNameChange: (v: string) => void;
  onDirectoryChange: (v: string) => void;
  onExpand: (id: string) => void;
  onAdd: (hostId: string) => void;
  onCreate: (projectId: string) => void;
  onOpen: (s: Session) => void;
  onArchive: (s: Session) => void;
  onStop: (s: Session) => void;
  creatingProjectId: string;
  models: ModelOption[];
  selectedModel: string;
  selectedThinkingLevel: ThinkingLevel;
  onSelectModel: (model: string) => void;
  onSelectThinkingLevel: (level: ThinkingLevel) => void;
  onCancelCreate: () => void;
}) {
  const c = useColors();
  const [addingHostId, setAddingHostId] = useState("");

  return (
    <ScrollView contentContainerStyle={styles.page}>
      {hosts.length === 0 ? (
        <Empty text="请先在我的页面绑定设备。" />
      ) : (
        hosts.map((host) => {
          const hostProjects = projects.filter((project) => project.hostId === host.id);
          const connected = connectedIds.includes(host.id);
          return (
            <View key={host.id} style={styles.deviceCard}>
              <View style={styles.deviceHeading}>
                <View style={[styles.deviceIcon, { backgroundColor: c.selected }]}>
                  <Laptop color={c.accent} size={18} />
                </View>
                <View style={styles.flex}>
                  <View style={styles.deviceTitleRow}>
                    <Text style={[styles.deviceName, { color: c.text }]} numberOfLines={1}>
                      {host.displayName || host.hostname}
                    </Text>
                    <View style={styles.statusPill}>
                      <View
                        style={[
                          styles.statusDot,
                          { backgroundColor: connected ? c.success : c.muted },
                        ]}
                      />
                      <Text style={[styles.statusText, { color: connected ? c.success : c.muted }]}>
                        {connected ? "已连接" : host.online ? "连接中" : "离线"}
                      </Text>
                    </View>
                  </View>
                  <Text style={[styles.meta, { color: c.muted }]} numberOfLines={1}>
                    {host.os} · {host.arch} · {hostProjects.length} 个项目
                  </Text>
                </View>
              </View>

              {connected && addingHostId !== host.id && (
                <Pressable
                  style={[styles.addProjectButton, { borderColor: c.border }]}
                  onPress={() => setAddingHostId(host.id)}
                  accessibilityLabel="添加项目"
                >
                  <Plus color={c.accent} size={17} />
                  <Text style={[styles.addProjectText, { color: c.accent }]}>添加 Host 项目</Text>
                </Pressable>
              )}

              {connected && addingHostId === host.id && (
                <View style={[styles.projectForm, { backgroundColor: c.background }]}>
                  <View style={styles.formHeader}>
                    <Text style={[styles.formTitle, { color: c.text }]}>添加项目</Text>
                    <Pressable
                      onPress={() => setAddingHostId("")}
                      accessibilityLabel="取消添加项目"
                    >
                      <X color={c.muted} size={19} />
                    </Pressable>
                  </View>
                  <TextInput
                    style={[
                      styles.field,
                      { color: c.text, borderColor: c.border, backgroundColor: c.surface },
                    ]}
                    value={directory}
                    onChangeText={onDirectoryChange}
                    placeholder="项目绝对路径"
                    placeholderTextColor={c.muted}
                  />
                  <View style={styles.inline}>
                    <TextInput
                      style={[
                        styles.field,
                        styles.flex,
                        { color: c.text, borderColor: c.border, backgroundColor: c.surface },
                      ]}
                      value={name}
                      onChangeText={onNameChange}
                      placeholder="项目名称（可选）"
                      placeholderTextColor={c.muted}
                    />
                    <Pressable
                      style={[styles.smallBtn, { backgroundColor: c.accent }]}
                      onPress={() => {
                        onAdd(host.id);
                        setAddingHostId("");
                      }}
                      accessibilityLabel="确认添加项目"
                    >
                      <Plus color="#fff" size={18} />
                    </Pressable>
                  </View>
                </View>
              )}

              <View style={styles.projectList}>
                {hostProjects.length === 0 ? (
                  <Empty text={connected ? "暂无项目。" : "设备离线，暂不能读取项目。"} />
                ) : (
                  hostProjects.map((project) => {
                    const open = expanded === project.id;
                    const projectSessions = sessions.filter(
                      (item) =>
                        item.projectId === project.id &&
                        item.hostId === host.id &&
                        !item.archivedAt,
                    );
                    return (
                      <View
                        key={project.id}
                        style={[styles.projectCard, { borderBottomColor: c.border }]}
                      >
                        <Pressable
                          style={styles.projectHeading}
                          onPress={() => onExpand(open ? "" : project.id)}
                        >
                          {open ? (
                            <ChevronDown color={c.muted} size={18} />
                          ) : (
                            <ChevronRight color={c.muted} size={18} />
                          )}
                          <View style={styles.flex}>
                            <Text style={[styles.rowTitle, { color: c.text }]}>{project.name}</Text>
                            <Text style={[styles.meta, { color: c.muted }]} numberOfLines={1}>
                              {project.directory} · {project.sessionCount} 个会话
                            </Text>
                          </View>
                        </Pressable>
                        {open && (
                          <View style={styles.children}>
                            {creatingProjectId === project.id ? (
                              <View style={styles.createPanel}>
                                <Text style={[styles.configLabel, { color: c.muted }]}>模型</Text>
                                <ScrollView
                                  horizontal
                                  showsHorizontalScrollIndicator={false}
                                  contentContainerStyle={styles.chips}
                                >
                                  {models.map((model) => {
                                    const value = `${model.provider}/${model.id}`;
                                    return (
                                      <Chip
                                        key={value}
                                        active={selectedModel === value}
                                        label={model.id}
                                        onPress={() => onSelectModel(value)}
                                      />
                                    );
                                  })}
                                </ScrollView>
                                <Text style={[styles.configLabel, { color: c.muted }]}>
                                  思考强度
                                </Text>
                                <ScrollView
                                  horizontal
                                  showsHorizontalScrollIndicator={false}
                                  contentContainerStyle={styles.chips}
                                >
                                  {(
                                    [
                                      "off",
                                      "minimal",
                                      "low",
                                      "medium",
                                      "high",
                                      "xhigh",
                                      "max",
                                    ] as ThinkingLevel[]
                                  ).map((level) => (
                                    <Chip
                                      key={level}
                                      active={selectedThinkingLevel === level}
                                      label={level}
                                      onPress={() => onSelectThinkingLevel(level)}
                                    />
                                  ))}
                                </ScrollView>
                                <View style={styles.createActions}>
                                  <Pressable
                                    onPress={onCancelCreate}
                                    accessibilityLabel="取消新建会话"
                                  >
                                    <Text style={[styles.link, { color: c.muted }]}>取消</Text>
                                  </Pressable>
                                  <Pressable
                                    onPress={() => onCreate(project.id)}
                                    disabled={!selectedModel}
                                    accessibilityLabel="确认新建会话"
                                  >
                                    <Text
                                      style={[
                                        styles.link,
                                        { color: selectedModel ? c.accent : c.muted },
                                      ]}
                                    >
                                      确认创建
                                    </Text>
                                  </Pressable>
                                </View>
                              </View>
                            ) : (
                              <Pressable
                                style={[styles.newSession, { borderColor: c.border }]}
                                onPress={() => onCreate(project.id)}
                                disabled={!connected}
                              >
                                <Text
                                  style={[styles.link, { color: connected ? c.accent : c.muted }]}
                                >
                                  {connected ? "新建会话" : "设备离线"}
                                </Text>
                              </Pressable>
                            )}
                            {projectSessions.length === 0 ? (
                              <Empty text="暂无会话。" />
                            ) : (
                              projectSessions.map((item) => (
                                <SessionRow
                                  key={item.id}
                                  session={item}
                                  onOpen={onOpen}
                                  onArchive={onArchive}
                                  onStop={onStop}
                                />
                              ))
                            )}
                          </View>
                        )}
                      </View>
                    );
                  })
                )}
              </View>
            </View>
          );
        })
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 16 },
  deviceCard: { gap: 10 },
  deviceHeading: { flexDirection: "row", alignItems: "center", gap: 10 },
  deviceIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  deviceTitleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  deviceName: { fontSize: 17, fontWeight: "800", flex: 1 },
  statusPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  statusText: { fontSize: 11, fontWeight: "700" },
  addProjectButton: {
    minHeight: 40,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-start",
    gap: 6,
  },
  addProjectText: { fontSize: 14, fontWeight: "700" },
  projectForm: { gap: 8, padding: 10, borderRadius: 10 },
  formHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  formTitle: { fontSize: 14, fontWeight: "700" },
  field: {
    minHeight: 46,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 14,
    fontSize: 14,
  },
  flex: { flex: 1 },
  inline: { flexDirection: "row", alignItems: "center", gap: 8 },
  smallBtn: {
    minHeight: 44,
    minWidth: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  projectList: {},
  projectCard: { borderBottomWidth: StyleSheet.hairlineWidth },
  projectHeading: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  rowTitle: { fontSize: 15, fontWeight: "700" },
  meta: { fontSize: 12, lineHeight: 18 },
  children: { gap: 2, paddingHorizontal: 12, paddingBottom: 10 },
  createPanel: { borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: 10, gap: 7 },
  configLabel: { fontSize: 12, fontWeight: "700" },
  chips: { gap: 7, paddingBottom: 2 },
  createActions: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 4,
    paddingTop: 3,
  },
  newSession: { borderTopWidth: StyleSheet.hairlineWidth, minHeight: 44, justifyContent: "center" },
  link: { fontSize: 14, fontWeight: "700", textAlign: "center" },
});
