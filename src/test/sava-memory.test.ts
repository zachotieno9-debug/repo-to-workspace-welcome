import { beforeEach, describe, expect, it } from "vitest";
import {
  clearSavaMemory,
  readSavaMemory,
  SAVA_MEMORY_LIMIT,
  trimSavaMemory,
  writeSavaMemory,
  type SavaMemoryMessage,
} from "@/lib/savaMemory";

function message(index: number): SavaMemoryMessage {
  return {
    id: `message-${index}`,
    role: index % 2 === 0 ? "user" : "assistant",
    text: `Message ${index}`,
    timestamp: "08:35",
  };
}

describe("SAVA browser memory", () => {
  beforeEach(() => localStorage.clear());

  it("keeps exactly the last 10 messages in order", () => {
    const messages = Array.from({ length: 14 }, (_, index) => message(index + 1));
    expect(trimSavaMemory(messages).map((item) => item.text)).toEqual([
      "Message 5",
      "Message 6",
      "Message 7",
      "Message 8",
      "Message 9",
      "Message 10",
      "Message 11",
      "Message 12",
      "Message 13",
      "Message 14",
    ]);
  });

  it("restores only the current member's last 10 messages", () => {
    writeSavaMemory("member-a", Array.from({ length: 12 }, (_, index) => message(index + 1)));
    writeSavaMemory("member-b", [message(99)]);

    const restored = readSavaMemory("member-a");
    expect(restored).toHaveLength(SAVA_MEMORY_LIMIT);
    expect(restored[0]?.text).toBe("Message 3");
    expect(restored[9]?.text).toBe("Message 12");
    expect(readSavaMemory("member-b")[0]?.text).toBe("Message 99");
  });

  it("Clear Chat removes the saved conversation", () => {
    writeSavaMemory("member-a", [message(1), message(2)]);
    clearSavaMemory("member-a");
    expect(readSavaMemory("member-a")).toEqual([]);
  });

  it("ignores malformed stored content", () => {
    localStorage.setItem("success-allies:sava-chat:member-a", "not-json");
    expect(readSavaMemory("member-a")).toEqual([]);
  });
});
