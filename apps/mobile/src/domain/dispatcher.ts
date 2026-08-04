import type { AppAction } from "./state";
import { createMessageId } from "./id";
import { parseHistory } from "./history";
import { errorMessage, type InboundMessage, type OutboundMessage } from "./protocol";

export type TunnelCmd = { type: "send"; hostId: string; msg: OutboundMessage };

export type DispatchResult = { actions: AppAction[]; tunnelCmds: TunnelCmd[] };

export function dispatchInbound(
  msg: InboundMessage,
  hostId: string,
  isActive: boolean,
): DispatchResult {
  const actions: AppAction[] = [];
  const tunnelCmds: TunnelCmd[] = [];
  const send = (m: OutboundMessage) => tunnelCmds.push({ type: "send", hostId, msg: m });

  if (msg.type === "bridge.ready") {
    actions.push({ type: "HOST_CONNECTED", id: hostId });
    if (isActive) {
      actions.push({ type: "CONNECTED" });
      send({ type: "projects.list", id: createMessageId() });
    }
    return { actions, tunnelCmds };
  }

  if (!isActive) return { actions, tunnelCmds };

  switch (msg.type) {
    case "bridge.process_exit":
      actions.push({ type: "DISCONNECTED" });
      actions.push({ type: "FAIL", message: `Pi 已退出（code ${String(msg.exitCode ?? "")}），可在会话页恢复` });
      break;

    case "bridge.error":
      actions.push({ type: "FAIL", message: errorMessage(msg) });
      break;

    case "response":
      if (msg.command === "get_messages" && msg.success && msg.data) {
        for (const m of parseHistory(msg.data.messages)) {
          actions.push({ type: "CHAT_ADD_MESSAGE", message: m });
        }
      } else if (!msg.success) {
        actions.push({ type: "FAIL", message: errorMessage(msg) });
      }
      break;

    case "projects.list.result":
      actions.push({ type: "PROJECTS_LOADED", projects: msg.projects, hostId });
      for (const project of msg.projects) {
        send({ type: "sessions.list", id: `sessions-${project.id}`, projectId: project.id });
      }
      break;

    case "sessions.list.result":
      actions.push({ type: "SESSIONS_MERGE", sessions: msg.sessions });
      break;

    case "session.created":
    case "session.resumed":
      actions.push({ type: "SESSION_CREATED_OR_RESUMED", session: msg.session });
      send({ type: "session.attach", id: createMessageId(), sessionId: msg.session.id });
      break;

    case "session.attached":
      actions.push({ type: "SET_DIRECTORY", directory: msg.session.directory });
      actions.push({ type: "CHAT_CLEAR" });
      actions.push({ type: "OPEN_CHAT" });
      send({ type: "get_messages", id: "history" });
      break;

    case "agent_start":
      actions.push({ type: "CHAT_START_STREAMING" });
      break;

    case "message_update": {
      const delta = msg.assistantMessageEvent;
      if (delta) {
        if (delta.type === "text_delta") {
          actions.push({ type: "CHAT_APPEND_DELTA", delta: String(delta.delta ?? ""), thinking: false });
        }
        if (delta.type === "thinking_delta") {
          actions.push({ type: "CHAT_APPEND_DELTA", delta: String(delta.delta ?? ""), thinking: true });
        }
      }
      break;
    }

    case "agent_settled":
      actions.push({ type: "CHAT_STOP_STREAMING" });
      break;
  }

  return { actions, tunnelCmds };
}
