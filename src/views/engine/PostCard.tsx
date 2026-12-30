"use client";

import { useState } from "react";
import { Lock, Palette as PaletteIcon, RefreshCw } from "lucide-react";
import { paletteById } from "@/engines/posts/palettes";
import { geminiPrompt, handleFor, lockFor, lookFor, pictureDirections } from "@/engines/posts/rules";
import type { Post, Run } from "@/engines/posts/store";
import { appearsIn, hashtags, numbersIn, tweetLength, words } from "@/engines/posts/text";
import { LIMITS, typeTag, type Identity, type Topic, type Written } from "@/engines/posts/types";
import { PaletteGrid, Swatch } from "./Palettes";
import { Busy, Choice, CopyButton, Notice, Sources, box, field, small } from "./ui";

export type Writing = { busy?: string; error?: string };

/** Realistic or illustrated, within the limits. */
export function StylePicker({ topic, post, onChange }: { topic: Topic; post: Post; onChange: (p: Partial<Post>) => void }) {
  const lock = lockFor(topic, post.unlocked, post.written);
  const value = lookFor(topic, post.style, post.unlocked, post.written).realistic ? "realistic" : "illustrated";
  return (
    <div className="space-y-2">
      <Choice label="Picture style" value={value} disabled={lock.locked || topic.past} onChange={(style) => onChange({ style })} options={[["realistic", "Realistic"], ["illustrated", "Illustrated"]]} />
      {!lock.locked && topic.past && <p className="text-xs text-muted">Past event: a realistic photograph in the look of that period.</p>}
      {lock.why && (
        <div className="text-xs leading-relaxed">
          <p className="flex items-start gap-1 font-semibold"><Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" /> {lock.why}</p>
          {lock.canUnlock && <label className="mt-1 flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={post.unlocked} onChange={(e) => onChange({ unlocked: e.target.checked })} /><span>I confirm this is not current politics or breaking news, and involves no living public figure.</span></label>}
        </div>
      )}
    </div>
  );
}

const FIELDS: [keyof Written, string, number][] = [["headline", "Headline", 2], ["highlight", "Highlighted words", 1], ["scene", "Picture", 3], ["directions", "Extra picture directions", 2], ["caption", "Caption", 5], ["tweet", "Tweet", 4], ["where", "Comment on this kind of page", 1], ["say", "Comment", 2]];

function warnings(w: Written, topic: Topic, realistic: boolean): Partial<Record<keyof Written, string>> {
  const known = new Set(numbersIn(`${topic.facts} ${topic.evidence} ${topic.headline} ${topic.year}`));
  const odd = (s: string) => numbersIn(s.replace(/#\S+/g, "")).filter((n) => !known.has(n));
  const figures = (s: string) => (odd(s).length ? `Not in the source: ${odd(s).join(", ")}.` : "");
  const left = pictureDirections(w.directions, realistic).dropped;
  return {
    headline: words(w.headline).length > LIMITS.headlineWords ? `${words(w.headline).length} words. The limit is ${LIMITS.headlineWords}.` : !w.headline.trim() ? "Write a headline." : figures(w.headline),
    highlight: !appearsIn(w.highlight, w.headline) ? "These words are not in the headline." : words(w.highlight).length > LIMITS.highlightWords ? `At most ${LIMITS.highlightWords} words.` : "",
    caption: hashtags(w.caption).length > LIMITS.hashtags ? `${hashtags(w.caption).length} hashtags. The limit is ${LIMITS.hashtags}.` : figures(w.caption),
    tweet: tweetLength(w.tweet) > LIMITS.tweet ? `${tweetLength(w.tweet)} characters. The limit is ${LIMITS.tweet}.` : figures(w.tweet),
    scene: w.scene.trim() ? "" : "Describe the picture.",
    directions: left.length ? `Left out of the prompt, because it is not about the picture or breaks a rule: ${left.join(" ")}` : "",
  };
}

export default function PostCard({ topic, post, run, page, recent, writing, onChange, onWrite }: { topic: Topic; post: Post; run: Run; page: Identity; recent: number[]; writing?: Writing; onChange: (p: Partial<Post>) => void; onWrite: (field?: keyof Written) => void }) {
  const [colours, setColours] = useState(false);
  const w = post.written, palette = paletteById(post.palette ?? run.palette), id = `p-${topic.id}`;
  const warn = w ? warnings(w, topic, lookFor(topic, post.style, post.unlocked, w).realistic) : {};
  const blocked = Boolean(warn.headline?.match(/limit|Write/) || warn.highlight || warn.scene);
  const prompt = w ? geminiPrompt({ topic, tag: typeTag(topic.type, run.own), written: w, palette, style: post.style, unlocked: post.unlocked, handle: handleFor(page, run.channel) }) : "";
  return (
    <li className={`${box} p-4 sm:p-5`}>
      <p className="text-xs font-bold uppercase text-muted">{typeTag(topic.type, run.own)}</p>
      <h3 className="mt-1 break-words text-t24">{w?.headline || topic.headline}</h3>
      <div className="mt-2"><Sources list={topic.sources} /></div>
      {writing?.error && <div className="mt-4"><Notice tone="danger" role="alert"><p>{writing.error}</p><button type="button" className={`${small} mt-2`} onClick={() => onWrite()}><RefreshCw aria-hidden className="size-4" /> Retry</button></Notice></div>}
      {writing?.busy === "all" && <div className="mt-4"><Busy>Writing…</Busy></div>}
      {!w && !writing?.busy && !writing?.error && <button type="button" className={`${small} mt-4`} onClick={() => onWrite()}>Write this one</button>}
      {w && (
        <div className="mt-4 grid gap-5 lg:grid-cols-2">
          <div className="min-w-0 space-y-3">
            <CopyButton big text={prompt} label="Copy prompt" disabled={blocked} />
            {blocked && <p className="text-xs font-semibold text-danger dark:text-red-400">Fix the marked fields first.</p>}
            <div className="flex flex-wrap gap-2"><CopyButton text={w.caption} label="Copy caption" /><CopyButton text={w.tweet} label="Copy tweet" /></div>
            <pre data-testid="prompt" className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-xl border-2 border-ink bg-paper p-3 font-body text-xs leading-relaxed">{prompt}</pre>
            <div className="flex flex-wrap items-center gap-2"><button type="button" className={small} aria-expanded={colours} onClick={() => setColours(!colours)}><PaletteIcon aria-hidden className="size-4" /> {palette.name} <Swatch p={palette} /></button></div>
            {colours && <PaletteGrid compact value={palette.id} recent={recent} onPick={(palette) => onChange({ palette })} />}
            <StylePicker topic={topic} post={post} onChange={onChange} />
            <div>
              <label htmlFor={`${id}-c`} className="text-sm font-bold">My comments for this topic</label>
              <textarea id={`${id}-c`} rows={2} maxLength={LIMITS.comment} value={post.comment} onChange={(e) => onChange({ comment: e.target.value })} className={`${field} mt-1`} />
              <button type="button" className={`${small} mt-1`} disabled={!!writing?.busy} onClick={() => onWrite()}><RefreshCw aria-hidden className="size-4" /> Write again with these comments</button>
            </div>
          </div>
          <div className="min-w-0 space-y-3">
            {FIELDS.map(([key, name, rows]) => (
              <div key={key}>
                <div className="flex items-end justify-between gap-2">
                  <label htmlFor={`${id}-${key}`} className="text-sm font-bold">{name}{key === "tweet" && <span className="font-normal text-muted"> {tweetLength(w.tweet)} / {LIMITS.tweet}</span>}{key === "headline" && <span className="font-normal text-muted"> {words(w.headline).length} / {LIMITS.headlineWords} words</span>}</label>
                  <button type="button" disabled={!!writing?.busy} onClick={() => onWrite(key)} aria-label={`Rewrite ${name.toLowerCase()}`} className="inline-flex min-h-8 items-center gap-1 text-xs font-semibold underline underline-offset-2 disabled:opacity-50"><RefreshCw aria-hidden className={`size-3 ${writing?.busy === key ? "animate-spin" : ""}`} /> Rewrite</button>
                </div>
                <textarea id={`${id}-${key}`} rows={rows} maxLength={1500} value={w[key]} onChange={(e) => onChange({ written: { ...w, [key]: e.target.value } })} className={`${field} ${warn[key] ? "border-danger" : ""}`} />
                {warn[key] && <p className="mt-1 text-xs font-semibold text-danger dark:text-red-400">{warn[key]}</p>}
              </div>
            ))}
          </div>
        </div>
      )}
    </li>
  );
}
