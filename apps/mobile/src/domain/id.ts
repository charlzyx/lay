import * as Crypto from "expo-crypto";

export function createMessageId(): string {
  try {
    return Crypto.randomUUID();
  } catch {
    return `req-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}
