import "server-only";
import { httpsLink, keyTokens, oneLine } from "@/engines/posts/text";
import type { Source } from "@/engines/posts/types";
import { UserError } from "../http";

export type Event = { text: string; year: number; background: string; sources: Source[] };
type Feed = Record<"selected" | "events", { text?: string; year?: number; pages?: { titles?: { normalized?: string }; content_urls?: { desktop?: { page?: string } }; extract?: string }[] }[] | undefined>;

const INDIA = /\b(india|indian|delhi|mumbai|bombay|calcutta|kolkata|madras|chennai|bengal|punjab|kerala|gujarat|hyderabad|bangalore|goa|mughal|maratha|gandhi|nehru|ambedkar|tagore|isro|sikh|andaman|kashmir|assam|mysore|lucknow|jaipur)\b/i;
const GRIM = /\b(massacre\w*|genocide|murder\w*|beheaded|executed|execution|bomb(?:ing|er|s)?|suicide|rape\w*|shooting|gunm[ae]n|killing|kills?|killed|terror\w*|stabb\w*|crash\w*)\b/i;

/** Wikipedia's "On this day" events for the date, the likeliest ones first. */
export async function eventsOn(date: string, keywords: string[], signal?: AbortSignal): Promise<Event[]> {
  const [, month, day] = date.split("-");
  let feed: Feed;
  try {
    const res = await fetch(`https://en.wikipedia.org/api/rest_v1/feed/onthisday/all/${month}/${day}`, {
      // Wikimedia asks for a descriptive agent. It names the kind of tool only, nothing personal.
      headers: { "User-Agent": "DailyIdeasTool/1.0 (personal, low volume) node-fetch", Accept: "application/json" },
      next: { revalidate: 86_400 },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12_000)]) : AbortSignal.timeout(12_000),
    });
    if (!res.ok) throw new Error();
    feed = await res.json();
  } catch {
    throw new UserError("Wikipedia's list for this date could not be loaded. Try again.", 502);
  }
  const dayName = new Date(`${date}T00:00:00Z`).toLocaleString("en", { month: "long", timeZone: "UTC" });
  const dayPage: Source = { url: `https://en.wikipedia.org/wiki/${dayName}_${Number(day)}`, title: `${dayName} ${Number(day)} - Wikipedia` };
  const seen = new Set<string>(), wanted = keyTokens(keywords.join(" ")), out: (Event & { rank: number })[] = [];
  const target = Number(date.slice(0, 4));
  for (const list of ["selected", "events"] as const) {
    for (const e of feed[list] ?? []) {
      const text = oneLine(e.text ?? ""), id = `${e.year} ${text.slice(0, 40)}`;
      if (!text || typeof e.year !== "number" || e.year >= target || seen.has(id) || GRIM.test(text)) continue;
      seen.add(id);
      const about = keyTokens(text);
      const pages = (e.pages ?? []).flatMap((p) => {
        const url = httpsLink(p.content_urls?.desktop?.page), extract = oneLine(p.extract ?? "");
        if (!url || !extract) return [];
        // The best article is the one about the event itself, not the country it happened in.
        const have = keyTokens(extract);
        return [{ url, title: `${p.titles?.normalized ?? "Article"} - Wikipedia`, extract, score: [...about].filter((w) => have.has(w)).length + (extract.includes(String(e.year)) ? 3 : 0) }];
      }).sort((a, b) => b.score - a.score);
      const best = pages[0]?.score >= 4 ? pages[0] : undefined, background = best?.extract.slice(0, 700) ?? "";
      const all = keyTokens(`${text} ${pages.map((p) => `${p.title} ${p.extract.slice(0, 300)}`).join(" ")}`);
      out.push({
        text: text.slice(0, 260), year: e.year, background,
        // The day's own page states the event; the article gives the background.
        sources: [...(list === "events" ? [dayPage] : []), ...(best ? [{ url: best.url, title: best.title }] : [])],
        rank: [...wanted].filter((w) => all.has(w)).length * 10 + (INDIA.test(`${text} ${background}`) ? 4 : 0) + (list === "selected" ? 3 : 0) + Math.min(pages.length, 3) / 3,
      });
    }
  }
  return out.filter((e) => e.sources.length).sort((a, b) => b.rank - a.rank);
}
