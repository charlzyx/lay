import { createMessageId } from "./id";
import { errorMessage, type InboundMessage, type OutboundMessage } from "./protocol";
import type { AppState, StateUpdate } from "./state";
import type { Project, Session } from "./types";

export type TunnelCmd = { type: "send"; hostId: string; msg: OutboundMessage };
export type InboundEffect = { updates: StateUpdate[]; tunnelCmds: TunnelCmd[] };

export function handleInbound(msg: InboundMessage, hostId: string): InboundEffect {
  const updates: StateUpdate[] = [];
  const tunnelCmds: TunnelCmd[] = [];
  const send = (message: OutboundMessage) =>
    tunnelCmds.push({ type: "send", hostId, msg: message });
  const notice = (text: string) =>
    updates.push((state) => ({ ...state, conn: { ...state.conn, notice: text } }));
  const fail = (text: string) =>
    updates.push((state) => ({ ...state, conn: { ...state.conn, notice: text, status: "错误" } }));

  if (msg.type === "bridge.ready") {
    updates.push((state) => ({
      ...state,
      hosts: {
        ...state.hosts,
        connectedIds: state.hosts.connectedIds.includes(hostId)
          ? state.hosts.connectedIds
          : [...state.hosts.connectedIds, hostId],
      },
      conn: { ...state.conn, status: "已连接", notice: "" },
    }));
    send({ type: "projects.list", id: createMessageId() });
    send({ type: "models.list", id: createMessageId() });
    send({ type: "agents.list", id: createMessageId() });
    return { updates, tunnelCmds };
  }

  switch (msg.type) {
    case "bridge.process_exit":
      fail(`Pi 已退出（code ${String(msg.exitCode ?? "")}），可在会话页恢复`);
      break;
    case "bridge.error":
      fail(errorMessage(msg));
      break;
    case "projects.list.result":
      updates.push((state) => {
        const existing = state.hosts.slots[hostId];
        return {
          ...state,
          hosts: {
            ...state.hosts,
            slots: {
              ...state.hosts.slots,
              [hostId]: {
                ...(existing || {
                  projects: [],
                  sessions: [],
                  directory: "",
                  models: [],
                  defaultModel: "",
                  synced: false,
                }),
                projects: msg.projects,
                synced: msg.projects.length === 0 ? true : existing?.synced ?? false,
              },
            },
          },
        };
      });
      break;
    case "project.added":
      updates.push((state) => upsertProjectInSlot(state, hostId, msg.project));
      break;
    case "project.removed":
      updates.push((state) => removeProjectFromSlot(state, hostId, msg.projectId));
      break;
    case "sessions.list.result":
      updates.push((state) => {
        const current = state.hosts.slots[hostId] || {
          projects: [],
          sessions: [],
          directory: "",
          models: [],
          defaultModel: "",
          synced: false,
        };
        const sessions = [
          ...current.sessions.filter((old) => !msg.sessions.some((next) => next.id === old.id)),
          ...msg.sessions,
        ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        return {
          ...state,
          hosts: {
            ...state.hosts,
            slots: { ...state.hosts.slots, [hostId]: { ...current, sessions, synced: true } },
          },
        };
      });
      break;
    case "session.created":
      updates.push((state) => upsertSessionInSlot(state, hostId, msg.session));
      send({ type: "session.attach", id: createMessageId(), sessionId: msg.session.id });
      break;
    case "session.resumed":
      updates.push((state) => upsertSessionInSlot(state, hostId, msg.session));
      send({ type: "session.attach", id: createMessageId(), sessionId: msg.session.id });
      break;
    case "session.attached":
      updates.push((state) => upsertSessionInSlot(state, hostId, msg.session));
      updates.push((state) => ({
        ...state,
        hosts: {
          ...state.hosts,
          slots: {
            ...state.hosts.slots,
            [hostId]: {
              ...(state.hosts.slots[hostId] || {
                projects: [],
                sessions: [],
                directory: "",
                models: [],
                defaultModel: "",
              }),
              directory: msg.session.directory,
            },
          },
        },
        nav: { ...state.nav, chatOpen: true },
        chat: {
          ...state.chat,
          streaming: false,
          streamKey: "",
          loadingHistory: true,
          model: msg.session.model
            ? (state.hosts.slots[hostId]?.models.find(
                (item) => `${item.provider}/${item.id}` === msg.session.model,
              ) ?? null)
            : null,
          thinkingLevel: msg.session.thinkingLevel ?? null,
          availableModels: [],
          availableThinkingLevels: [],
        },
        conn: { ...state.conn, status: "已连接", notice: "" },
      }));
      // 历史以 ACP 拉取（session/load），不再使用 lay 命令。
      break;
    case "agents.list.result":
      updates.push((state) => ({ ...state, chat: { ...state.chat, availableAgents: msg.agents } }));
      break;
    case "models.list.result":
      updates.push((state) => ({
        ...state,
        hosts: {
          ...state.hosts,
          slots: {
            ...state.hosts.slots,
            [hostId]: {
              ...(state.hosts.slots[hostId] || {
                projects: [],
                sessions: [],
                directory: "",
                models: [],
                defaultModel: "",
              }),
              models: msg.models,
              defaultModel: msg.defaultModel,
            },
          },
        },
      }));
      break;
    case "session.archived":
    case "session.unarchived":
      notice(msg.type === "session.archived" ? "会话已归档" : "会话已取消归档");
      send({ type: "projects.list", id: createMessageId() });
      send({ type: "sessions.list", id: createMessageId(), projectId: msg.session.projectId });
      break;
    case "session.stopped":
      notice("会话已停止，可随时恢复");
      send({ type: "projects.list", id: createMessageId() });
      send({ type: "sessions.list", id: createMessageId(), projectId: msg.projectId });
      break;
    case "session.deleted":
      notice("会话已删除");
      updates.push((state) => {
        const current = state.hosts.slots[hostId];
        if (!current) return state;
        return {
          ...state,
          hosts: {
            ...state.hosts,
            slots: {
              ...state.hosts.slots,
              [hostId]: {
                ...current,
                sessions: current.sessions.filter((item) => item.id !== msg.sessionId),
              },
            },
          },
        };
      });
      break;
  }
  return { updates, tunnelCmds };
}

function upsertSessionInSlot(state: AppState, hostId: string, session: Session): AppState {
  const current = state.hosts.slots[hostId] || {
    projects: [],
    sessions: [],
    directory: "",
    models: [],
    defaultModel: "",
  };
  const sessions = [...current.sessions.filter((old) => old.id !== session.id), session].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt),
  );
  return {
    ...state,
    hosts: {
      ...state.hosts,
      slots: { ...state.hosts.slots, [hostId]: { ...current, sessions } },
    },
  };
}

function upsertProjectInSlot(state: AppState, hostId: string, project: Project): AppState {
  const current = state.hosts.slots[hostId] || {
    projects: [],
    sessions: [],
    directory: "",
    models: [],
    defaultModel: "",
  };
  const projects = [...current.projects.filter((old) => old.id !== project.id), project].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt),
  );
  return {
    ...state,
    hosts: {
      ...state.hosts,
      slots: { ...state.hosts.slots, [hostId]: { ...current, projects } },
    },
  };
}

function removeProjectFromSlot(state: AppState, hostId: string, projectId: string): AppState {
  const current = state.hosts.slots[hostId];
  if (!current) return state;
  return {
    ...state,
    hosts: {
      ...state.hosts,
      slots: {
        ...state.hosts.slots,
        [hostId]: { ...current, projects: current.projects.filter((p) => p.id !== projectId) },
      },
    },
  };
}
