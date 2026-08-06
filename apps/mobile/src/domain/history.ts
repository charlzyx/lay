import type { ChatMessage, ToolCall } from "./types";

export function parseHistory(value: unknown): ChatMessage[] {
  if (!Array.isArray(value)) return [];
  const result: ChatMessage[] = [];

  for (const [index, raw] of value.entries()) {
    if (typeof raw !== "object" || raw === null) continue;
    const msg = raw as Record<string, unknown>;
    const key = `history-${String(msg.timestamp || "") || index}-${index}`;

    if (msg.role === "user") {
      const text = extractText(msg.content);
      const images = extractImages(msg.content);
      if (text || images.length) result.push({ id: key, role: "user", text, images });
    }

    if (msg.role === "assistant" && Array.isArray(msg.content)) {
      let text = "";
      let reasoning = "";
      const toolCalls: ToolCall[] = [];
      for (const part of msg.content) {
        if (typeof part !== "object" || part === null) continue;
        const p = part as Record<string, unknown>;
        if (p.type === "text") text += String(p.text || "");
        if (p.type === "thinking") reasoning += String(p.thinking || "");
        if (p.type === "toolCall") {
          const toolCallId = typeof p.toolCallId === "string" ? p.toolCallId : "";
          const toolName = typeof p.toolName === "string" ? p.toolName : "";
          if (toolCallId && toolName) {
            toolCalls.push({
              toolCallId,
              toolName,
              input: (p.input && typeof p.input === "object" ? p.input : {}) as Record<string, unknown>,
            });
          }
        }
      }
      if (text || reasoning || toolCalls.length) {
        result.push({
          id: key,
          role: "assistant",
          text,
          reasoning: reasoning || undefined,
          toolCalls: toolCalls.length ? toolCalls : undefined,
        });
      }
      const error = typeof msg.errorMessage === "string" ? msg.errorMessage : "";
      if (!text && !reasoning && !toolCalls.length && error) {
        result.push({ id: key, role: "system", text: `模型请求失败：${error}` });
      }
    }

    if (msg.role === "toolResult" && Array.isArray(msg.content)) {
      const text = extractText(msg.content);
      const toolCallId = typeof msg.toolCallId === "string" ? msg.toolCallId : "";
      const last = result[result.length - 1];
      if (last?.role === "assistant" && toolCallId) {
        last.toolResults = [
          ...(last.toolResults || []),
          {
            toolCallId,
            toolName: typeof msg.toolName === "string" ? msg.toolName : undefined,
            text,
            isError: msg.isError === true,
          },
        ];
      } else if (text) {
        result.push({ id: key, role: "tool", text });
      }
    }
  }

  return result;
}
export function reconcileHistory(current: ChatMessage[], history: ChatMessage[]): ChatMessage[] {
  const unmatchedHistoryUsers = history.filter((message) => message.role === "user");
  const pending = current.filter((message) => {
    if (message.role !== "user" || message.id.startsWith("history-")) return false;
    const match = unmatchedHistoryUsers.findIndex(
      (candidate) =>
        candidate.text === message.text &&
        Boolean(candidate.images?.length) === Boolean(message.images?.length),
    );
    if (match < 0) return true;
    unmatchedHistoryUsers.splice(match, 1);
    return false;
  });
  return [...history, ...pending];
}

function extractText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .flatMap((part) =>
      typeof part === "object" &&
      part !== null &&
      typeof (part as Record<string, unknown>).text === "string"
        ? [(part as Record<string, unknown>).text as string]
        : [],
    )
    .join("");
}

function extractImages(content: unknown): string[] {
  if (!Array.isArray(content)) return [];
  return content.flatMap((part) => {
    if (typeof part !== "object" || part === null) return [];
    const value = part as Record<string, unknown>;
    if (value.type !== "image") return [];
    const data = typeof value.data === "string" ? value.data : "";
    const mimeType = typeof value.mimeType === "string" ? value.mimeType : "image/jpeg";
    return data ? [`data:${mimeType};base64,${data}`] : [];
  });
}
