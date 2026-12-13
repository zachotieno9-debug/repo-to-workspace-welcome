import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const MessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().min(1).max(8000),
});

export const askSava = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ messages: z.array(MessageSchema).min(1).max(10) }).parse(d))
  .handler(async ({ data }) => {
    const key = process.env["GROQ_API_KEY"];
    if (!key) return { reply: "", error: "SAVA isn't connected to Groq yet." };
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "openai/gpt-oss-120b",
        messages: [
          { role: "system", content: "You are SAVA, a friendly, concise AI assistant." },
          ...data.messages,
        ],
      }),
    });
    if (!res.ok) {
      console.error("Groq error", res.status, await res.text());
      return { reply: "", error: "SAVA couldn't reply right now. Please try again." };
    }
    const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    return { reply: json.choices?.[0]?.message?.content ?? "", error: null };
  });
