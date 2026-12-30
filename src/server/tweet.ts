import "server-only";
import { TWEET_LIMIT } from "@/api/tweet";
import { grok, grokThenGroq } from "./ai";
import { chat } from "./groq";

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
  const system = [
    "You write tweets for an educational and creator brand.",
    "You receive a sentence or a definition. Turn it into ONE tweet that explains or riffs on it accurately.",
    `Hard limit: ${TWEET_LIMIT - 20} characters including spaces, emojis and hashtags.`,
    "Rules: plain text only, no markdown, no asterisks, no surrounding quotes.",
    "Open with a hook, keep the meaning faithful to the source, use at most 2 relevant emojis and at most 2 hashtags.",
    "Reply with the tweet text only.",
  ].join(" "), user = source.trim();
  const { content } = await grokThenGroq<{ content: string }>(
    () => grok({ system, user, max: 1024 }, signal),
    () => chat([{ role: "system", content: system }, { role: "user", content: user }], { timeout: 30_000 }, signal),
    signal,
  );
  return cleanTweet(content);
}
