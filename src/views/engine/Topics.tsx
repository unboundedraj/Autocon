"use client";

import { useState } from "react";
import { BadgeCheck, CircleHelp, Plus, RefreshCw, Search } from "lucide-react";
import type { Run } from "@/engines/posts/store";
import { LIMITS, typeName, type Topic, type TypeId } from "@/engines/posts/types";
import { Busy, Notice, Sources, box, field, small } from "./ui";

export type Check = { busy?: boolean; note?: string; bad?: boolean };

export function TopicCard({ topic, run, picked, full, check, onToggle }: { topic: Topic; run: Run; picked: boolean; full: boolean; check?: Check; onToggle: () => void }) {
  return (
    <li className={`${box} p-4 ${picked ? "bg-paper outline-3 outline-primary" : ""}`}>
      <label className="flex cursor-pointer items-start gap-3">
        <input type="checkbox" checked={picked} disabled={!picked && full} onChange={onToggle} className="mt-1 size-5 shrink-0 accent-blue-600" />
        <span className="min-w-0">
          <span className="block text-xs font-bold uppercase text-muted">{typeName(topic.type, run.own)}{topic.region === "india" ? " · India" : ""}</span>
          <span className="mt-1 block break-words font-bold leading-snug">{topic.headline}</span>
          {topic.why && <span className="mt-1 block text-sm leading-snug text-muted">{topic.why}</span>}
        </span>
      </label>
      <div className="mt-3 space-y-2 pl-8 text-xs">
        {topic.proof
          ? <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className="inline-flex items-center gap-1 font-semibold"><BadgeCheck aria-hidden className="size-4 text-success" /> Source</span><Sources list={topic.sources} /></div>
          : !check?.busy && <p className="inline-flex items-center gap-1 font-semibold"><CircleHelp aria-hidden className="size-4 text-warning" /> Not checked{picked || check?.bad ? "" : ": tick it to look for a source"}</p>}
        {check?.busy && <Busy>Looking for a source…</Busy>}
        {check?.note && <p role="status" className={`border-l-4 pl-2 leading-relaxed ${check.bad ? "border-danger" : "border-success"}`}>{check.note}</p>}
      </div>
    </li>
  );
}

export type Hunt = { active: boolean; done: number; total: number; waiting: string; failed: number; error: string };

export default function Topics({ run, hunt, checks, onToggle, onMore, onRetry, onWiden, onOwn, onStop }: {
  run: Run; hunt: Hunt; checks: Record<string, Check>; onToggle: (t: Topic) => void; onMore: () => void; onRetry: () => void; onWiden: () => void; onOwn: (text: string, type: TypeId) => void; onStop: () => void;
}) {
  const [mine, setMine] = useState(""), [type, setType] = useState<TypeId>(run.types[0]);
  const n = run.topics.length, target = Math.max(LIMITS.target, hunt.active ? 0 : n), full = run.picked.length >= LIMITS.picks;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p aria-live="polite" className="font-display text-t24">{hunt.active || n < LIMITS.enough ? `${n} of ${target}` : `${n}`} topics</p>
        <p aria-live="polite" className="text-sm font-bold">{run.picked.length} ticked <span className="font-normal text-muted">(1 to {LIMITS.picks})</span></p>
      </div>
      {hunt.active && (
        <div className="space-y-2">
          <div className="h-3 overflow-hidden rounded-full border-2 border-ink bg-surface"><div className="h-full bg-success transition-[width]" style={{ width: `${Math.min(100, Math.max(4, (n / LIMITS.target) * 100))}%` }} /></div>
          <div className="flex flex-wrap items-center justify-between gap-2"><Busy>{hunt.waiting || `Finding and checking topics: batch ${Math.min(hunt.done + 1, hunt.total)} of ${hunt.total}`}</Busy><button type="button" className={small} onClick={onStop}>Stop</button></div>
        </div>
      )}
      {hunt.error && <Notice tone="danger" role="alert"><p>{hunt.error}</p>{hunt.failed > 0 && !hunt.active && <button type="button" className={`${small} mt-2`} onClick={onRetry}><RefreshCw aria-hidden className="size-4" /> Retry {hunt.failed === 1 ? "that batch" : `${hunt.failed} batches`}</button>}</Notice>}
      {!hunt.active && n < LIMITS.enough && (
        <Notice role="status">
          <p>{n ? `Only ${n} good topics were found${run.keywords.trim() ? " for these keywords" : ""}.` : `No good topics were found${run.keywords.trim() ? " for these keywords" : ""}.`} The list is not padded with weak ones.</p>
          {run.keywords.trim() && <button type="button" className={`${small} mt-2`} onClick={onWiden}>Widen the keywords</button>}
        </Notice>
      )}
      <ul className="grid items-start gap-4 md:grid-cols-2">
        {run.topics.map((t) => <TopicCard key={t.id} topic={t} run={run} picked={run.picked.includes(t.id)} full={full} check={checks[t.id]} onToggle={() => onToggle(t)} />)}
      </ul>
      <div className="flex flex-wrap gap-3"><button type="button" className={small} disabled={hunt.active} onClick={onMore}><Search aria-hidden className="size-4" /> Find more</button></div>
      <form className={`${box} space-y-3 p-4`} onSubmit={(e) => { e.preventDefault(); if (mine.trim().length < 8 || full) return; onOwn(mine.trim(), type); setMine(""); }}>
        <label htmlFor="mine" className="text-sm font-bold">My own topic</label>
        <div className="flex flex-wrap gap-2">
          <input id="mine" value={mine} maxLength={200} onChange={(e) => setMine(e.target.value)} placeholder="e.g. India's first train ran in 1853" className={`${field} min-w-0 flex-1 basis-60`} />
          <select aria-label="Type for my topic" value={type} onChange={(e) => setType(e.target.value as TypeId)} className={`${field} w-auto max-w-full`}>
            {run.types.map((t) => <option key={t} value={t}>{typeName(t, run.own)}</option>)}
          </select>
          <button type="submit" disabled={mine.trim().length < 8 || full} className={small}><Plus aria-hidden className="size-4" /> Add and check</button>
        </div>
        <p className="text-xs text-muted">A source is searched for first. Without one it cannot become a prompt.</p>
      </form>
    </div>
  );
}
