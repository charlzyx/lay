import { ChevronDown, ChevronRight } from "lucide-react-native";
import { useMemo, useRef, useState } from "react";
import {
  Dimensions,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import Animated from "react-native-reanimated";
import type { Host, Project, Session } from "../domain/types";
import { radii, useColors } from "../theme";
import { Empty } from "./Empty";
import { SessionRow } from "./SessionRow";
import { PageHeader } from "./PageHeader";

function CascadeFilter({
  deviceFilter,
  projectFilter,
  deviceOptions,
  projectOptions,
  onDeviceFilter,
  onProjectFilter,
}: {
  deviceFilter: string;
  projectFilter: string;
  deviceOptions: { label: string; value: string }[];
  projectOptions: { label: string; value: string }[];
  onDeviceFilter: (v: string) => void;
  onProjectFilter: (v: string) => void;
}) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  const [menuUp, setMenuUp] = useState(false);
  const [menuHeight, setMenuHeight] = useState(240);
  const triggerRef = useRef<View>(null);
  const selectedDevice =
    deviceOptions.find((option) => option.value === deviceFilter)?.label || "全部设备";
  const selectedProject =
    projectOptions.find((option) => option.value === projectFilter)?.label || "全部项目";

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    triggerRef.current?.measureInWindow((_x, y, _w, h) => {
      const winH = Dimensions.get("window").height;
      const below = winH - (y + h) - 12;
      const above = y - 12;
      const up = above > below;
      const space = up ? above : below;
      setMenuUp(Number.isFinite(space) && up);
      setMenuHeight(Number.isFinite(space) ? Math.min(240, Math.max(120, space)) : 240);
      setOpen(true);
    });
  };

  return (
    <View style={[styles.cascadeWrap, open && styles.cascadeOpen]}>
      <Pressable
        ref={triggerRef}
        style={[styles.filterSummary, { backgroundColor: c.surface }]}
        onPress={toggle}
        accessibilityRole="button"
        accessibilityLabel="筛选会话"
      >
        <View style={styles.filterSummaryCopy}>
          <Text style={[styles.filterLabel, { color: c.muted }]}>筛选</Text>
          <Text style={[styles.filterSummaryText, { color: c.text }]} numberOfLines={1}>
            {`${selectedDevice} · ${selectedProject}`}
          </Text>
        </View>
        <ChevronDown color={c.muted} size={18} />
      </Pressable>
      {open && (
        <View
          style={[
            styles.cascadeMenu,
            { borderColor: c.border, backgroundColor: c.surface },
            menuUp ? styles.cascadeUp : styles.cascadeDown,
          ]}
        >
          <View style={styles.cascadeCol}>
            <Text style={[styles.cascadeHeader, { color: c.muted }]}>设备</Text>
            <ScrollView
              style={{ height: menuHeight }}
              bounces={false}
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
            >
              {deviceOptions.map((option) => (
                <Pressable
                  key={option.value}
                  style={[
                    styles.cascadeOption,
                    option.value === deviceFilter && { backgroundColor: c.selected },
                  ]}
                  onPress={() => {
                    onDeviceFilter(option.value);
                    onProjectFilter("");
                  }}
                  accessibilityState={{ checked: option.value === deviceFilter }}
                >
                  <Text
                    style={{
                      color: option.value === deviceFilter ? c.accent : c.text,
                      fontWeight: option.value === deviceFilter ? "700" : "400",
                    }}
                    numberOfLines={1}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
          <View
            style={[styles.cascadeCol, styles.cascadeColProject, { borderLeftColor: c.border }]}
          >
            <Text style={[styles.cascadeHeader, { color: c.muted }]}>项目</Text>
            <ScrollView
              style={{ height: menuHeight }}
              bounces={false}
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
            >
              {projectOptions.map((option) => (
                <Pressable
                  key={option.value}
                  style={[
                    styles.cascadeOption,
                    option.value === projectFilter && { backgroundColor: c.selected },
                  ]}
                  onPress={() => {
                    onProjectFilter(option.value);
                    setOpen(false);
                  }}
                  accessibilityState={{ checked: option.value === projectFilter }}
                >
                  <Text
                    style={{
                      color: option.value === projectFilter ? c.accent : c.text,
                      fontWeight: option.value === projectFilter ? "700" : "400",
                    }}
                    numberOfLines={1}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        </View>
      )}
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
}) {
  const c = useColors();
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

  const recent = useMemo(
    () => [...sessions].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5),
    [sessions],
  );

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

  return (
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
      {recent.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.recentList}
        >
          {recent.map((session) => {
            const archivedFlag = Boolean(session.archivedAt);
            const statusColor = archivedFlag ? c.muted : session.running ? c.success : c.muted;
            const statusText = archivedFlag ? "已归档" : session.running ? "运行中" : "已停止";
            return (
              <Pressable
                key={session.id}
                style={[styles.recentCard, { backgroundColor: c.surface }]}
                onPress={() => onOpen(session)}
                accessibilityLabel={`打开最近会话 ${projectName(session)}`}
              >
                <View style={[styles.recentDot, { backgroundColor: statusColor }]} />
                <Text style={[styles.recentName, { color: c.text }]} numberOfLines={1}>
                  {projectName(session)}
                </Text>
                <Text style={[styles.recentMeta, { color: c.muted }]} numberOfLines={1}>
                  {statusText}
                  {session.model ? ` · ${session.model}` : ""}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}
      <View style={styles.page}>
        <CascadeFilter
          deviceFilter={deviceFilter}
          projectFilter={projectFilter}
          deviceOptions={deviceOptions}
          projectOptions={projectOptions}
          onDeviceFilter={onDeviceFilter}
          onProjectFilter={onProjectFilter}
        />

        {shown.length === 0 ? (
          <Empty text="暂无符合条件的会话。" />
        ) : (
          <View style={[styles.listCard, { backgroundColor: c.surface }]}>
            {shown.map((session) => (
              <SessionRow
                key={session.id}
                session={session}
                last={session.id === shown[shown.length - 1]?.id}
                projectName={projectName(session)}
                onOpen={onOpen}
                onArchive={onArchive}
                onStop={onStop}
              />
            ))}
          </View>
        )}

        {archived.length > 0 && (
          <View style={styles.archivedSection}>
            <Pressable
              style={styles.archivedHeading}
              onPress={() => setArchivedExpanded((v) => !v)}
              accessibilityLabel="展开或收起已归档会话"
            >
              <Text style={[styles.sectionTitle, { color: c.text }]}>
                已归档 · {archived.length}
              </Text>
              <ChevronRight
                color={c.muted}
                size={16}
                style={archivedExpanded ? styles.chevronOpen : undefined}
              />
            </Pressable>
            {archivedExpanded && (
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
            )}
          </View>
        )}
      </View>
    </Animated.ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingBottom: 16 },
  recentList: { paddingHorizontal: 20, paddingTop: 12, gap: 8 },
  recentCard: {
    width: 128,
    borderRadius: radii.input,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 3,
  },
  recentDot: { width: 6, height: 6, borderRadius: 3 },
  recentName: { fontSize: 13, fontWeight: "700" },
  recentMeta: { fontSize: 11 },
  page: { paddingHorizontal: 20, paddingTop: 14, gap: 14 },
  filterSummary: {
    minHeight: 58,
    borderRadius: radii.input,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  filterSummaryCopy: { flex: 1, gap: 3 },
  filterLabel: { fontSize: 12, fontWeight: "700" },
  filterSummaryText: { fontSize: 14, fontWeight: "600" },
  cascadeWrap: { position: "relative", zIndex: 2 },
  cascadeOpen: { zIndex: 10 },
  cascadeMenu: {
    position: "absolute",
    left: 0,
    right: 0,
    zIndex: 20,
    flexDirection: "row",
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.input,
    overflow: "hidden",
  },
  cascadeDown: { top: "100%", marginTop: 6 },
  cascadeUp: { bottom: "100%", marginBottom: 6 },
  cascadeCol: { flex: 0.85, paddingTop: 6, paddingBottom: 4 },
  cascadeColProject: { flex: 1.15, borderLeftWidth: StyleSheet.hairlineWidth },
  cascadeHeader: {
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.8,
    paddingHorizontal: 12,
    paddingBottom: 4,
  },
  cascadeOption: { minHeight: 40, paddingHorizontal: 12, justifyContent: "center" },
  listCard: { borderRadius: 16, paddingHorizontal: 12 },
  archivedSection: { gap: 8 },
  archivedHeading: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 2,
  },
  chevronOpen: { transform: [{ rotate: "90deg" }] },
  sectionTitle: { fontSize: 16, fontWeight: "800" },
});
