// Plain text helpers used on both sides.

/** One line, no double quotes: safe inside the fixed prompt. */
export const oneLine = (s: string) => s.replace(/["“”„‟″«»]/g, "").replace(/\s+/g, " ").trim();

export const words = (s: string) => s.trim().split(/\s+/).filter(Boolean);

/** Length as X counts it: links are 23, emoji and most non-Latin characters are 2. */
export function tweetLength(s: string) {
  const text = s.replace(/https?:\/\/\S+/g, "x".repeat(23));
  let n = 0;
  for (const { segment } of new Intl.Segmenter("en", { granularity: "grapheme" }).segment(text)) {
    const c = segment.codePointAt(0)!;
    n += /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(segment) ? 2 : (c <= 0x10ff || (c >= 0x2000 && c <= 0x200d) || (c >= 0x2010 && c <= 0x201f) || (c >= 0x2032 && c <= 0x2037) ? 1 : 2) * [...segment].length;
  }
  return n;
}

export const hashtags = (s: string) => s.match(/#[\p{L}\p{N}_]+/gu) ?? [];

const plain = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[’']/g, "").replace(/(\d),(?=\d)/g, "$1");
const wordList = (s: string) => plain(s).match(/[\p{L}\p{N}]+/gu) ?? [];

/** True when the phrase is in the headline as whole words, in order. */
export function appearsIn(phrase: string, headline: string) {
  const p = wordList(phrase);
  return p.length > 0 && ` ${wordList(headline).join(" ")} `.includes(` ${p.join(" ")} `);
}

const COMMON = new Set("a an the of in on at to for from by with and or but is are was were be been it its this that as into than then over under after before about first only did you know world india indian day year years today has have had one new who what when where how why which their his her they he she more most not no can could".split(" "));
export const keyTokens = (s: string) => new Set(wordList(s).filter((w) => w.length > 1 && !COMMON.has(w)).map((w) => (w.length > 4 ? w.replace(/(ies|es|s|ed|ing)$/, "") : w)));

/** Figures in a text, written the same way: "1,507 m" and "1507th" both give 1507. */
export const numbersIn = (s: string) => [...new Set(plain(s).match(/\d+(?:\.\d+)?/g) ?? [])];

/**
 * Whether a source passage is really about what a headline says: enough of its words, every figure,
 * and nearly all of its names must be there.
 */
export function backs(passage: string, headline: string) {
  const have = keyTokens(passage), want = [...keyTokens(headline)];
  const share = want.filter((w) => have.has(w)).length / Math.max(1, want.length);
  const names = [...keyTokens((headline.match(/(?<=\S\s+)\p{Lu}[\p{L}\p{N}'’.-]*/gu) ?? []).join(" "))];
  const figures = new Set(numbersIn(passage));
  return share >= 0.4 && names.filter((w) => have.has(w)).length >= names.length * 0.75 && numbersIn(headline).every((n) => figures.has(n));
}

type Named = { headline: string; subject?: string };
/** The same story, even in different words. */
export function sameStory(a: Named, b: Named) {
  const near = (x: Set<string>, y: Set<string>, share: number, least: number) => {
    const both = [...x].filter((w) => y.has(w)).length;
    return both >= least && both / Math.min(x.size, y.size) >= share;
  };
  const ha = keyTokens(a.headline), hb = keyTokens(b.headline);
  if (near(ha, hb, 0.6, 2)) return true;
  const number = numbersIn(a.headline).some((n) => n.length > 2 && hb.has(n));
  if (number && [...ha].filter((w) => hb.has(w)).length >= 3) return true;
  if (!a.subject || !b.subject) return false;
  const sa = keyTokens(a.subject), sb = keyTokens(b.subject);
  return near(sa, sb, 0.75, Math.min(2, sa.size, sb.size) || 1) && [...ha].some((w) => hb.has(w));
}

/** Only ordinary https links are ever shown. */
export function httpsLink(url: unknown): string | null {
  try {
    const u = new URL(String(url));
    return u.protocol === "https:" && !u.username && u.hostname.includes(".") ? u.href : null;
  } catch {
    return null;
  }
}
export const hostOf = (url: string) => new URL(url).hostname.replace(/^(www|m|amp|en)\./, "");
