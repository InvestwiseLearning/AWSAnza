import { FormEvent, useEffect, useRef, useState } from "react";

type Role = "user" | "assistant";

type ChatMessage = {
  id: string;
  role: Role;
  content: string;
};

const API_URL =
  import.meta.env.VITE_API_URL || "http://127.0.0.1:3000/chat";

const suggestions = [
  "What student groups should the schedule prioritize?",
  "Which majors should we use for the MVP and why?",
  "Summarize the Spring 2025 modality data.",
  "What data is still missing to count students by major?",
];

const initialMessage: ChatMessage = {
  id: crypto.randomUUID(),
  role: "assistant",
  content:
    "Ask me about De Anza enrollment, program priorities, scheduling conflicts, modalities, or missing data needed for the prototype.",
};

export default function App() {
  const [messages, setMessages] = useState<ChatMessage[]>([initialMessage]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  const sendMessage = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || loading) return;

    const userMessage: ChatMessage = {
      id: crypto.randomUUID(),
      role: "user",
      content: trimmed,
    };

    const nextMessages = [...messages, userMessage];
    setMessages(nextMessages);
    setInput("");
    setError("");
    setLoading(true);

    try {
      // Strip any synthetic pre-conversation messages (e.g. the welcome prompt)
      // by finding the first real user turn and slicing from there.
      const firstUserIndex = nextMessages.findIndex((m) => m.role === "user");
      const apiMessages = nextMessages
        .slice(firstUserIndex)
        .map(({ role, content }) => ({ role, content }));

      const response = await fetch(API_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ messages: apiMessages }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || `Request failed with ${response.status}`);
      }

      setMessages((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content: data.answer,
        },
      ]);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "The chatbot request failed.",
      );
    } finally {
      setLoading(false);
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void sendMessage(input);
  };

  const resetChat = () => {
    setMessages([{ ...initialMessage, id: crypto.randomUUID() }]);
    setError("");
    setInput("");
  };

  return (
    <main className="page-shell">
      <section className="chat-card" aria-label="De Anza scheduling chatbot">
        <header className="chat-header">
          <div>
            <p className="eyebrow">Student-Centered Scheduling</p>
            <h1>De Anza Planning Assistant</h1>
            <p className="subtitle">
              React + API Gateway + Lambda + Amazon Bedrock
            </p>
          </div>
          <button className="secondary-button" type="button" onClick={resetChat}>
            New chat
          </button>
        </header>

        <div className="suggestion-row" aria-label="Suggested questions">
          {suggestions.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              className="suggestion-chip"
              onClick={() => void sendMessage(suggestion)}
              disabled={loading}
            >
              {suggestion}
            </button>
          ))}
        </div>

        <div className="message-list" aria-live="polite">
          {messages.map((message) => (
            <article key={message.id} className={`message ${message.role}`}>
              <span className="message-role">
                {message.role === "user" ? "You" : "Assistant"}
              </span>
              <p>{message.content}</p>
            </article>
          ))}

          {loading && (
            <article className="message assistant loading-message">
              <span className="message-role">Assistant</span>
              <p>Analyzing the De Anza project data…</p>
            </article>
          )}
          <div ref={endRef} />
        </div>

        {error && <div className="error-banner">{error}</div>}

        <form className="composer" onSubmit={onSubmit}>
          <label className="sr-only" htmlFor="message">
            Message
          </label>
          <textarea
            id="message"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void sendMessage(input);
              }
            }}
            placeholder="Ask about majors, demographics, modalities, or scheduling priorities…"
            rows={3}
            maxLength={6000}
            disabled={loading}
          />
          <button className="primary-button" type="submit" disabled={loading || !input.trim()}>
            {loading ? "Sending…" : "Send"}
          </button>
        </form>
      </section>
    </main>
  );
}
