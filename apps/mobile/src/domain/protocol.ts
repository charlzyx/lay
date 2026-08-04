import type { ChatMessage, Project, Session } from "./types";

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

export function parseHistory(value: unknown): ChatMessage[] {
  if (!Array.isArray(value)) return [];
  const result: ChatMessage[] = [];

  for (const [index, raw] of value.entries()) {
    if (typeof raw !== "object" || raw === null) continue;
    const msg = raw as Record<string, unknown>;
    const key = `history-${String(msg.timestamp || "") || index}-${index}`;

    if (msg.role === "user") {
      const text = extractText(msg.content);
      if (text) result.push({ id: key, role: "user", text });
    }

    if (msg.role === "assistant" && Array.isArray(msg.content)) {
      let text = "";
      let reasoning = "";
      for (const part of msg.content) {
        if (typeof part !== "object" || part === null) continue;
        const p = part as Record<string, unknown>;
        if (p.type === "text") text += String(p.text || "");
        if (p.type === "thinking") reasoning += String(p.thinking || "");
      }
      if (text || reasoning) {
        result.push({ id: key, role: "assistant", text, reasoning: reasoning || undefined });
      }
    }

    if (msg.role === "toolResult" && Array.isArray(msg.content)) {
      const text = extractText(msg.content);
      if (text) result.push({ id: key, role: "tool", text });
    }
  }

  return result;
}

function extractText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .flatMap((part) =>
      typeof part === "object" && part !== null && typeof (part as Record<string, unknown>).text === "string"
        ? [(part as Record<string, unknown>).text as string]
        : [],
    )
    .join("");
}

function str(v: unknown): string {
  return typeof v === "string" ? v : String(v ?? "");
}
