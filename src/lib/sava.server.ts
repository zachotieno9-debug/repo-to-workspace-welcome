import { createRemoteJWKSet, jwtVerify } from "jose";

const FIREBASE_PROJECT_ID = "success-allies-2026-za";
const GROQ_MODEL = "openai/gpt-oss-120b";

type GroqMessage = { role: "system" | "user" | "assistant"; content: string };

export async function verifySavaCaller(
  authorization: string | undefined,
  expectedUid: string,
): Promise<void> {
  const token = authorization?.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  if (!token) throw new Error("UNAUTHORIZED");

  try {
    const googleKeys = createRemoteJWKSet(
      new URL("https://www.googleapis.com/robot/v1/metadata/jwk/securetoken@system.gserviceaccount.com"),
    );
    const { payload } = await jwtVerify(token, googleKeys, {
      issuer: [
        `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`,
        `https://securetoken.google.com/${FIREBASE_PROJECT_ID}/`,
      ],
      audience: FIREBASE_PROJECT_ID,
    });
    if (payload.sub !== expectedUid) throw new Error("UNAUTHORIZED");
  } catch {
    throw new Error("UNAUTHORIZED");
  }
}

export async function callSavaGroq(messages: GroqMessage[], maxTokens: number): Promise<string> {
  const apiKey = process.env["GROQ_API_KEY"];
  if (!apiKey) throw new Error("GROQ_NOT_CONFIGURED");

  const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: GROQ_MODEL,
      messages,
      temperature: 0.4,
      max_tokens: maxTokens,
    }),
  });

  if (!response.ok) {
    console.error("Groq request failed with status", response.status);
    throw new Error("GROQ_UNAVAILABLE");
  }

  const json = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const reply = json.choices?.[0]?.message?.content?.trim() ?? "";
  if (!reply) throw new Error("GROQ_EMPTY_RESPONSE");
  return reply;
}
