// Groq chat-completions client (OpenAI-compatible API).
// Note: VITE_* variables are bundled into the client, so this key is visible
// to anyone who loads the site. Move the call behind a server proxy before
// deploying publicly.

const API_KEY = process.env.VITE_GROQ_API_KEY;
const MODEL = process.env.VITE_GROQ_MODEL || "openai/gpt-oss-120b";
const ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";

export const TWEET_LIMIT = 280;

type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

async function chat(messages: ChatMessage[], signal?: AbortSignal): Promise<string> {
  if (!API_KEY) {
    throw new Error("Missing VITE_GROQ_API_KEY. Add it to .env and restart the dev server.");
  }

  const body: Record<string, unknown> = {
    model: MODEL,
    messages,
    temperature: 0.8,
    max_completion_tokens: 1024,
  };
  // gpt-oss models reason before answering; keep that short for a tweet.
  if (MODEL.startsWith("openai/gpt-oss")) body.reasoning_effort = "low";

  const maxRetries = 3;
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${API_KEY}` },
      body: JSON.stringify(body),
      signal,
    });

    if (res.status === 429 && attempt < maxRetries) {
      const retryAfter = Number(res.headers.get("retry-after")) || 2 * attempt;
      await new Promise((r) => setTimeout(r, retryAfter * 1000));
      continue;
    }

    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(data?.error?.message || `Groq request failed (HTTP ${res.status}).`);
    }

    const text: string | undefined = data?.choices?.[0]?.message?.content;
    if (!text?.trim()) throw new Error("Groq returned an empty response. Try again.");
    return text;
  }
}

/** Strip markdown emphasis and wrapping quotes the model sometimes adds. */
function cleanTweet(raw: string): string {
  return raw
    .replace(/\*\*|__/g, "")
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,!?:;]|$)/g, "$1$2")
    .trim()
    .replace(/^["“'](.*)["”']$/s, "$1")
    .trim();
}

/**
 * Turn a full sentence or definition into a tweet.
 * The source text is the substance; the model rewrites it for X/Twitter.
 */
export async function generateTweet(source: string, signal?: AbortSignal): Promise<string> {
  const text = await chat(
    [
      {
        role: "system",
        content: [
          "You write tweets for an educational and creator brand.",
          "You receive a sentence or a definition. Turn it into ONE tweet that explains or riffs on it accurately.",
          `Hard limit: ${TWEET_LIMIT - 20} characters including spaces, emojis and hashtags.`,
          "Rules: plain text only, no markdown, no asterisks, no surrounding quotes.",
          "Open with a hook, keep the meaning faithful to the source, use at most 2 relevant emojis and at most 2 hashtags.",
          "Reply with the tweet text only.",
        ].join(" "),
      },
      { role: "user", content: source.trim() },
    ],
    signal,
  );
  return cleanTweet(text);
}
