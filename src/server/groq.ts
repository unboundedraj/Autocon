import "server-only";
import { AiError, count } from "./ai-error";
import { env } from "./env";

// Groq chat completions (OpenAI-compatible). Runs on the server only: the key never reaches the browser.
const ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
/** Longest wait for a rate limit inside one request. Anything longer goes back to the caller to wait out. */
const PATIENCE = 12;

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };
type Tool = { name?: string; arguments?: unknown; search_results?: { results?: { title?: string; url?: string }[] } | null };
export type ChatResult = { content: string; tools: Tool[] };

export async function chat(messages: ChatMessage[], options: Record<string, unknown> = {}, signal?: AbortSignal): Promise<ChatResult> {
  const key = env.groqKey();
  if (!key) throw new AiError("Missing GROQ_API_KEY. Add it to the server's environment and restart.", 503);

  const model = (options.model as string) ?? env.groqModel();
  const { timeout: limit = 50_000, patience = PATIENCE, mayBeEmpty, ...rest } = options as { timeout?: number; patience?: number; mayBeEmpty?: boolean };
  const body: Record<string, unknown> = { temperature: 0.8, max_completion_tokens: 1024, ...rest, model, messages };
  // gpt-oss models reason before answering; keep that short.
  if (model.startsWith("openai/gpt-oss")) body.reasoning_effort ??= "low";

  const maxRetries = 3;
  for (let attempt = 1; ; attempt++) {
    const timeout = AbortSignal.timeout(limit);
    let res: Response;
    try {
      res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        cache: "no-store",
      });
    } catch {
      throw new AiError(timeout.aborted ? "Groq took too long to answer." : "Could not reach Groq.", 504);
    }

    if (res.status === 429) {
      const wait = Math.ceil(Number(res.headers.get("retry-after")) || 2 * attempt);
      if (attempt < maxRetries && wait <= patience) {
        await new Promise((r) => setTimeout(r, wait * 1000));
        continue;
      }
      throw new AiError(wait > 120 ? "Groq's daily limit is used up for now." : "Groq is busy: too many requests this minute.", 429, wait);
    }

    const data = await res.json().catch(() => null);
    if (timeout.aborted) throw new AiError("Groq took too long to answer.", 504);
    if (!res.ok) throw new AiError(res.status === 401 ? "Groq refused the API key." : `Groq request failed (HTTP ${res.status}).`, 502);

    count("groq", data?.usage?.total_tokens);
    const message = data?.choices?.[0]?.message;
    const content: string = message?.content ?? "";
    if (!content.trim() && !mayBeEmpty) throw new AiError("Groq returned an empty response. Try again.", 502);
    return { content, tools: message?.executed_tools ?? [] };
  }
}
