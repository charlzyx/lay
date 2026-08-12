import type { AgentOption, ModelOption, ModelRef, Project, Session, ThinkingLevel } from "./types";

export type OutboundMessage =
  | { type: "tunnel.open"; version: number; machineId: string; token: string }
  | { type: "projects.list"; id: string }
  | { type: "sessions.list"; id: string; projectId: string }
  | { type: "models.list"; id: string }
  | { type: "agents.list"; id: string }
  | {
      type: "session.create";
      id: string;
      projectId: string;
      model: ModelRef;
      thinkingLevel: ThinkingLevel | "";
      agentId: string;
    }
  | { type: "session.attach"; id: string; sessionId: string }
  | { type: "session.resume"; id: string; sessionId: string }
  | { type: "session.archive"; id: string; sessionId: string }
  | { type: "session.unarchive"; id: string; sessionId: string }
  | { type: "session.stop"; id: string; sessionId: string }
  | { type: "session.delete"; id: string; sessionId: string }
  | { type: "project.add"; id: string; name: string; directory: string }
  | { type: "file.read"; id: string; path: string };

export type InboundMessage =
  | { type: "tunnel.ready" }
  | { type: "bridge.ready" }
  | { type: "bridge.process_exit"; exitCode: unknown }
  | { type: "bridge.error"; message?: string; error?: string; code?: string; success?: boolean }
  | { type: "projects.list.result"; projects: Project[] }
  | { type: "project.added"; project: Project }
  | { type: "project.removed"; projectId: string }
  | { type: "sessions.list.result"; sessions: Session[] }
  | { type: "models.list.result"; models: ModelOption[]; defaultModel: ModelRef }
  | { type: "agents.list.result"; agents: AgentOption[] }
  | { type: "session.created"; session: Session }
  | { type: "session.resumed"; session: Session }
  | { type: "session.attached"; session: Session }
  | { type: "session.archived"; session: Session }
  | { type: "session.unarchived"; session: Session }
  | { type: "session.stopped"; sessionId: string; projectId: string }
  | { type: "session.deleted"; sessionId: string }
  | { type: "file.content"; id: string; path: string; content: string };

export function encode(msg: OutboundMessage): string {
  return JSON.stringify(msg);
}

export function decode(data: string): InboundMessage | null {
  try {
    return JSON.parse(data) as InboundMessage;
  } catch {
    return null;
  }
}

export function errorMessage(msg: InboundMessage): string {
  if (msg.type === "bridge.error") {
    return `Pi：${str(msg.message || msg.error || msg.code)}`;
  }
  return "Pi：未知错误";
}

function str(v: unknown): string {
  return typeof v === "string" ? v : String(v ?? "");
}
