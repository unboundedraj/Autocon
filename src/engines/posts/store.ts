// The run, history and choices, kept in this browser only.
import { oneLine, sameStory } from "./text";
import { LIMITS, TYPE_IDS, type Channel, type OwnType, type Style, type Topic, type TypeId, type Written } from "./types";

const KEY = "engine-1", VERSION = 1;

export type Outcome = "posted" | "skipped" | "saved";
export type Entry = { id: string; headline: string; subject?: string; outcome: Outcome; at: string; palette?: number; general?: boolean };

export type Post = {
  comment: string;
  /** Its own palette; without one it follows the run's. */
  palette?: number;
  style: Style;
  unlocked: boolean;
  written?: Written;
  outcome?: "posted" | "skipped";
};
export type Run = {
  id: string;
  step: 1 | 2 | 3 | 4 | 5;
  date: string;
  types: TypeId[];
  keywords: string;
  own: OwnType;
  topics: Topic[];
  /** Topic ids, in the order they were ticked. */
  picked: string[];
  posts: Record<string, Post>;
  comment: string;
  palette: number;
  channel: Channel;
  /** Messages about the last search. */
  note: string;
};
export const newPost = (): Post => ({ comment: "", style: "realistic", unlocked: false });
/** What the AI services used: dollars on Grok, tokens on Groq. */
export type Used = { at: number; grok: number; groq: number };
export type Saved = { version: number; run: Run | null; history: Entry[]; prefs: { types: TypeId[]; own: OwnType; recent: number[] }; used: Used[] };

const NO_OWN: OwnType = { name: "", description: "", tag: "" };
export const emptySave = (): Saved => ({ version: VERSION, run: null, history: [], prefs: { types: ["dyk"], own: NO_OWN, recent: [] }, used: [] });

export function newRun(date: string, prefs: Saved["prefs"]): Run {
  return { id: crypto.randomUUID(), step: 1, date, types: prefs.types, keywords: "", own: prefs.own, topics: [], picked: [], posts: {}, comment: "", palette: prefs.recent[0] ?? 1, channel: "instagram", note: "" };
}

export function load(): Saved {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (!d || d.version !== VERSION) return emptySave();
    const base = emptySave();
    return { version: VERSION, run: d.run?.id && Array.isArray(d.run.topics) ? { ...newRun(d.run.date, base.prefs), ...d.run } : null, history: cleanHistory(d.history), prefs: { ...base.prefs, ...d.prefs }, used: (Array.isArray(d.used) ? d.used : []).filter((u: Used) => Number.isFinite(u?.grok) && Number.isFinite(u?.groq)) };
  } catch {
    return emptySave();
  }
}
/** False when the browser refuses, for example because its storage is full. */
export function save(data: Saved) {
  try { localStorage.setItem(KEY, JSON.stringify(data)); return true; } catch { return false; }
}

export function cleanHistory(v: unknown): Entry[] {
  return (Array.isArray(v) ? v : []).flatMap((e) => {
    const headline = oneLine(typeof e?.headline === "string" ? e.headline : "").slice(0, 300), at = Date.parse(e?.at);
    if (!headline || Number.isNaN(at) || !["posted", "skipped", "saved"].includes(e.outcome)) return [];
    return [{ id: typeof e.id === "string" ? e.id.slice(0, 80) : crypto.randomUUID(), headline, subject: typeof e.subject === "string" ? e.subject.slice(0, 80) : undefined, outcome: e.outcome as Outcome, at: new Date(at).toISOString(), palette: Number.isInteger(e.palette) ? e.palette : undefined, general: e.general === true || undefined }];
  });
}

export const exportText = (history: Entry[]) => JSON.stringify({ kind: "engine-1-history", version: VERSION, exported: new Date().toISOString(), history }, null, 2);
/** Adds an exported file to the history. The newest version of each entry wins. */
export function importHistory(text: string, into: Entry[]): { history: Entry[]; added: number } {
  let d;
  try { d = JSON.parse(text); } catch { throw new Error("That file is not a history export."); }
  if (d?.kind !== "engine-1-history" || !Array.isArray(d.history)) throw new Error("That file is not a history export.");
  if (d.version !== VERSION) throw new Error("That export was made by a different version.");
  const all = new Map(into.map((e) => [e.id, e]));
  let added = 0;
  for (const e of cleanHistory(d.history)) {
    const mine = all.get(e.id);
    if (!mine) added++;
    if (!mine || mine.at < e.at) all.set(e.id, e);
  }
  return { history: [...all.values()].sort((a, b) => b.at.localeCompare(a.at)), added };
}

/** Topics from the last 90 days that must not come back. */
export const recentTopics = (history: Entry[]) => history.filter((e) => Date.now() - Date.parse(e.at) < LIMITS.historyDays * 864e5);
export const isRepeat = (t: { headline: string; subject?: string }, others: { headline: string; subject?: string }[]) => others.some((o) => sameStory(o, t));

/** Topics asked from one search. */
const PER_SEARCH = 7;

export type Job = { types: TypeId[]; count: number; part: number };
/** Splits a search into small batches over the chosen types. */
export function planJobs(types: TypeId[], want: number, round = 0): Job[] {
  const valid = types.filter((t) => TYPE_IDS.includes(t));
  if (!valid.length || want <= 0) return [];
  const each = Object.fromEntries(valid.map((t, i) => [t, Math.floor(want / valid.length) + (i < want % valid.length ? 1 : 0)])) as Record<TypeId, number>;
  const jobs: Job[] = [];
  // Wikipedia's list is one source, so it gets its own batches.
  for (let left = each.today ?? 0, part = round; left > 0; part++) { const count = Math.min(12, left); jobs.push({ types: ["today"], count, part }); left -= count; }
  const web = valid.filter((t) => t !== "today").flatMap((t) => Array<TypeId>(each[t]).fill(t));
  for (let i = 0; i < web.length; i += PER_SEARCH) { const s = web.slice(i, i + PER_SEARCH); jobs.push({ types: [...new Set(s)], count: Math.max(2, s.length), part: round * 6 + i / PER_SEARCH }); }
  return jobs;
}
