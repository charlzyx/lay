import { ScrollView, StyleSheet } from "react-native";
import type { Host, Project, Session } from "../domain/types";
import { Chip } from "./Chip";
import { Empty } from "./Empty";
import { SessionRow } from "./SessionRow";

type ExtendedSession = Session & { hostId: string };
type ExtendedProject = Project & { hostId: string };

export function Sessions({
  connected, hosts, projects, sessions, projectFilter, connectedIds,
  onProjectFilter, onOpen,
}: {
  connected: boolean; hosts: Host[]; projects: ExtendedProject[]; sessions: ExtendedSession[];
  projectFilter: string; connectedIds: string[];
  onProjectFilter: (v: string) => void; onOpen: (s: ExtendedSession) => void;
}) {
  const shown = sessions.filter((s) => !projectFilter || s.projectId === projectFilter);
  const hostName = (hostId: string) => hosts.find((h) => h.id === hostId)?.displayName || hosts.find((h) => h.id === hostId)?.hostname || hostId.slice(0, 8);

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        <Chip active={!projectFilter} label="全部项目" onPress={() => onProjectFilter("")} />
        {projects.map((project) => (
          <Chip key={project.id} active={project.id === projectFilter} label={project.name} onPress={() => onProjectFilter(project.id)} />
        ))}
      </ScrollView>

      {!connected ? <Empty text="正在连接设备…" /> :
       shown.length === 0 ? <Empty text="暂无会话，在项目页创建。" /> :
       shown.map((s) => (
        <SessionRow key={s.id} session={s} projectName={`${projects.find((p) => p.id === s.projectId)?.name || s.directory} · ${hostName(s.hostId)}`} onOpen={(session) => onOpen({ ...session, hostId: s.hostId })} />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 20, gap: 12 },
  chips: { gap: 7, paddingBottom: 2 },
});
