import { storage } from "./storage";

const RELAY_HISTORY_KEY = "lay.relayHistory";
const MAX_HISTORY = 10;

export function loadRelayHistory(): string[] {
  const raw = storage.getString(RELAY_HISTORY_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .slice(0, MAX_HISTORY);
    }
    return [];
  } catch {
    return [];
  }
}

export function addRelayHistory(url: string): string[] {
  const trimmed = url.trim();
  if (!trimmed) return loadRelayHistory();
  const next = [trimmed, ...loadRelayHistory().filter((item) => item !== trimmed)].slice(0, MAX_HISTORY);
  storage.set(RELAY_HISTORY_KEY, JSON.stringify(next));
  return next;
}

export function clearRelayHistory() {
  storage.remove(RELAY_HISTORY_KEY);
}
