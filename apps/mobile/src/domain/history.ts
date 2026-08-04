import type { ChatMessage } from "./types";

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
