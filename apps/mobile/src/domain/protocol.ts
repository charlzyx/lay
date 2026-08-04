import type { Project, Session } from "./types";

type ImagePart = { type: "image"; data: string; mimeType: string };

export type OutboundMessage =
  | { type: "tunnel.open"; version: number; machineId: string; token: string }
  | { type: "projects.list"; id: string }
  | { type: "sessions.list"; id: string; projectId: string }
  | { type: "session.create"; id: string; projectId: string }
  | { type: "session.attach"; id: string; sessionId: string }
  | { type: "session.resume"; id: string; sessionId: string }
  | { type: "prompt"; id: string; message: string; images: ImagePart[] }
  | { type: "abort"; id: string }
  | { type: "project.add"; id: string; name: string; directory: string }
  | { type: "get_messages"; id: string };

export type InboundMessage =
  | { type: "bridge.ready" }
  | { type: "bridge.process_exit"; exitCode: unknown }
  | { type: "bridge.error"; message?: string; error?: string; code?: string; success?: boolean }
  | { type: "projects.list.result"; projects: Project[] }
  | { type: "sessions.list.result"; sessions: Session[] }
  | { type: "session.created"; session: Session }
  | { type: "session.resumed"; session: Session }
  | { type: "session.attached"; session: Session }
  | { type: "agent_start" }
  | { type: "agent_settled" }
  | { type: "message_update"; assistantMessageEvent?: AssistantDelta }
  | { type: "response"; command: string; success: boolean; data?: { messages?: unknown } };

type AssistantDelta = { type: "text_delta"; delta: unknown } | { type: "thinking_delta"; delta: unknown };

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
  if (msg.type === "response" && !msg.success) {
    return `Pi：${str((msg as Record<string, unknown>).message || (msg as Record<string, unknown>).error || (msg as Record<string, unknown>).code)}`;
  }
  return "Pi：未知错误";
}

function str(v: unknown): string {
  return typeof v === "string" ? v : String(v ?? "");
}
