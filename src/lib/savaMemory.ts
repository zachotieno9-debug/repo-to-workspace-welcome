export const SAVA_MEMORY_LIMIT = 10;
const SAVA_STORAGE_PREFIX = "success-allies:sava-chat:";

export interface SavaMemoryMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  timestamp: string;
}

function storageKey(uid: string): string {
  return `${SAVA_STORAGE_PREFIX}${uid}`;
}

function isMemoryMessage(value: unknown): value is SavaMemoryMessage {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item["id"] === "string" &&
    (item["role"] === "user" || item["role"] === "assistant") &&
    typeof item["text"] === "string" &&
    typeof item["timestamp"] === "string"
  );
}

export function trimSavaMemory<T>(messages: T[]): T[] {
  return messages.slice(-SAVA_MEMORY_LIMIT);
}

export function readSavaMemory(uid: string): SavaMemoryMessage[] {
  if (typeof window === "undefined" || !uid) return [];
  try {
    const raw = window.localStorage.getItem(storageKey(uid));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return trimSavaMemory(parsed.filter(isMemoryMessage));
  } catch {
    return [];
  }
}

export function writeSavaMemory(uid: string, messages: SavaMemoryMessage[]): void {
  if (typeof window === "undefined" || !uid) return;
  try {
    const safeMessages = trimSavaMemory(messages).map((message) => ({
      id: message.id,
      role: message.role,
      text: message.text,
      timestamp: message.timestamp,
    }));
    window.localStorage.setItem(storageKey(uid), JSON.stringify(safeMessages));
  } catch {
    // Chat still works when private browsing blocks local storage.
  }
}

export function clearSavaMemory(uid: string): void {
  if (typeof window === "undefined" || !uid) return;
  try {
    window.localStorage.removeItem(storageKey(uid));
  } catch {
    // The in-memory conversation is cleared even if storage is unavailable.
  }
}
