// Shared between the browser and the server. Nothing private belongs here.

export const POST_TYPES = [
  { id: "today", name: "What happened today?", holds: "Historical events on the date", tag: "TODAY IN HISTORY" },
  { id: "dyk", name: "Did you know", holds: "One surprising, checkable fact", tag: "DID YOU KNOW" },
  { id: "random", name: "Random facts", holds: "Odd or funny facts on any subject", tag: "RANDOM FACT" },
  { id: "festival", name: "Festivals and holidays", holds: "Festivals and observances on the date", tag: "TODAY" },
  { id: "trending", name: "Trending now", holds: "What people talk about in the last 48 hours, including politics", tag: "TRENDING" },
  { id: "people", name: "Amazing people", holds: "Remarkable true stories about people", tag: "REAL STORY" },
  { id: "science", name: "Science and nature", holds: "Space, animals, the body, inventions", tag: "SCIENCE" },
  { id: "india", name: "India special", holds: "Places, food, records and culture of India", tag: "INDIA" },
  { id: "pop", name: "Films, music and sport", holds: "Trivia and milestones", tag: "POP CULTURE" },
  { id: "myth", name: "Myth or fact", holds: "Common beliefs checked", tag: "MYTH OR FACT" },
] as const;

export type TypeId = (typeof POST_TYPES)[number]["id"] | "own";
export const TYPE_IDS: TypeId[] = [...POST_TYPES.map((t) => t.id), "own"];
export type OwnType = { name: string; description: string; tag: string };

export const typeName = (id: TypeId, own?: OwnType) => (id === "own" ? own?.name || "My own type" : POST_TYPES.find((t) => t.id === id)!.name);
export const typeTag = (id: TypeId, own?: OwnType) => (id === "own" ? (own?.tag || "FACT").toUpperCase() : POST_TYPES.find((t) => t.id === id)!.tag);

export const LIMITS = { keywords: 200, comment: 500, idea: 1000, headlineWords: 12, highlightWords: 4, hashtags: 5, tweet: 280, picks: 10, target: 24, most: 25, enough: 20, historyDays: 90 };

export type Flag = "yes" | "no" | "unclear";
export type Source = { url: string; title: string };
export type Topic = {
  id: string;
  type: TypeId;
  headline: string;
  why: string;
  /** A few words naming what it is about, used to spot repeats. */
  subject: string;
  region: "india" | "global";
  place: string;
  year: string;
  /** What the source says, in plain words. Empty until checked. */
  facts: string;
  sources: Source[];
  /** Words lifted from the source pages. */
  evidence: string;
  politics: Flag;
  living: Flag;
  /** An event from years ago, so it gets the period look. */
  past: boolean;
  /** The server's signature. Without it a topic is "Not checked" and cannot become a prompt. */
  proof: string;
};

export type Written = {
  headline: string;
  highlight: string;
  caption: string;
  tweet: string;
  scene: string;
  /** Picture directions taken from the comments. */
  directions: string;
  /** Comment hint: a kind of page to visit, and what to say there. */
  where: string;
  say: string;
};
export type Style = "realistic" | "illustrated";
export type Channel = "instagram" | "x";
export type Identity = { name: string; instagram: string; x: string };
