import { ScrollView, StyleSheet, Text, View } from "react-native";
import type { Host, Project, Session } from "../domain/types";
import { useColors } from "../theme";
import { Chip } from "./Chip";
import { Empty } from "./Empty";
import { SessionRow } from "./SessionRow";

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
  onStop: (s: Session) => void;
}) {
  const c = useColors();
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
  const recent = shown.slice(0, 3);
  const earlier = shown.slice(3);

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={[styles.filterLabel, { color: c.muted }]}>设备</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chips}
      >
        <Chip active={!deviceFilter} label="全部设备" onPress={() => onDeviceFilter("")} />
        {hosts.map((host) => (
          <Chip
            key={host.id}
            active={host.id === deviceFilter}
            label={host.displayName || host.hostname}
            onPress={() => onDeviceFilter(host.id)}
          />
        ))}
      </ScrollView>
      <Text style={[styles.filterLabel, { color: c.muted }]}>项目</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chips}
      >
        <Chip active={!projectFilter} label="全部项目" onPress={() => onProjectFilter("")} />
        {deviceProjects.map((project) => (
          <Chip
            key={project.id}
            active={project.id === projectFilter}
            label={project.name}
            onPress={() => onProjectFilter(project.id)}
          />
        ))}
      </ScrollView>

      {shown.length === 0 ? (
        <Empty text="暂无会话，在项目页创建。" />
      ) : (
        <>
          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: c.text }]}>最近会话</Text>
            <Text style={[styles.sectionHint, { color: c.muted }]}>最近创建的 3 个会话</Text>
          </View>
          {recent.map((session) => (
            <SessionRow
              key={session.id}
              session={session}
              projectName={
                projects.find(
                  (project) =>
                    project.id === session.projectId && project.hostId === session.hostId,
                )?.name || session.directory
              }
              onOpen={onOpen}
              onArchive={onArchive}
              onStop={onStop}
            />
          ))}
          {earlier.length > 0 && (
            <>
              <View style={styles.section}>
                <Text style={[styles.sectionTitle, { color: c.text }]}>更早会话</Text>
                <Text style={[styles.sectionHint, { color: c.muted }]}>按创建时间倒序</Text>
              </View>
              {earlier.map((session) => (
                <SessionRow
                  key={session.id}
                  session={session}
                  projectName={
                    projects.find(
                      (project) =>
                        project.id === session.projectId && project.hostId === session.hostId,
                    )?.name || session.directory
                  }
                  onOpen={onOpen}
                  onArchive={onArchive}
                  onStop={onStop}
                />
              ))}
            </>
          )}
          {archived.length > 0 && (
            <>
              <View style={styles.section}>
                <Text style={[styles.sectionTitle, { color: c.text }]}>已归档</Text>
                <Text style={[styles.sectionHint, { color: c.muted }]}>
                  归档会话不会显示在最近会话中
                </Text>
              </View>
              {archived.map((session) => (
                <SessionRow
                  key={session.id}
                  session={session}
                  projectName={
                    projects.find(
                      (project) =>
                        project.id === session.projectId && project.hostId === session.hostId,
                    )?.name || session.directory
                  }
                  onUnarchive={onUnarchive}
                />
              ))}
            </>
          )}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 20, gap: 10 },
  chips: { gap: 7, paddingBottom: 2 },
  filterLabel: {
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0.4,
    textTransform: "uppercase",
    marginTop: 2,
  },
  section: { marginTop: 12, gap: 2 },
  sectionTitle: { fontSize: 17, fontWeight: "800" },
  sectionHint: { fontSize: 13 },
});
