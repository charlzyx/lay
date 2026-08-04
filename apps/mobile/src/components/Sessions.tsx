import { ScrollView, StyleSheet } from "react-native";
import type { Host, Project, Session } from "../domain/types";
import { Chip } from "./Chip";
import { Empty } from "./Empty";
import { SessionRow } from "./SessionRow";

export function Sessions({
  hosts, projects, sessions, projectFilter,
  onProjectFilter, onOpen,
}: {
  hosts: Host[]; projects: Project[]; sessions: Session[];
  projectFilter: string;
  onProjectFilter: (v: string) => void; onOpen: (s: Session) => void;
}) {
  const shown = sessions.filter((s) => !projectFilter || s.projectId === projectFilter);
  const hostName = (hostId?: string) => {
    if (!hostId) return "";
    const h = hosts.find((x) => x.id === hostId);
    return h?.displayName || h?.hostname || hostId.slice(0, 8);
  };

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        <Chip active={!projectFilter} label="全部项目" onPress={() => onProjectFilter("")} />
        {projects.map((project) => (
          <Chip key={project.id} active={project.id === projectFilter} label={project.name} onPress={() => onProjectFilter(project.id)} />
        ))}
      </ScrollView>

      {shown.length === 0 ? <Empty text="暂无会话，在项目页创建。" /> :
       shown.map((s) => (
        <SessionRow
          key={s.id}
          session={s}
          projectName={`${projects.find((p) => p.id === s.projectId)?.name || s.directory}${hostName(s.hostId) ? ` · ${hostName(s.hostId)}` : ""}`}
          onOpen={onOpen}
        />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 20, gap: 12 },
  chips: { gap: 7, paddingBottom: 2 },
});
