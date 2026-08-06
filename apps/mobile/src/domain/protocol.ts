import type { ContextUsage, ModelOption, ModelRef, Project, Session, ThinkingLevel } from "./types";

type ImagePart = { type: "image"; data: string; mimeType: string };

export type OutboundMessage =
  | { type: "tunnel.open"; version: number; machineId: string; token: string }
  | { type: "projects.list"; id: string }
  | { type: "sessions.list"; id: string; projectId: string }
  | { type: "models.list"; id: string }
  | {
      type: "session.create";
      id: string;
      projectId: string;
      model: ModelRef;
      thinkingLevel: ThinkingLevel;
    }
  | { type: "session.attach"; id: string; sessionId: string }
  | { type: "session.resume"; id: string; sessionId: string }
  | { type: "session.archive"; id: string; sessionId: string }
  | { type: "session.unarchive"; id: string; sessionId: string }
  | { type: "session.stop"; id: string; sessionId: string }
  | { type: "prompt"; id: string; message: string; images: ImagePart[] }
  | { type: "abort"; id: string }
  | { type: "project.add"; id: string; name: string; directory: string }
  | { type: "get_messages"; id: string }
  | { type: "get_state"; id: string }
  | { type: "get_available_models"; id: string }
  | { type: "get_available_thinking_levels"; id: string }
  | { type: "get_session_stats"; id: string }
  | { type: "set_model"; id: string; provider: string; modelId: string }
  | { type: "set_thinking_level"; id: string; level: ThinkingLevel }
  | { type: "compact"; id: string };

export type PiState = { model?: ModelOption; thinkingLevel?: ThinkingLevel };
export type PiResponseData = {
  messages?: unknown;
  model?: ModelOption;
  thinkingLevel?: ThinkingLevel;
  models?: ModelOption[];
  levels?: ThinkingLevel[];
  contextUsage?: ContextUsage;
  tokensBefore?: number;
  estimatedTokensAfter?: number;
};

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
  | { type: "session.created"; session: Session }
  | { type: "session.resumed"; session: Session }
  | { type: "session.attached"; session: Session }
  | { type: "session.archived"; session: Session }
  | { type: "session.unarchived"; session: Session }
  | { type: "session.stopped"; sessionId: string; projectId: string }
  | { type: "prompt.accepted"; id: string }
  | { type: "agent_start" }
  | { type: "agent_settled" }
  | { type: "message_update"; assistantMessageEvent?: AssistantDelta }
  | {
      type: "response";
      command: string;
      success: boolean;
      data?: PiResponseData;
      message?: string;
      error?: string;
      code?: string;
    };

type AssistantDelta =
  | { type: "text_delta"; delta: unknown }
  | { type: "thinking_delta"; delta: unknown };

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
