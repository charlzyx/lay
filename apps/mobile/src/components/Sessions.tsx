import { ScrollView } from "react-native";
import type { Host, Project, Session } from "../domain/types";
import { Chip } from "./Chip";
import { Empty } from "./Empty";
import { SessionRow } from "./SessionRow";

export function Sessions({
  connected,
  hosts,
  projects,
  sessions,
  selectedHost,
  loadedHost,
  deviceFilter,
  projectFilter,
  onDeviceFilter,
  onProjectFilter,
  onOpen,
}: {
  connected: boolean;
  hosts: Host[];
  projects: Project[];
  sessions: Session[];
  selectedHost: string;
  loadedHost: string;
  deviceFilter: string;
  projectFilter: string;
  onDeviceFilter: (v: string) => void;
  onProjectFilter: (v: string) => void;
  onOpen: (session: Session) => void;
}) {
  const device = deviceFilter || selectedHost;
  const loaded = connected && device === loadedHost;
  const shown = sessions.filter((s) => !projectFilter || s.projectId === projectFilter);

  return (
    <ScrollView contentContainerStyle={{ padding: 20, gap: 12 }}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 7, paddingBottom: 2 }}
      >
        {hosts.map((host) => (
          <Chip
            key={host.id}
            active={host.id === device}
            label={host.displayName || host.hostname}
            onPress={() => onDeviceFilter(host.id)}
          />
        ))}
      </ScrollView>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 7, paddingBottom: 2 }}
      >
        <Chip active={!projectFilter} label="全部项目" onPress={() => onProjectFilter("")} />
        {projects.map((project) => (
          <Chip
            key={project.id}
            active={project.id === projectFilter}
            label={project.name}
            onPress={() => onProjectFilter(project.id)}
          />
        ))}
      </ScrollView>

      {!loaded ? (
        <Empty text="连接所选设备后加载其会话。" />
      ) : shown.length === 0 ? (
        <Empty text="暂无会话，在项目页创建。" />
      ) : (
        shown.map((session) => (
          <SessionRow
            key={session.id}
            session={session}
            projectName={projects.find((p) => p.id === session.projectId)?.name}
            onOpen={onOpen}
          />
        ))
      )}
    </ScrollView>
  );
}
