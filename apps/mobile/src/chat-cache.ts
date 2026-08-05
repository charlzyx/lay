import AsyncStorage from "@react-native-async-storage/async-storage";
import type { ChatMessage } from "./domain/types";

const CHAT_CACHE_PREFIX = "lay.chat.";
const MAX_CACHED_MESSAGES = 100;

export async function loadChatCache(sessionId: string): Promise<ChatMessage[]> {
  try {
    const raw = await AsyncStorage.getItem(`${CHAT_CACHE_PREFIX}${sessionId}`);
    if (!raw) return [];
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter(isChatMessage).slice(-MAX_CACHED_MESSAGES);
  } catch {
    return [];
  }
}

export async function saveChatCache(sessionId: string, messages: ChatMessage[]) {
  await AsyncStorage.setItem(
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
