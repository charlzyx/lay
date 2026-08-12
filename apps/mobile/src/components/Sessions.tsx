import { Check, ChevronRight, SlidersHorizontal } from "lucide-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import Animated from "react-native-reanimated";
import type { Host, Project, Session } from "../domain/types";
import { useColors } from "../theme";
import { BottomSheet } from "./BottomSheet";
import { Empty } from "./Empty";
import { LoadingDots } from "./LoadingDots";
import { PageHeader } from "./PageHeader";
import { SessionRow } from "./SessionRow";

function Section({
  title,
  expanded,
  onToggle,
  children,
}: {
  title: string;
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const c = useColors();
  return (
    <View style={styles.section}>
      <Pressable
        style={styles.sectionHeading}
        onPress={onToggle}
        accessibilityLabel={`展开或收起${title}`}
      >
        <Text style={[styles.sectionTitle, { color: c.text }]}>{title}</Text>
        <ChevronRight
          color={c.muted}
          size={16}
          style={expanded ? styles.chevronOpen : undefined}
        />
      </Pressable>
      {expanded ? children : null}
    </View>
  );
}

export function Sessions({
  hosts,
  projects,
  sessions,
  deviceFilter,
  projectFilter,
  onDeviceFilter,
  onProjectFilter,
  onOpen,
  onArchive,
  onUnarchive,
  onStop,
  onDelete,
  refreshing,
  onRefresh,
  syncing,
}: {
  hosts: Host[];
  projects: Project[];
  sessions: Session[];
  deviceFilter: string;
  projectFilter: string;
  onDeviceFilter: (v: string) => void;
  onProjectFilter: (v: string) => void;
  onOpen: (s: Session) => void;
  onArchive: (s: Session) => void;
  onUnarchive: (s: Session) => void;
  onStop?: (s: Session) => void;
  onDelete?: (s: Session) => void;
  refreshing?: boolean;
  onRefresh?: () => void;
  syncing?: boolean;
}) {
  const c = useColors();
  const [filterOpen, setFilterOpen] = useState(false);
  const [runningExpanded, setRunningExpanded] = useState(true);
  const [stoppedExpanded, setStoppedExpanded] = useState(false);
  const [archivedExpanded, setArchivedExpanded] = useState(false);

  const deviceProjects = projects.filter(
    (project) => !deviceFilter || project.hostId === deviceFilter,
  );
  const filtered = sessions.filter(
    (session) =>
      (!deviceFilter || session.hostId === deviceFilter) &&
      (!projectFilter || session.projectId === projectFilter),
  );
  const shown = filtered.filter((session) => !session.archivedAt);
  const archived = filtered.filter((session) => session.archivedAt);
  const running = shown.filter((session) => session.running);
  const stopped = shown.filter((session) => !session.running);

  const projectName = (session: Session) =>
    projects.find(
      (project) => project.id === session.projectId && project.hostId === session.hostId,
    )?.name || session.directory;

  const deviceOptions = [
    { label: "全部设备", value: "" },
    ...hosts.map((host) => ({ label: host.displayName || host.hostname, value: host.id })),
  ];
  const projectOptions = [
    { label: "全部项目", value: "" },
    ...deviceProjects.map((project) => ({ label: project.name, value: project.id })),
  ];
  const selectedDevice =
    deviceOptions.find((option) => option.value === deviceFilter)?.label || "全部设备";
  const selectedProject =
    projectOptions.find((option) => option.value === projectFilter)?.label || "全部项目";

  return (
    <View style={styles.root}>
      <Animated.ScrollView
        contentContainerStyle={styles.scroll}
        scrollEventThrottle={16}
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
          title="会话"
          subtitle="查看运行中的工作和历史记录。"
          value={shown.length}
          label="当前结果"
        />
        <View style={styles.page}>
          <Pressable
            style={styles.filterSummary}
            onPress={() => setFilterOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="筛选会话"
          >
            <SlidersHorizontal color={c.muted} size={15} strokeWidth={2} />
            <Text style={[styles.filterSummaryText, { color: c.text }]} numberOfLines={1}>
              {`${selectedDevice} · ${selectedProject}`}
            </Text>
            <ChevronRight color={c.muted} size={16} />
          </Pressable>

          {shown.length === 0 ? (
            syncing ? (
              <LoadingDots label="正在同步会话…" style={styles.syncLoading} />
            ) : (
              <Empty text="暂无符合条件的会话。" />
            )
          ) : (
            <>
              {running.length > 0 && (
                <Section
                  title={`运行中 · ${running.length}`}
                  expanded={runningExpanded}
                  onToggle={() => setRunningExpanded((v) => !v)}
                >
                  <View style={[styles.listCard, { backgroundColor: c.surface }]}>
                    {running.map((session) => (
                      <SessionRow
                        key={session.id}
                        session={session}
                        last={session.id === running[running.length - 1]?.id}
                        projectName={projectName(session)}
                        onOpen={onOpen}
                        onArchive={onArchive}
                        onStop={onStop}
                      />
                    ))}
                  </View>
                </Section>
              )}
              {stopped.length > 0 && (
                <Section
                  title={`已停止 · ${stopped.length}`}
                  expanded={stoppedExpanded}
                  onToggle={() => setStoppedExpanded((v) => !v)}
                >
                  <View style={[styles.listCard, { backgroundColor: c.surface }]}>
                    {stopped.map((session) => (
                      <SessionRow
                        key={session.id}
                        session={session}
                        last={session.id === stopped[stopped.length - 1]?.id}
                        projectName={projectName(session)}
                        onOpen={onOpen}
                        onArchive={onArchive}
                      />
                    ))}
                  </View>
                </Section>
              )}
            </>
          )}

          {archived.length > 0 && (
            <Section
              title={`已归档 · ${archived.length}`}
              expanded={archivedExpanded}
              onToggle={() => setArchivedExpanded((v) => !v)}
            >
              <View style={[styles.listCard, { backgroundColor: c.surface }]}>
                {archived.map((session) => (
                  <SessionRow
                    key={session.id}
                    session={session}
                    last={session.id === archived[archived.length - 1]?.id}
                    projectName={projectName(session)}
                    onUnarchive={onUnarchive}
                    onDelete={onDelete}
                  />
                ))}
              </View>
            </Section>
          )}
        </View>
      </Animated.ScrollView>

      <BottomSheet visible={filterOpen} title="筛选会话" onClose={() => setFilterOpen(false)}>
        <View style={styles.sheetColumns}>
          <View style={styles.sheetColumn}>
            <Text style={[styles.sheetLabel, { color: c.muted }]}>设备</Text>
            {deviceOptions.map((option) => {
              const selected = option.value === deviceFilter;
              return (
                <Pressable
                  key={option.value}
                  style={styles.sheetOption}
                  onPress={() => {
                    onDeviceFilter(option.value);
                    onProjectFilter("");
                  }}
                  accessibilityState={{ selected }}
                >
                  <Text
                    style={[
                      styles.sheetOptionText,
                      { color: selected ? c.accent : c.text },
                      selected && styles.sheetOptionSelected,
                    ]}
                    numberOfLines={1}
                  >
                    {option.label}
                  </Text>
                  {selected ? <Check color={c.accent} size={16} strokeWidth={2.4} /> : null}
                </Pressable>
              );
            })}
          </View>
          <View style={styles.sheetColumn}>
            <Text style={[styles.sheetLabel, { color: c.muted }]}>项目</Text>
            {projectOptions.map((option) => {
              const selected = option.value === projectFilter;
              return (
                <Pressable
                  key={option.value}
                  style={styles.sheetOption}
                  onPress={() => onProjectFilter(option.value)}
                  accessibilityState={{ selected }}
                >
                  <Text
                    style={[
                      styles.sheetOptionText,
                      { color: selected ? c.accent : c.text },
                      selected && styles.sheetOptionSelected,
                    ]}
                    numberOfLines={1}
                  >
                    {option.label}
                  </Text>
                  {selected ? <Check color={c.accent} size={16} strokeWidth={2.4} /> : null}
                </Pressable>
              );
            })}
          </View>
        </View>
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  scroll: { paddingBottom: 92, flexGrow: 1 },
  syncLoading: { paddingTop: 96 },
  page: { paddingHorizontal: 20, paddingTop: 14, gap: 14 },
  filterSummary: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  filterSummaryText: { flex: 1, fontSize: 16, fontWeight: "700" },
  listCard: { borderRadius: 16, paddingHorizontal: 12 },
  section: { gap: 8 },
  sectionHeading: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 2,
  },
  chevronOpen: { transform: [{ rotate: "90deg" }] },
  sectionTitle: { fontSize: 16, fontWeight: "800" },
  sheetColumns: { flexDirection: "row", paddingHorizontal: 20, paddingBottom: 8 },
  sheetColumn: { flex: 1, gap: 2 },
  sheetLabel: {
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0.5,
    marginTop: 10,
    marginBottom: 4,
  },
  sheetOption: {
    minHeight: 46,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 10,
    borderRadius: 8,
    gap: 8,
  },
  sheetOptionText: { fontSize: 15, flex: 1 },
  sheetOptionSelected: { fontWeight: "700" },
});
