import { LinearGradient } from "expo-linear-gradient";
import { ArrowRight, ChevronDown, FolderOpen, Laptop, Plus } from "lucide-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { alpha, radii, useColors } from "../theme";
import type { Host, ModelOption, Project, ThinkingLevel } from "../domain/types";
import { BottomSheet } from "./BottomSheet";
import { Empty } from "./Empty";
import { ActionButtons } from "./ActionButtons";
import { PageHeader } from "./PageHeader";

type SelectOption = { label: string; value: string };

function Select({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  const selected = options.find((option) => option.value === value);

  return (
    <View>
      <Pressable
        style={[
          styles.selectTrigger,
          { borderColor: c.border, backgroundColor: c.surface },
          disabled && styles.disabled,
        ]}
        onPress={() => {
          if (!disabled) setOpen((v) => !v);
        }}
        accessibilityLabel={label}
        accessibilityState={{ disabled, expanded: open }}
      >
        <View style={styles.selectCopy}>
          <Text style={[styles.selectLabel, { color: c.muted }]}>{label}</Text>
          <Text
            style={[styles.selectText, { color: selected ? c.text : c.muted }]}
            numberOfLines={1}
          >
            {selected?.label || `选择${label}`}
          </Text>
        </View>
        <ChevronDown
          color={c.muted}
          size={18}
          style={{ transform: [{ rotate: open ? "180deg" : "0deg" }] }}
        />
      </Pressable>
      {open && (
        <View style={[styles.tagPanel, { borderColor: c.border, backgroundColor: c.surface }]}>
          <View style={styles.tagWrap}>
            {options.length === 0 ? (
              <Text style={[styles.emptyOption, { color: c.muted }]}>暂无可选项</Text>
            ) : (
              options.map((option) => (
                <Pressable
                  key={option.value}
                  style={[
                    styles.tag,
                    {
                      borderColor: option.value === value ? c.accent : c.border,
                      backgroundColor: option.value === value ? c.selected : c.surface,
                    },
                  ]}
                  onPress={() => {
                    onChange(option.value);
                    setOpen(false);
                  }}
                  accessibilityState={{ selected: option.value === value }}
                >
                  <Text
                    style={{
                      color: option.value === value ? c.accent : c.text,
                      fontSize: 13,
                      fontWeight: "600",
                    }}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              ))
            )}
          </View>
        </View>
      )}
    </View>
  );
}

export function Projects({
  hosts,
  connectedIds,
  projects,
  name,
  directory,
  onNameChange,
  onDirectoryChange,
  onAdd,
  onCreate,
  onOpenSessions,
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
  projects: (Project & { hostId: string })[];
  name: string;
  directory: string;
  onNameChange: (v: string) => void;
  onDirectoryChange: (v: string) => void;
  onAdd: (hostId: string) => void;
  onCreate: (projectId: string) => void;
  onOpenSessions: (project: Project & { hostId: string }) => void;
  creatingProjectId: string;
  models: ModelOption[];
  selectedModel: string;
  selectedThinkingLevel: ThinkingLevel;
  onSelectModel: (model: string) => void;
  onSelectThinkingLevel: (level: ThinkingLevel) => void;
  onCancelCreate: () => void;
}) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const [addingProject, setAddingProject] = useState(false);
  const [addHostId, setAddHostId] = useState(connectedIds[0] || "");
  const [sessionDrawerOpen, setSessionDrawerOpen] = useState(false);
  const connectedHosts = hosts.filter((host) => connectedIds.includes(host.id));
  return (
    <>
      <Animated.ScrollView contentContainerStyle={styles.scroll} stickyHeaderIndices={[0]}>
        <PageHeader
          title="你的工作区"
          subtitle="项目、会话和运行状态集中在这里。"
          value={projects.length}
          label="项目"
        />
        <View style={styles.page}>
          {projects.length === 0 ? (
            <Empty text="暂无项目，先添加一个 Host 项目。" />
          ) : (
            <View style={styles.cardList}>
              {projects.map((project) => {
                const host = hosts.find((item) => item.id === project.hostId);
                const connected = connectedIds.includes(project.hostId);
                return (
                  <View
                    key={`${project.hostId}-${project.id}`}
                    style={[styles.projectCard, { backgroundColor: c.surface }]}
                  >
                    <View style={styles.cardHeader}>
                      <FolderOpen color={c.accent} size={20} />
                      <View style={styles.cardTitleWrap}>
                        <Text style={[styles.projectName, { color: c.text }]} numberOfLines={1}>
                          {project.name}
                        </Text>
                        <Text
                          style={[styles.projectDirectory, { color: c.muted }]}
                          numberOfLines={1}
                        >
                          {project.directory}
                        </Text>
                      </View>
                      <View style={styles.hostStatus}>
                        <View
                          style={[
                            styles.statusDot,
                            { backgroundColor: connected ? c.success : c.muted },
                          ]}
                        />
                        <Text
                          style={[styles.statusText, { color: connected ? c.success : c.muted }]}
                        >
                          {connected ? "在线" : host?.online ? "连接中" : "离线"}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.metaRow}>
                      <View style={[styles.metaCard, { backgroundColor: c.background }]}>
                        <Text style={[styles.metaValue, { color: c.text }]}>
                          {project.sessionCount}
                        </Text>
                        <Text style={[styles.metaLabel, { color: c.muted }]}>全部会话</Text>
                      </View>
                      <View style={[styles.metaCard, { backgroundColor: c.background }]}>
                        <Text style={[styles.metaValue, { color: c.success }]}>
                          {project.runningCount}
                        </Text>
                        <Text style={[styles.metaLabel, { color: c.muted }]}>活跃中</Text>
                      </View>
                      <View style={[styles.machineCard, { backgroundColor: c.background }]}>
                        <Laptop color={c.muted} size={15} />
                        <Text style={[styles.machineName, { color: c.muted }]} numberOfLines={1}>
                          {host?.displayName || host?.hostname || "未知设备"}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.cardActions}>
                      <Pressable
                        style={styles.textAction}
                        onPress={() => onOpenSessions(project)}
                        accessibilityLabel={`查看${project.name}的会话`}
                      >
                        <Text style={[styles.actionText, { color: c.accent }]}>查看会话</Text>
                        <ArrowRight color={c.accent} size={16} />
                      </Pressable>
                      <Pressable
                        style={[
                          styles.createButton,
                          { backgroundColor: connected ? c.accent : c.selected },
                        ]}
                        onPress={() => {
                          if (creatingProjectId === project.id) {
                            setSessionDrawerOpen(true);
                            return;
                          }
                          onCreate(project.id);
                          setSessionDrawerOpen(true);
                        }}
                        disabled={!connected}
                        accessibilityLabel={`新建${project.name}会话`}
                      >
                        <Plus color={connected ? "#fff" : c.muted} size={16} />
                        <Text style={{ color: connected ? "#fff" : c.muted, fontWeight: "700" }}>
                          新建会话
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </View>
        <BottomSheet
          visible={addingProject}
          title="注册 Host 项目"
          onClose={() => setAddingProject(false)}
          footer={
            <ActionButtons
              confirmLabel="添加项目"
              confirmDisabled={!addHostId || !directory.trim()}
              onCancel={() => setAddingProject(false)}
              onConfirm={() => {
                if (!addHostId || !directory.trim()) return;
                onAdd(addHostId);
                setAddingProject(false);
              }}
            />
          }
        >
          <View style={styles.sheetContent}>
            <Select
              label="所属设备"
              value={addHostId}
              options={connectedHosts.map((host) => ({
                label: host.displayName || host.hostname,
                value: host.id,
              }))}
              onChange={setAddHostId}
              disabled={connectedHosts.length === 0}
            />
            <TextInput
              style={[
                styles.field,
                { color: c.text, borderColor: c.border, backgroundColor: c.surface },
              ]}
              value={directory}
              onChangeText={onDirectoryChange}
              placeholder="项目绝对路径"
              placeholderTextColor={c.muted}
              autoCapitalize="none"
            />
            <TextInput
              style={[
                styles.field,
                { color: c.text, borderColor: c.border, backgroundColor: c.surface },
              ]}
              value={name}
              onChangeText={onNameChange}
              placeholder="项目名称（可选）"
              placeholderTextColor={c.muted}
            />
            {connectedHosts.length === 0 && (
              <Text style={[styles.helper, { color: c.muted }]}>请先在“我的”页面连接设备。</Text>
            )}
          </View>
        </BottomSheet>

        <BottomSheet
          visible={sessionDrawerOpen && Boolean(creatingProjectId)}
          title="新建会话"
          onClose={() => setSessionDrawerOpen(false)}
          footer={
            <ActionButtons
              cancelLabel="取消"
              confirmLabel="确认创建"
              confirmDisabled={!selectedModel}
              onCancel={() => {
                setSessionDrawerOpen(false);
                onCancelCreate();
              }}
              onConfirm={() => onCreate(creatingProjectId)}
            />
          }
        >
          <View style={styles.sheetContent}>
            <Select
              label="模型"
              value={selectedModel || ""}
              options={models.map((model) => ({
                label: model.id,
                value: `${model.provider}/${model.id}`,
              }))}
              onChange={onSelectModel}
            />
            <Select
              label="思考强度"
              value={selectedThinkingLevel}
              options={(
                ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as ThinkingLevel[]
              ).map((level) => ({ label: level, value: level }))}
              onChange={(value) => onSelectThinkingLevel(value as ThinkingLevel)}
            />
          </View>
        </BottomSheet>
      </Animated.ScrollView>
      <Pressable
        style={[styles.fab, { bottom: 58 + insets.bottom + 16 }]}
        onPress={() => setAddingProject(true)}
        accessibilityLabel="添加项目"
      >
        <LinearGradient
          colors={[c.accent, alpha(c.accent, 0.75)]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
        <Plus color="#fff" size={24} />
      </Pressable>
    </>
  );
}
const styles = StyleSheet.create({
  scroll: { paddingBottom: 92 },
  page: { paddingHorizontal: 20, paddingTop: 14, gap: 14 },
  workspaceIntro: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: 16,
    paddingTop: 4,
  },
  introCopy: { flex: 1, gap: 4 },
  eyebrow: { fontSize: 11, fontWeight: "800", letterSpacing: 1.4 },
  workspaceTitle: { fontSize: 28, fontWeight: "800", letterSpacing: -0.5 },
  workspaceHint: { fontSize: 13, lineHeight: 19 },
  overviewStat: {
    width: 66,
    height: 66,
    borderRadius: radii.button,
    alignItems: "center",
    justifyContent: "center",
  },
  overviewValue: { fontSize: 24, fontWeight: "800" },
  overviewLabel: { fontSize: 11, fontWeight: "700" },
  fab: {
    position: "absolute",
    right: 20,
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    shadowColor: "#000",
    shadowOpacity: 0.35,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 5 },
    elevation: 10,
  },
  sheetContent: { paddingHorizontal: 20, paddingBottom: 8, gap: 10 },
  selectTrigger: {
    minHeight: 52,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.input,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  selectCopy: { flex: 1, gap: 2 },
  selectLabel: { fontSize: 11, fontWeight: "600" },
  selectText: { fontSize: 14, fontWeight: "600" },
  tagWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  tag: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.input,
    paddingHorizontal: 13,
    paddingVertical: 7,
  },
  tagPanel: {
    borderWidth: StyleSheet.hairlineWidth,
    borderTopWidth: 0,
    borderRadius: radii.input,
    borderTopLeftRadius: 0,
    borderTopRightRadius: 0,
    padding: 12,
  },
  emptyOption: { padding: 14 },
  disabled: { opacity: 0.55 },
  field: {
    minHeight: 46,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.input,
    paddingHorizontal: 14,
    fontSize: 14,
  },
  inline: { flexDirection: "row", alignItems: "center", gap: 8 },
  flex: { flex: 1 },
  smallButton: {
    minHeight: 44,
    minWidth: 44,
    borderRadius: radii.button,
    alignItems: "center",
    justifyContent: "center",
  },
  helper: { fontSize: 12 },
  cardList: { gap: 12 },
  projectCard: { borderRadius: 16, padding: 14, gap: 14 },
  cardHeader: { flexDirection: "row", alignItems: "center", gap: 10 },
  cardTitleWrap: { flex: 1, gap: 3 },
  projectName: { fontSize: 17, fontWeight: "800" },
  projectDirectory: { fontSize: 12 },
  hostStatus: { flexDirection: "row", alignItems: "center", gap: 5 },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  statusText: { fontSize: 11, fontWeight: "700" },
  metaRow: { flexDirection: "row", gap: 8 },
  metaCard: {
    minWidth: 72,
    borderRadius: radii.input,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 2,
  },
  metaValue: { fontSize: 19, fontWeight: "800" },
  metaLabel: { fontSize: 11 },
  machineCard: {
    flex: 1,
    minWidth: 0,
    borderRadius: radii.input,
    paddingHorizontal: 10,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  machineName: { flex: 1, fontSize: 11, fontWeight: "700" },
  cardActions: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  textAction: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 8 },
  actionText: { fontSize: 13, fontWeight: "700" },
  createButton: {
    minHeight: 38,
    borderRadius: radii.button,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  createActions: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 4,
    paddingTop: 4,
  },
});
