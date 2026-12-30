export const TWEET_LIMIT = 280;

/** The server refused because nobody is signed in. */
export class SignInNeeded extends Error {}

/** Posts JSON to one of this site's own private routes. */
export async function post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal, cache: "no-store" });
  const data = await res.json().catch(() => null);
  if (res.status === 401) throw new SignInNeeded(data?.error ?? "Sign in to use this.");
  if (!res.ok) throw Object.assign(new Error(data?.error ?? `Request failed (HTTP ${res.status}).`), { retryAfter: data?.retryAfter as number | undefined, used: data?.used });
  return data as T;
}

export const generateTweet = async (source: string, signal?: AbortSignal) => (await post<{ tweet: string }>("/api/tweet", { source }, signal)).tweet;
