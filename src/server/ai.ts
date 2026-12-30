import "server-only";
import { AiError } from "./ai-error";
import { grok, grokReady } from "./grok";
import { env } from "./env";

/** Grok answers first. If it has no key, fails, or gives an answer that cannot be used, Groq does it. */
export async function grokThenGroq<T>(viaGrok: () => Promise<T>, viaGroq: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  let first: unknown;
  if (grokReady()) {
    try {
      return await viaGrok();
    } catch (e) {
      if (signal?.aborted) throw e;
      first = e;
      console.warn("Grok failed, using Groq:", e instanceof AiError ? e.message : "unusable answer");
    }
  }
  // Without a Groq key, the reason Grok failed is the useful message.
  if (!env.groqKey()) throw first instanceof AiError ? first : new AiError(first ? "Grok gave an unusable answer. Try again." : env.grokKey() ? "Grok is resting after an error. Try again in a few minutes." : "Missing XAI_API_KEY or GROQ_API_KEY. Add one to the server's environment and restart.", 503);
  return viaGroq();
}

export { grok };
