import { LinearGradient } from "expo-linear-gradient";
import { ArrowRight, ChevronDown, ChevronRight, FolderOpen, Laptop, Plus } from "lucide-react-native";
import { useMemo, useState } from "react";
import { Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { alpha, radii, useColors } from "../theme";
import type { AgentOption, Host, Project } from "../domain/types";
import { BottomSheet } from "./BottomSheet";
import { Empty } from "./Empty";
import { LoadingDots } from "./LoadingDots";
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
  sessionCountByHost,
  name,
  directory,
  onNameChange,
  onDirectoryChange,
  onAdd,
  onCreate,
  onOpenSessions,
  creatingProjectId,
  availableAgents,
  selectedAgentId,
  onSelectAgent,
  onCancelCreate,
  refreshing,
  onRefresh,
  syncing,
}: {
  hosts: Host[];
  connectedIds: string[];
  projects: (Project & { hostId: string })[];
  sessionCountByHost: Record<string, number>;
  name: string;
  directory: string;
  onNameChange: (v: string) => void;
  onDirectoryChange: (v: string) => void;
  onAdd: (hostId: string) => void;
  onCreate: (projectId: string) => void;
  onOpenSessions: (project: Project & { hostId: string }) => void;
  creatingProjectId: string;
  availableAgents: AgentOption[];
  selectedAgentId: string;
  onSelectAgent: (agentId: string) => void;
  onCancelCreate: () => void;
  refreshing?: boolean;
  onRefresh?: () => void;
  syncing?: boolean;
}) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const [addingProject, setAddingProject] = useState(false);
  const [addHostId, setAddHostId] = useState(connectedIds[0] || "");
  const [sessionDrawerOpen, setSessionDrawerOpen] = useState(false);
  const [collapsedHosts, setCollapsedHosts] = useState<Record<string, boolean>>({});
  const connectedHosts = hosts.filter((host) => connectedIds.includes(host.id));
  const groups = useMemo(() => {
    const byHost = new Map<string, (Project & { hostId: string })[]>();
    for (const project of projects) {
      const list = byHost.get(project.hostId) || [];
      list.push(project);
      byHost.set(project.hostId, list);
    }
    return hosts
      .map((host) => ({ host, items: byHost.get(host.id) || [] }))
      .filter((group) => group.items.length > 0);
  }, [projects, hosts]);
  return (
    <>
      <Animated.ScrollView
        contentContainerStyle={styles.scroll}
        stickyHeaderIndices={[0]}
        refreshControl={
          onRefresh ? (
            <RefreshControl
              refreshing={Boolean(refreshing)}
              onRefresh={onRefresh}
              tintColor={c.accent}
              colors={[c.accent]}
            />
          ) : undefined
        }
      >
        <PageHeader
          title="你的工作区"
          subtitle="项目、会话和运行状态集中在这里。"
          value={projects.length}
          label="项目"
        />
        <View style={styles.page}>
          {projects.length === 0 ? (
            syncing ? (
              <LoadingDots label="正在同步工作区…" />
            ) : (
              <Empty text="暂无项目，先添加一个 Host 项目。" />
            )
          ) : (
            <View style={styles.groupList}>
              {groups.map(({ host, items }) => {
                const connected = connectedIds.includes(host.id);
                const collapsed = Boolean(collapsedHosts[host.id]);
                return (
                  <View key={host.id} style={styles.hostGroup}>
                    <Pressable
                      style={styles.hostHeader}
                      onPress={() =>
                        setCollapsedHosts((prev) => ({ ...prev, [host.id]: !collapsed }))
                      }
                      accessibilityLabel={`展开或收起${host.displayName || host.hostname}的项目`}
                    >
                      <View style={styles.hostIdentity}>
                        <View
                          style={[
                            styles.statusDot,
                            { backgroundColor: connected ? c.success : host.online ? c.warning : c.muted },
                          ]}
                        />
                        <Text style={[styles.hostName, { color: c.text }]} numberOfLines={1}>
                          {host.displayName || host.hostname}
                        </Text>
                      </View>
                      <View style={styles.hostMeta}>
                        <Text style={[styles.hostCount, { color: c.muted }]}>{items.length} 个项目 · {sessionCountByHost[host.id] ?? 0} 会话</Text>
                        <ChevronRight
                          color={c.muted}
                          size={15}
                          style={collapsed ? undefined : styles.chevronOpen}
                        />
                      </View>
                    </Pressable>
                    {!collapsed && (
                      <View style={styles.projectGrid}>
                        {items.map((project) => (
                          <View
                            key={`${project.hostId}-${project.id}`}
                            style={[styles.gridCard, { backgroundColor: c.surface }]}
                          >
                            <View style={styles.gridCardHeader}>
                              <FolderOpen color={c.accent} size={15} />
                              <Text style={[styles.gridCardName, { color: c.text }]} numberOfLines={1}>
                                {project.name}
                              </Text>
                            </View>
                            <Text style={[styles.gridCardMeta, { color: c.muted }]} numberOfLines={1}>
                              {project.sessionCount} 会话 · {project.runningCount} 活跃
                            </Text>
                            <View style={styles.gridCardActions}>
                              <Pressable
                                style={styles.gridAction}
                                onPress={() => onOpenSessions(project)}
                                hitSlop={6}
                                accessibilityLabel={`查看${project.name}的会话`}
                              >
                                <ArrowRight color={c.accent} size={16} />
                              </Pressable>
                              <Pressable
                                style={[
                                  styles.gridAction,
                                  { backgroundColor: connected ? alpha(c.accent, 0.14) : c.selected },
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
                                hitSlop={6}
                                accessibilityLabel={`新建${project.name}会话`}
                              >
                                <Plus color={connected ? c.accent : c.muted} size={15} />
                              </Pressable>
                            </View>
                          </View>
                        ))}
                      </View>
                    )}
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
              confirmDisabled={false}
              onCancel={() => {
                setSessionDrawerOpen(false);
                onCancelCreate();
              }}
              onConfirm={() => onCreate(creatingProjectId)}
            />
          }
        >
          <View style={styles.sheetContent}>
            <Text style={[styles.sheetLabel, { color: c.muted }]}>智能体</Text>
            <View style={styles.agentGrid}>
              {availableAgents.map((agent) => {
                const selected = agent.id === selectedAgentId;
                return (
                  <Pressable
                    key={agent.id}
                    style={[
                      styles.agentCard,
                      { borderColor: selected ? c.accent : c.border, backgroundColor: selected ? c.selected : c.surface },
                    ]}
                    onPress={() => onSelectAgent(agent.id)}
                    accessibilityState={{ selected }}
                  >
                    <Text style={[styles.agentCardName, { color: selected ? c.accent : c.text }]}>
                      {agent.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={[styles.modelHint, { color: c.muted }]}>
              创建后会自动打开设置，可选择该智能体的模型与配置
            </Text>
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
  sheetLabel: { fontSize: 12, fontWeight: "600", marginTop: 2 },
  agentGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  agentCard: {
    flex: 1,
    minWidth: 90,
    minHeight: 56,
    borderRadius: radii.input,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 10,
  },
  agentCardName: { fontSize: 15, fontWeight: "700" },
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
  modelHint: { fontSize: 12, marginTop: -6, marginBottom: 4 },
  groupList: { gap: 16 },
  hostGroup: { gap: 10 },
  hostHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 2,
  },
  hostIdentity: { flexDirection: "row", alignItems: "center", gap: 7, flex: 1, minWidth: 0 },
  hostName: { fontSize: 14, fontWeight: "800", flex: 1 },
  hostMeta: { flexDirection: "row", alignItems: "center", gap: 6 },
  hostCount: { fontSize: 12, fontWeight: "600" },
  chevronOpen: { transform: [{ rotate: "90deg" }] },
  projectGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  gridCard: {
    width: "48.2%",
    flexGrow: 1,
    borderRadius: 14,
    padding: 12,
    gap: 8,
  },
  gridCardHeader: { flexDirection: "row", alignItems: "center", gap: 6 },
  gridCardName: { fontSize: 14, fontWeight: "700", flex: 1 },
  gridCardMeta: { fontSize: 11 },
  gridCardActions: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 2 },
  gridAction: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  createActions: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 4,
    paddingTop: 4,
  },
});
