import "server-only";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { hostOf, httpsLink, keyTokens, numbersIn } from "@/engines/posts/text";
import type { Source } from "@/engines/posts/types";

/** A web page this server opened. `published` is what the page itself declares, when it does. */
export type Page = Source & { text: string; published: string };

/** Anyone can write anything there, so these never count as a source. */
const OPEN_TO_ALL = /(^|\.)(youtube|youtu|facebook|instagram|reddit|quora|x|twitter|linkedin|pinterest|tumblr|tiktok|threads|answers|brainly|scribd|slideshare)\.(org|com|be|net|in|co\.\w+)$/;
export const usable = (url: string) => !OPEN_TO_ALL.test(hostOf(url)) && !/\.(pdf|jpe?g|png|gif|mp4|zip|docx?|xlsx?)($|\?)/i.test(url);

const isPrivate = (ip: string) => /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])|192\.0\.0|198\.1[89]|22[4-9]|2[3-5]\d)\./.test(ip) || (ip.includes(":") && !/^[23]/.test(ip));
/** Only public addresses, so a link can never point this server at its own network. */
async function isPublic(host: string) {
  if (isIP(host.replace(/^\[|\]$/g, ""))) return false;
  const found = await lookup(host, { all: true }).catch(() => []);
  return found.length > 0 && found.every((a) => !isPrivate(a.address));
}

const ENTITIES: Record<string, string> = { amp: "&", lt: " ", gt: " ", quot: "'", apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", ldquo: "'", rdquo: "'", hellip: "…", deg: "°", eacute: "é", pound: "£", euro: "€" };
const decode = (s: string) => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (_, e: string) => {
  if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? " ";
  const c = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : " ";
});
const cut = (html: string, tags: string) => html.replace(new RegExp(`<(${tags})\\b[^>]*>[\\s\\S]*?</\\1>`, "gi"), " ");

/** The readable text of a page, one paragraph per line. */
export function readable(html: string) {
  let body = cut(html.replace(/<!--[\s\S]*?-->/g, " ").replace(/\sdata-[\w-]+=(?:"[^"]*"|'[^']*')/g, ""), "script|style|noscript|svg|template|iframe|head");
  const main = body.match(/<(article|main)\b[^>]*>[\s\S]*<\/\1>/i)?.[0];
  if (main && main.length > 2500) body = main;
  return decode(cut(body, "nav|header|footer|aside|form|button|select|figcaption")
    .replace(/<sup\b[^>]*>[\s\S]*?<\/sup>/gi, "")
    .replace(/<\/?(p|div|li|ul|ol|h\d|br|tr|td|th|section|article|table|blockquote|dd|dt)\b[^>]*>/gi, "\n").replace(/<[^>]+>/g, ""))
    .replace(/[<>]/g, " ").split("\n").map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l.length > 3 && !/\b(cookies?|subscribe|newsletter|sign up|log ?in|advertisement|all rights reserved|privacy policy|also read|read more)\b/i.test(l.length < 200 ? l : "")).join("\n");
}

const MOST = 1_500_000;
async function download(url: string, signal: AbortSignal): Promise<{ url: string; html: string } | null> {
  for (let hop = 0; hop < 4; hop++) {
    const safe = httpsLink(url);
    if (!safe || new URL(safe).port || !(await isPublic(new URL(safe).hostname))) return null;
    const res = await fetch(safe, { redirect: "manual", signal, cache: "no-store", headers: { "User-Agent": "Mozilla/5.0 (compatible; DailyIdeasTool/1.0)", Accept: "text/html", "Accept-Language": "en" } });
    const to = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && to) { url = new URL(to, safe).href; continue; }
    if (!res.ok || !res.body || !/text\/html|xhtml/.test(res.headers.get("content-type") ?? "")) return null;
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) { chunks.push(chunk); if ((size += chunk.length) > MOST) break; }
    return { url: safe, html: Buffer.concat(chunks).toString("utf8") };
  }
  return null;
}

/** Opens the pages side by side. Pages that refuse, fail or say too little are left out. */
export async function openPages(links: Source[], signal?: AbortSignal): Promise<Page[]> {
  const limit = AbortSignal.any([AbortSignal.timeout(8_000), ...(signal ? [signal] : [])]);
  const opened = await Promise.all(links.map(async (link): Promise<Page | null> => {
    try {
      const got = await download(link.url, limit);
      if (!got) return null;
      const text = readable(got.html).slice(0, 60_000);
      if (text.length < 300) return null;
      const published = got.html.match(/(?:article:published_time|datePublished|"publishdate"|name="date")["'\s:=]*(?:content=)?["']+(\d{4}-\d\d-\d\d)/i)?.[1] ?? "";
      const title = decode(got.html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/[<>\s]+/g, " ").trim() || link.title;
      return { url: got.url, title: title.slice(0, 140), text, published };
    } catch {
      return null;
    }
  }));
  return opened.filter((p): p is Page => p !== null);
}

/** The parts of a page that say most about the subject, in reading order. */
export function passage(page: Page, about: string, size = 450, parts = 2) {
  const want = keyTokens(about), pieces = page.text.split(/\n|(?<=[.!?])\s+(?=\p{Lu})/u).filter((s) => s.length > 25), windows: { at: number; end: number; text: string; score: number }[] = [];
  for (let at = 0; at < pieces.length; at++) {
    let end = at, text = pieces[at];
    while (end + 1 < pieces.length && text.length + pieces[end + 1].length < size) text += ` ${pieces[++end]}`;
    const have = keyTokens(text);
    windows.push({ at, end, text: text.slice(0, size * 1.4), score: [...want].filter((w) => have.has(w)).length + Math.min(3, numbersIn(text).length) * 0.4 - at / pieces.length });
  }
  const chosen: typeof windows = [];
  for (const w of windows.sort((a, b) => b.score - a.score)) if (chosen.length < parts && chosen.every((c) => w.at > c.end || w.end < c.at)) chosen.push(w);
  return chosen.sort((a, b) => a.at - b.at).map((w) => w.text).join(" … ");
}
