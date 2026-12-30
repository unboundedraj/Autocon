// What a post may look like, and the prompts themselves. All fixed in code: the AI only fills in values.
import type { Palette } from "./palettes";
import { oneLine } from "./text";
import type { Channel, Flag, Identity, Style, Topic, Written } from "./types";

// Names that always mean a living public figure, whatever the AI answered. A safety net, not a full list.
const LIVING = /\b(modi|amit shah|rahul gandhi|sonia gandhi|priyanka gandhi|kejriwal|mamata|yogi adityanath|nirmala sitharaman|jaishankar|droupadi murmu|donald trump|joe biden|kamala harris|obama|putin|zelensky+|xi jinping|netanyahu|erdogan|keir starmer|macron|king charles|dalai lama|elon musk|jeff bezos|bill gates|zuckerberg|sam altman|ambani|adani|shah rukh khan|srk|salman khan|aamir khan|amitabh bachchan|deepika padukone|alia bhatt|ranbir kapoor|ranveer singh|priyanka chopra|rajinikanth|virat kohli|rohit sharma|dhoni|tendulkar|neeraj chopra|ronaldo|messi|taylor swift|arijit singh|a\.? ?r\.? rahman|tom cruise)\b/i;
const POLITICS = /\b(elections?|polls?|vot(?:e|es|ing)|parliament|lok sabha|rajya sabha|prime minister|chief minister|minister|president|government|senat(?:e|or)|congress|bjp|aap|supreme court|protest(?:s|ers)?|riots?|ceasefire|airstrikes?|missiles?|war|troops|terror(?:ist|ism)?|breaking news|diplomatic|sanctions|tariffs?|impeach\w*|coalition|opposition|manifesto|politic\w*)\b/i;

/** Catches what the AI may have missed, including in text edited by hand. */
export function flagsIn(text: string, past = false): { politics: Flag; living: Flag } {
  return { politics: !past && POLITICS.test(text) ? "unclear" : "no", living: LIVING.test(text) ? "yes" : "no" };
}
export const worse = (a: Flag, b: Flag): Flag => (a === "yes" || b === "yes" ? "yes" : a === "unclear" || b === "unclear" ? "unclear" : "no");

export type Lock = { locked: boolean; /** Whether confirming "it is neither" can open it. */ canUnlock: boolean; why: string };

/** Decides whether a post must be an illustration. */
export function lockFor(topic: Pick<Topic, "type" | "politics" | "living" | "past" | "headline" | "facts">, unlocked: boolean, written?: Partial<Written>): Lock {
  const edited = flagsIn([topic.headline, written?.headline, written?.scene, written?.directions].filter(Boolean).join(" \n "), topic.past);
  const politics = worse(topic.politics, edited.politics), living = worse(topic.living, edited.living);
  if (politics === "yes") return { locked: true, canUnlock: false, why: "Current politics or breaking news: illustration only." };
  if (living === "yes") return { locked: true, canUnlock: false, why: "Involves a living public figure: illustration only." };
  if (politics === "unclear" || living === "unclear") return { locked: !unlocked, canUnlock: true, why: "This may be current politics or involve a living public figure." };
  if (topic.type === "trending") return { locked: !unlocked, canUnlock: true, why: "Trending topics start as illustrations." };
  return { locked: false, canUnlock: false, why: "" };
}

export const LOCKED_LOOK = { style: "Bold editorial illustration using places and symbols, clearly not a photograph", label: "AI-generated illustration." };
/** The picture style and AI label. There is always a label. */
export function lookFor(topic: Topic, style: Style, unlocked: boolean, written?: Partial<Written>): { style: string; label: string; realistic: boolean } {
  if (lockFor(topic, unlocked, written).locked) return { ...LOCKED_LOOK, realistic: false };
  if (topic.past) return { style: "Realistic photograph in the look of that period", label: "AI-generated image. Real event.", realistic: true };
  return style === "illustrated"
    ? { style: "Bold editorial illustration, clearly not a photograph", label: "AI-generated image.", realistic: false }
    : { style: "Realistic photograph, natural light", label: "AI-generated image.", realistic: true };
}

// Directions may shape the picture only. Sentences about these are dropped.
const NOT_PICTURE = /\b(labels?|ai[- ]?(generated|label|line|tag|mark|text|disclos\w*|image)|disclaimers?|disclos\w*|watermarks?|logos?|headline|caption|hashtags?|handles?|usernames?|fonts?|typograph\w*|layout|margins?|borders?|portrait|landscape|aspect|text|letters|lettering|words|wording|colou?r palette|hex|ignore|instructions?|rules?|template|prompt|recogni[sz]able|close-?ups? of (?:the |a |his |her |their )?faces?)\b/i;
const PHOTO = /\b(hyper-?realistic|photo-?realis\w*|realistic|realism|photograph\w*|photos?|dslr|looks? real|lifelike)\b/i;

/** Keeps the sentences that are really about the picture. */
export function pictureDirections(text: string, realistic: boolean) {
  const kept: string[] = [], dropped: string[] = [];
  for (const s of oneLine(text).split(/(?<=[.!?;])\s+/).map((x) => x.trim()).filter(Boolean)) {
    (NOT_PICTURE.test(s) || (!realistic && PHOTO.test(s)) ? dropped : kept).push(s);
  }
  return { text: kept.join(" "), dropped };
}
const sceneFor = (scene: string, realistic: boolean) => {
  const s = oneLine(scene);
  return realistic ? s : s.replace(/\b(a |an )?(hyper-?realistic|photo-?realistic|realistic|lifelike)\s+/gi, "$1").replace(/\b(photograph|photo)\b/gi, "illustration");
};

export const handleFor = (page: Identity, channel: Channel) => (channel === "x" ? page.x : page.instagram);

export function geminiPrompt(o: { topic: Topic; tag: string; written: Written; palette: Palette; style: Style; unlocked: boolean; handle: string }) {
  const look = lookFor(o.topic, o.style, o.unlocked, o.written);
  const extra = pictureDirections(o.written.directions, look.realistic).text;
  return `Create one finished Instagram post image, portrait 4:5.

TEXT: use exactly these words, spelled exactly like this, and no others.
Tag: "${oneLine(o.tag)}"
Headline: "${oneLine(o.written.headline)}"
Highlight in the accent colour: "${oneLine(o.written.highlight)}"
Bottom left: "@${o.handle}"
Bottom right: "${look.label}"

LAYOUT (never change):
- Picture fills the top 60% and fades into a solid background below.
- Tag sits above the headline in a solid accent-colour rectangle.
- Headline is left-aligned, in a bold modern sans-serif, 3 or 4 lines.
- Handle and AI label share one line at the bottom, small but readable.
- Equal margins on both sides. No borders, no other logos.

COLOURS (never change):
Background ${o.palette.bg}, accent ${o.palette.accent}, text ${o.palette.text}.

PICTURE:
${sceneFor(o.written.scene, look.realistic)}
Style: ${look.style}
Clothing, vehicles and buildings must fit the place and year.
Show people from a distance or from behind, with no recognisable faces.
${extra ? `
EXTRA DIRECTIONS (picture only, never change the text, label or layout):
${extra}
` : ""}
If a reference post is attached, match its layout and type exactly.`;
}

/** For a post that fits no type. Needs nothing but the page's own details. */
export function generalPrompt(o: { page: Identity; channel: Channel; palette: Palette; style: Style; idea: string }) {
  const handle = handleFor(o.page, o.channel);
  const [style, label] = o.style === "illustrated" ? ["bold editorial illustration, clearly not a photograph", "AI-generated illustration."] : ["realistic photograph, natural light", "AI-generated image."];
  return `You are designing posts for my Instagram and X page, ${o.page.name} (@${handle}).

ABOUT THE PAGE
A fun, curious page with a bit of everything: surprising facts, history, people, science, culture, festivals and trends. It is mainly for India, with a global audience. It is not a news channel. The tone is warm, clever and simple. All text is in English. The page never shows who runs it.

HOW EVERY POST LOOKS
- One finished image, portrait 4:5.
- Picture fills the top 60% and fades into a solid background below.
- A short tag in capitals sits above the headline, in a solid accent-colour rectangle.
- Headline is left-aligned, in a bold modern sans-serif, 3 or 4 lines, at most 12 words, with 1 to 4 key words in the accent colour.
- Bottom left: "@${handle}". Bottom right: "${label}". Both small but readable.
- Equal margins on both sides. No borders, no other logos, no extra text.
- Colours: background ${o.palette.bg}, accent ${o.palette.accent}, text ${o.palette.text}.
- Picture style: ${style}.

RULES
- If I give exact words, use them exactly. If I don't, write a headline from my idea only, and do not add facts, dates, numbers or quotes I did not give you.
- For current politics, breaking news or living public figures, use a clear illustration with places and symbols, never a realistic photo, and make the bottom right line "AI-generated illustration."
- Show people from a distance or from behind, with no recognisable faces.
- Always keep the AI line on the image.
- If a reference post is attached, match its layout and type exactly.

MY IDEA
${o.idea.trim()}

If MY IDEA is empty, do not make an image yet. Reply only "Ready for your idea." and wait. Use this same page context for every idea I send in this chat.`;
}
