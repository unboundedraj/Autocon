import "server-only";
import { httpsLink } from "@/engines/posts/text";
import { AiError, count } from "./ai-error";
import { env } from "./env";

// Grok (xAI) Responses API: https://docs.grok.com. Runs on the server only: the key never reaches the browser.
const ENDPOINT = "https://api.grok.com/v1/responses";

export type Ask = {
  system: string;
  user: string;
  max: number;
  temperature?: number;
  timeout?: number;
  /** Answer in this JSON shape. */
  format?: { name: string; schema: object };
  /** Search the web first. */
  search?: boolean;
};

type Item = { type?: string; action?: { query?: string; url?: string; sources?: { url?: string }[] }; content?: { type?: string; text?: string; annotations?: { type?: string; url?: string }[] }[] };

/** After a refused key, an empty balance or a timeout, Grok is left alone for a while, so each request does not wait on it. */
let restUntil = 0;
export const grokReady = () => Boolean(env.grokKey()) && Date.now() >= restUntil;

export async function grok(o: Ask, signal?: AbortSignal): Promise<{ content: string; links: string[] }> {
  const model = env.grokModel(), timeout = AbortSignal.timeout(o.timeout ?? 25_000);
  let res: Response, data;
  try {
    res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.grokKey()}` },
      body: JSON.stringify({
        model, store: false, temperature: o.temperature ?? 0.8, max_output_tokens: o.max,
        input: [{ role: "system", content: o.system }, { role: "user", content: o.user }],
        // These models think at length unless told otherwise.
        ...(/^grok-(4\.[3-9]|[5-9])/.test(model) ? { reasoning: { effort: "low" } } : {}),
        ...(o.format ? { text: { format: { type: "json_schema", name: o.format.name, schema: o.format.schema, strict: true } } } : {}),
        // Without inline citations, the answer lists every source the search really met.
        ...(o.search ? { tools: [{ type: "web_search" }], include: ["no_inline_citations"], max_turns: 3 } : {}),
      }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      cache: "no-store",
    });
    data = await res.json().catch(() => null);
  } catch {
    // Waiting for it again in the same request could run past the server's time limit.
    if (!signal?.aborted) restUntil = Date.now() + 60_000;
    throw new AiError(timeout.aborted ? "Grok took too long to answer." : "Could not reach Grok.", 504);
  }
  count("grok", (Number(data?.usage?.cost_in_usd_ticks) || 0) / 1e10);
  if (!res.ok) {
    const refused = [401, 402, 403].includes(res.status) || /api key|credit|spending|billing/i.test(String(data?.error?.message ?? data?.error ?? ""));
    if (refused) restUntil = Date.now() + 5 * 60_000;
    else if (res.status === 429) restUntil = Date.now() + 30_000;
    throw new AiError(refused ? "Grok refused the API key, or the account has no credit." : `Grok request failed (HTTP ${res.status}).`, 502);
  }

  const output: Item[] = Array.isArray(data?.output) ? data.output : [], blocks = output.filter((i) => i.type === "message").flatMap((i) => i.content ?? []);
  const content = blocks.filter((b) => b.type === "output_text").map((b) => b.text ?? "").join("").trim();
  // Only links reported by the search tool itself, never links in the model's own words.
  const found = [
    ...blocks.flatMap((b) => (b.annotations ?? []).filter((a) => a.type === "url_citation").map((a) => a.url)),
    ...output.filter((i) => i.type === "web_search_call").flatMap((i) => [i.action?.url, ...(i.action?.sources ?? []).map((s) => s.url)]),
    ...(Array.isArray(data?.citations) ? data.citations : []),
  ];
  const links = [...new Set(found.flatMap((u) => httpsLink(u) ?? []))];
  if (!content && !links.length) throw new AiError("Grok returned an empty response.", 502);
  return { content, links };
}
