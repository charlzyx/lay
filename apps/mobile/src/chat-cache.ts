import type { ChatMessage } from "./domain/types";
import { storage } from "./storage";

const CHAT_CACHE_PREFIX = "lay.chat.";
const MAX_CACHED_MESSAGES = 100;

export function loadChatCache(sessionId: string): ChatMessage[] {
  const raw = storage.getString(`${CHAT_CACHE_PREFIX}${sessionId}`);
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter(isChatMessage).slice(-MAX_CACHED_MESSAGES);
  } catch {
    return [];
  }
}

export function saveChatCache(sessionId: string, messages: ChatMessage[]) {
  storage.set(
    `${CHAT_CACHE_PREFIX}${sessionId}`,
    JSON.stringify(messages.slice(-MAX_CACHED_MESSAGES)),
  );
}

function isChatMessage(value: unknown): value is ChatMessage {
  if (typeof value !== "object" || value === null) return false;
  const message = value as Record<string, unknown>;
  return (
    typeof message.id === "string" &&
    typeof message.text === "string" &&
    (message.role === "user" ||
      message.role === "assistant" ||
      message.role === "tool" ||
      message.role === "system")
  );
}
