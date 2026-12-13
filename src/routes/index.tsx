import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState } from "react";
import { askSava } from "@/lib/sava.functions";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "SAVA — AI assistant" },
      { name: "description", content: "Chat with SAVA, an AI assistant that remembers your conversation." },
      { property: "og:title", content: "SAVA — AI assistant" },
      { property: "og:description", content: "Chat with SAVA, an AI assistant that remembers your conversation." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

type Msg = { role: "user" | "assistant"; content: string };
const STORAGE_KEY = "sava-chat-history";
const MEMORY = 10;

function Index() {
  const ask = useServerFn(askSava);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) setMessages(JSON.parse(saved) as Msg[]);
    } catch {}
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, busy]);

  const save = (list: Msg[]) => {
    const trimmed = list.slice(-MEMORY);
    setMessages(trimmed);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
    return trimmed;
  };

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = input.trim();
    if (!text || busy) return;
    setInput("");
    setError(null);
    const history = save([...messages, { role: "user", content: text }]);
    setBusy(true);
    try {
      const r = await ask({ data: { messages: history } });
      if (r.error) setError(r.error);
      else save([...history, { role: "assistant", content: r.reply }]);
    } catch {
      setError("SAVA couldn't reply right now. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const clear = () => {
    localStorage.removeItem(STORAGE_KEY);
    setMessages([]);
  };

  return (
    <main className="mx-auto flex h-screen max-w-2xl flex-col px-4 py-6">
      <header className="mb-4 flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">SAVA</h1>
        <button onClick={clear} className="text-sm text-muted-foreground hover:text-foreground">
          Clear chat
        </button>
      </header>
      <section className="flex-1 space-y-3 overflow-y-auto rounded-xl border bg-card p-4">
        {messages.length === 0 && (
          <p className="text-center text-sm text-muted-foreground">Say hello to SAVA.</p>
        )}
        {messages.map((m, i) => (
          <div key={i} className={m.role === "user" ? "flex justify-end" : "flex justify-start"}>
            <div
              className={
                "max-w-[80%] whitespace-pre-wrap rounded-2xl px-4 py-2 text-sm " +
                (m.role === "user" ? "bg-primary text-primary-foreground" : "bg-muted text-foreground")
              }
            >
              {m.content}
            </div>
          </div>
        ))}
        {busy && <p className="text-sm text-muted-foreground">SAVA is thinking…</p>}
        <div ref={endRef} />
      </section>
      {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
      <form onSubmit={send} className="mt-4 flex gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Message SAVA…"
          aria-label="Message SAVA"
          className="flex-1 rounded-lg border bg-background px-4 py-2 text-sm outline-hidden focus:ring-3 focus:ring-ring"
        />
        <button
          disabled={busy || !input.trim()}
          className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
        >
          Send
        </button>
      </form>
    </main>
  );
}
