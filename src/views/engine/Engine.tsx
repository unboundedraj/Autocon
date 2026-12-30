"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Check as Tick, History as HistoryIcon, LogOut, Search, SkipForward, Sparkles, WandSparkles } from "lucide-react";
import { post as send, SignInNeeded } from "@/api/tweet";
import ThemeToggle from "@/components/ThemeToggle";
import { paletteById } from "@/engines/posts/palettes";
import { lookFor } from "@/engines/posts/rules";
import { isRepeat, load, newPost, newRun, planJobs, recentTopics, save, type Job, type Post, type Run, type Saved } from "@/engines/posts/store";
import { words } from "@/engines/posts/text";
import { LIMITS, POST_TYPES, typeTag, type Identity, type Topic, type TypeId, type Written } from "@/engines/posts/types";
import General, { type GeneralState } from "./General";
import History from "./History";
import { PaletteGrid, Swatch } from "./Palettes";
import PostCard, { StylePicker, type Writing } from "./PostCard";
import Topics, { type Check, type Hunt } from "./Topics";
import { ChannelSwitch, CopyButton, Notice, box, field, small } from "./ui";

const STEPS = ["Gather ideas", "Choose topics", "Comments and colours", "Prompts", "Finish"];
const QUIET: Hunt = { active: false, done: 0, total: 0, waiting: "", failed: 0, error: "" };
/** Batches at the same time, and the most in one search: each one costs money on Grok or quota on Groq. */
const LANES = 2, MOST_JOBS = 9;

const pause = (seconds: number, signal: AbortSignal) => new Promise<void>((done, stop) => {
  const t = setTimeout(done, seconds * 1000);
  signal.addEventListener("abort", () => { clearTimeout(t); stop(new DOMException("", "AbortError")); }, { once: true });
});
const aborted = (e: unknown) => (e as Error)?.name === "AbortError";

/** Calls the AI through the server, waiting out short rate limits. */
async function patient<T>(path: string, body: unknown, signal: AbortSignal, onWait: (text: string) => void): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await send<T>(path, body, signal);
    } catch (e) {
      const wait = (e as { retryAfter?: number }).retryAfter;
      if (aborted(e) || !wait || wait > 90 || attempt >= 4) throw e;
      onWait(`The AI's limit was reached. Continuing in ${wait} seconds…`);
      await pause(wait + 1, signal);
      onWait("");
    }
  }
}

export default function Engine({ page, today }: { page: Identity; today: string }) {
  const [data, setData] = useState<Saved>(load);
  const latest = useRef(data);
  const [open, setOpen] = useState(() => !data.run || (data.run.step === 1 && !data.run.topics.length));
  const [panel, setPanel] = useState<"" | "general" | "history">("");
  const [general, setGeneral] = useState<GeneralState>(() => ({ idea: "", palette: data.prefs.recent[0] ?? 1, style: "realistic", channel: "instagram", confirmed: false }));
  const [hunt, setHunt] = useState<Hunt>(QUIET);
  const [checks, setChecks] = useState<Record<string, Check>>({});
  const [writing, setWriting] = useState<Record<string, Writing>>({});
  const [signIn, setSignIn] = useState(false);
  const [full, setFull] = useState(false);
  const [again, setAgain] = useState(false);
  const [fresh] = useState<Run>(() => newRun(today, data.prefs));
  const failed = useRef<Job[]>([]);
  const stop = useRef<AbortController | null>(null), work = useRef<AbortController | null>(null);

  /** Every change goes through here, so background work always builds on the newest state. */
  const update = useCallback((change: (d: Saved) => Saved) => {
    latest.current = change(latest.current);
    setData(latest.current);
    setFull(!save(latest.current));
  }, []);
  const run = data.run ?? fresh;
  const setRun = useCallback((change: Partial<Run> | ((r: Run) => Run)) => update((d) => {
    const r = d.run ?? fresh;
    return { ...d, run: typeof change === "function" ? change(r) : { ...r, ...change } };
  }), [update, fresh]);
  /** Background answers are dropped if their run is gone. */
  const setIn = useCallback((id: string, change: (r: Run) => Run) => { if (latest.current.run?.id === id) setRun(change); }, [setRun]);
  const setPost = useCallback((id: string, change: Partial<Post>) => setRun((r) => ({ ...r, posts: { ...r.posts, [id]: { ...(r.posts[id] ?? newPost()), ...change } } })), [setRun]);
  const go = (step: Run["step"]) => { setRun({ step }); window.scrollTo({ top: 0 }); };

  useEffect(() => () => { stop.current?.abort(); work.current?.abort(); }, []);
  const working = () => (work.current && !work.current.signal.aborted ? work.current : (work.current = new AbortController())).signal;

  /** Keeps count of what the last day used, failed calls included. */
  const spend = (from: unknown) => {
    const n = (from as { used?: { grok: number; groq: number } })?.used;
    if (n?.grok || n?.groq) update((d) => ({ ...d, used: [...d.used.filter((u) => Date.now() - u.at < 864e5), { at: Date.now(), grok: n.grok, groq: n.groq }] }));
  };

  const trouble = (e: unknown) => {
    spend(e);
    if (e instanceof SignInNeeded) setSignIn(true);
    return (e as Error).message || "Something went wrong.";
  };

  // ---- Step 2: finding topics ----------------------------------------------------------------------------------------

  async function find(first: Job[], goal: number) {
    stop.current?.abort();
    const control = new AbortController(), { signal } = control;
    stop.current = control;
    const start = latest.current.run;
    if (!start) return;
    let queue = [...first], started = 0, done = 0, rounds = 0, empty = 0, noMoreHistory = false, fatal = "";
    failed.current = [];
    let error = "";
    const show = (p: Partial<Hunt> = {}) => { if (stop.current === control) setHunt({ active: true, done, total: Math.max(done + 1, done + queue.length), waiting: "", failed: failed.current.length, error, ...p }); };
    show();
    const count = () => latest.current.run?.topics.length ?? 0;
    const lane = async () => {
      for (let job = queue.shift(); job && !fatal && !signal.aborted && count() < goal; job = queue.shift()) {
        started++;
        const r = latest.current.run!;
        try {
          const known = [...recentTopics(latest.current.history).map((h) => ({ headline: h.headline })), ...r.topics.map((t) => ({ headline: t.headline, subject: t.subject }))];
          const res = await patient<{ topics: Topic[]; more?: boolean }>("/api/engine/topics", { ...job, date: r.date, keywords: r.keywords, own: r.own, known }, signal, (waiting) => show({ waiting }));
          spend(res);
          if (res.more === false) noMoreHistory = true;
          const before = count();
          setIn(start.id, (now) => {
            const topics = [...now.topics], past = recentTopics(latest.current.history);
            for (const t of res.topics) if (topics.length < goal && !isRepeat(t, topics) && !isRepeat(t, past)) topics.push(t);
            return { ...now, topics };
          });
          empty = count() > before ? 0 : empty + 1;
        } catch (e) {
          if (aborted(e)) return;
          failed.current.push(job);
          error = `${trouble(e)} The other batches are not affected.`;
          const wait = (e as { retryAfter?: number }).retryAfter;
          if (e instanceof SignInNeeded || (wait && wait > 90)) { fatal = (e as Error).message; error = wait ? `${fatal} It should work again in about ${wait > 5400 ? `${Math.round(wait / 3600)} hours` : `${Math.ceil(wait / 60)} minutes`}.` : fatal; }
        }
        done++;
        show();
      }
    };
    while (!signal.aborted) {
      await Promise.all(Array.from({ length: LANES }, lane));
      // Top the list up while it is short and the searches still bring something new.
      if (fatal || signal.aborted || empty >= 2 || started >= MOST_JOBS || count() >= Math.min(goal, LIMITS.enough) || failed.current.length) break;
      rounds++;
      const types = start.types.filter((t) => t !== "today" || !noMoreHistory);
      queue = planJobs(types, goal - count(), rounds).slice(0, MOST_JOBS - started);
      if (!queue.length) break;
      show();
    }
    if (stop.current === control) { failed.current.push(...(fatal ? queue : [])); setHunt({ ...QUIET, failed: failed.current.length, error }); }
  }

  const startSearch = () => {
    if (run.topics.length && !again) return setAgain(true);
    setAgain(false);
    setChecks({});
    work.current?.abort();
    setWriting({});
    update((d) => ({ ...d, prefs: { ...d.prefs, types: run.types, own: run.own }, run: { ...run, id: crypto.randomUUID(), step: 2, topics: [], picked: [], posts: {} } }));
    window.scrollTo({ top: 0 });
    void find(planJobs(run.types, LIMITS.target), LIMITS.target);
  };
  const more = () => find(planJobs(run.types, 8, 1 + Math.floor(run.topics.length / 8)), run.topics.length + 8);

  async function check(topic: Topic) {
    const id = latest.current.run!.id, signal = working();
    setChecks((c) => ({ ...c, [topic.id]: { busy: true } }));
    try {
      const r = latest.current.run!;
      const res = await patient<{ topic: Topic | null; note: string }>("/api/engine/check", { topic, date: r.date, types: [topic.type], own: r.own }, signal, () => {});
      spend(res);
      setIn(id, (now) => (res.topic ? { ...now, topics: now.topics.map((t) => (t.id === topic.id ? res.topic! : t)) } : { ...now, picked: now.picked.filter((p) => p !== topic.id) }));
      setChecks((c) => ({ ...c, [topic.id]: { note: res.topic ? `Found: ${res.note}` : res.note, bad: !res.topic } }));
    } catch (e) {
      if (aborted(e)) return setChecks((c) => ({ ...c, [topic.id]: {} }));
      setIn(id, (now) => ({ ...now, picked: now.picked.filter((p) => p !== topic.id) }));
      setChecks((c) => ({ ...c, [topic.id]: { note: `Could not check it: ${trouble(e)} Tick it to try again.`, bad: true } }));
    }
  }
  const toggle = (t: Topic) => {
    const on = !run.picked.includes(t.id);
    setRun((r) => ({ ...r, picked: on ? [...r.picked, t.id].slice(0, LIMITS.picks) : r.picked.filter((p) => p !== t.id), posts: { ...r.posts, [t.id]: r.posts[t.id] ?? newPost() } }));
    if (on && !t.proof && !checks[t.id]?.busy) void check(t);
  };
  const addOwn = (headline: string, type: TypeId) => {
    const t: Topic = { id: crypto.randomUUID(), type, headline, why: "Your own topic.", subject: "", region: "global", place: "", year: "", facts: "", sources: [], evidence: "", politics: "unclear", living: "unclear", past: false, proof: "" };
    setRun((r) => ({ ...r, topics: [t, ...r.topics], picked: [...r.picked, t.id], posts: { ...r.posts, [t.id]: newPost() } }));
    void check(t);
  };

  // ---- Step 4: writing -----------------------------------------------------------------------------------------------

  const picked = run.picked.flatMap((id) => run.topics.find((t) => t.id === id) ?? []);
  const ready = picked.filter((t) => t.proof), unchecked = picked.length - ready.length;

  async function write(topic: Topic, only?: keyof Written) {
    const r = latest.current.run!, post = r.posts[topic.id] ?? newPost(), signal = working();
    setWriting((w) => ({ ...w, [topic.id]: { busy: only ?? "all" } }));
    try {
      const res = await patient<{ written: Written }>("/api/engine/write", { topic, tag: typeTag(topic.type, r.own), all: r.comment, one: post.comment, style: post.style, unlocked: post.unlocked, field: only, current: only && post.written }, signal, () => {});
      spend(res);
      setIn(r.id, (now) => {
        const p = now.posts[topic.id] ?? newPost();
        // A single rewritten field must not undo edits made to the others meanwhile.
        const written = only && p.written ? { ...p.written, [only]: res.written[only], ...(only === "headline" ? { highlight: res.written.highlight } : {}) } : res.written;
        return { ...now, posts: { ...now.posts, [topic.id]: { ...p, written } } };
      });
      setWriting((w) => ({ ...w, [topic.id]: {} }));
    } catch (e) {
      setWriting((w) => ({ ...w, [topic.id]: aborted(e) ? {} : { error: trouble(e) } }));
    }
  }
  const writeAll = async () => {
    const list = ready.filter((t) => !run.posts[t.id]?.written);
    const used = [...new Set(ready.map((t) => run.posts[t.id]?.palette ?? run.palette))];
    update((d) => ({ ...d, prefs: { ...d.prefs, recent: [...used, ...d.prefs.recent.filter((p) => !used.includes(p))].slice(0, 6) } }));
    go(4);
    setWriting((w) => ({ ...w, ...Object.fromEntries(list.map((t) => [t.id, { busy: "all" }])) }));
    const queue = [...list];
    await Promise.all(Array.from({ length: LANES }, async () => { for (let t = queue.shift(); t; t = queue.shift()) await write(t); }));
  };

  const finish = (t: Topic, outcome: "posted" | "skipped") => update((d) => {
    const r = d.run!, p = r.posts[t.id] ?? newPost(), id = `${r.id}:${t.id}`;
    return {
      ...d, run: { ...r, posts: { ...r.posts, [t.id]: { ...p, outcome } } },
      history: [{ id, headline: p.written?.headline || t.headline, subject: t.subject, outcome, at: new Date().toISOString(), palette: p.palette ?? r.palette }, ...d.history.filter((h) => h.id !== id)],
    };
  });
  const startOver = () => {
    stop.current?.abort();
    work.current?.abort();
    setHunt(QUIET); setChecks({}); setWriting({}); setAgain(false);
    update((d) => ({ ...d, run: newRun(today, d.prefs) }));
    setOpen(true);
    window.scrollTo({ top: 0 });
  };
  const signOut = async () => {
    await fetch("/api/session", { method: "DELETE" }).catch(() => null);
    window.location.replace("/");
  };

  // ---- Page ----------------------------------------------------------------------------------------------------------

  const reach = !run.topics.length && !hunt.active ? (run.step > 1 ? 2 : 1) : !ready.length || unchecked ? 2 : ready.some((t) => run.posts[t.id]?.written) ? 5 : 3;
  const ownBad = run.types.includes("own") && (!run.own.name.trim() || !run.own.tag.trim() || words(run.own.tag).length > 3);
  const chooseType = (id: TypeId) => setRun({ types: run.types.includes(id) ? run.types.filter((t) => t !== id) : [...run.types, id] });
  const recent = data.prefs.recent, [grokUsed, groqUsed] = (["grok", "groq"] as const).map((k) => data.used.reduce((sum, u) => sum + u[k], 0));

  return (
    <div className="theme-creative min-h-screen pb-24">
      <header className="border-b-[3px] border-ink bg-surface">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 sm:px-6">
          <Link href="/" className="inline-flex items-center gap-1 text-sm font-semibold underline-offset-4 hover:underline"><ArrowLeft aria-hidden className="size-4" /> Home</Link>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={small} onClick={() => setPanel("history")}><HistoryIcon aria-hidden className="size-4" /> History</button>
            <button type="button" className={small} onClick={signOut}><LogOut aria-hidden className="size-4" /> Sign out</button>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pt-8 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h1 className="break-words text-[clamp(44px,7vw,72px)] uppercase">{page.name}</h1>
          <button type="button" className="btn-pop bg-secondary text-white" onClick={() => setPanel("general")}><Sparkles aria-hidden className="size-5" /> General prompt</button>
        </div>
        {(grokUsed > 0 || groqUsed > 0) && <p className="mt-2 text-xs text-muted">Last 24 hours: {[grokUsed > 0 && `Grok about $${grokUsed.toFixed(2)}`, groqUsed > 0 && `Groq about ${Math.ceil(groqUsed / 1000)}k tokens (its free plan allows about 200k for each of two models)`].filter(Boolean).join(", ")}.</p>}
        <div className="mt-4 space-y-3 empty:hidden">
          {signIn && <Notice tone="danger" role="alert">You are signed out. Your work is saved here. <Link href="/sign-in?next=/engines/1" prefetch={false} className="font-bold underline">Sign in again</Link></Notice>}
          {full && <Notice tone="danger" role="alert">This browser could not save your work. Export your history before closing the page.</Notice>}
        </div>

        {!open ? (
          <section className={`${box} mt-8 p-6`}>
            <h2 className="text-t32 uppercase">Continue your run?</h2>
            <p className="mt-3 text-sm leading-relaxed">You stopped at step {run.step}, {STEPS[run.step - 1].toLowerCase()}: {run.topics.length} topics, {run.picked.length} ticked, for {run.date}.</p>
            <div className="mt-5 flex flex-wrap gap-4"><button type="button" className="btn-pop bg-primary text-gray-900" onClick={() => setOpen(true)}>Continue <ArrowRight aria-hidden className="size-5" /></button><button type="button" className={small} onClick={startOver}>Start a new run</button></div>
          </section>
        ) : (
          <>
            <nav aria-label="Steps" className="mt-8">
              <div role="progressbar" aria-label="Progress" aria-valuemin={1} aria-valuemax={5} aria-valuenow={run.step} aria-valuetext={`Step ${run.step} of 5`} className="h-3 overflow-hidden rounded-full border-2 border-ink bg-surface"><div className="h-full bg-primary transition-[width]" style={{ width: `${run.step * 20}%` }} /></div>
              <ol className="mt-3 grid grid-cols-5 gap-1 sm:gap-2">
                {STEPS.map((name, i) => {
                  const n = (i + 1) as Run["step"], on = n === run.step;
                  return <li key={name}><button type="button" aria-label={`Step ${n}: ${name}`} aria-current={on ? "step" : undefined} disabled={n > Math.max(reach, run.step)} onClick={() => go(n)} className={`w-full rounded-lg px-1 py-1.5 text-center text-xs font-bold leading-tight disabled:opacity-40 sm:text-left ${on ? "bg-ink text-surface" : "hover:underline"}`}><span>{n}</span><span className="max-sm:hidden">. {name}</span></button></li>;
                })}
              </ol>
            </nav>
            <h2 className="mt-8 text-[40px] uppercase">{STEPS[run.step - 1]}</h2>

            {run.step === 1 && (
              <section className="mt-5 space-y-6">
                <fieldset>
                  <legend className="text-sm font-bold">Type of post <span className="font-normal text-muted">(choose one or more)</span></legend>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {[...POST_TYPES, { id: "own" as const, name: "My own type", holds: "A name, a description and a tag", tag: run.own.tag.toUpperCase() || "MY TAG" }].map((t) => {
                      const on = run.types.includes(t.id);
                      return <label key={t.id} className={`${box} flex cursor-pointer items-start gap-3 p-3 ${on ? "bg-paper outline-3 outline-primary" : ""}`}><input type="checkbox" checked={on} onChange={() => chooseType(t.id)} className="mt-1 size-5 shrink-0 accent-blue-600" /><span className="min-w-0"><b className="text-sm">{t.name}</b><span className="block text-xs leading-snug text-muted">{t.holds}</span></span></label>;
                    })}
                  </div>
                </fieldset>
                {run.types.includes("own") && (
                  <div className={`${box} grid gap-3 p-4 sm:grid-cols-3`}>
                    <label className="text-sm font-bold">Name<input value={run.own.name} maxLength={60} onChange={(e) => setRun({ own: { ...run.own, name: e.target.value } })} className={`${field} mt-1 font-normal`} /></label>
                    <label className="text-sm font-bold">Description<input value={run.own.description} maxLength={300} onChange={(e) => setRun({ own: { ...run.own, description: e.target.value } })} className={`${field} mt-1 font-normal`} /></label>
                    <label className="text-sm font-bold">Tag, up to 3 words<input value={run.own.tag} maxLength={40} aria-invalid={words(run.own.tag).length > 3} onChange={(e) => setRun({ own: { ...run.own, tag: e.target.value } })} className={`${field} mt-1 font-normal uppercase`} />{words(run.own.tag).length > 3 && <span className="text-xs text-danger dark:text-red-400">At most 3 words.</span>}</label>
                  </div>
                )}
                <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
                  <label className="text-sm font-bold">Keywords (optional)<input value={run.keywords} maxLength={LIMITS.keywords} onChange={(e) => setRun({ keywords: e.target.value })} placeholder="e.g. trains, Mumbai, 1990s" className={`${field} mt-2 font-normal`} /><span className="mt-1 block text-xs font-normal text-muted">Separate them with commas. Leave empty for a varied mix.</span></label>
                  <label className="text-sm font-bold">Date<input type="date" value={run.date} onChange={(e) => e.target.value && setRun({ date: e.target.value })} className={`${field} mt-2 font-normal`} /><span className="mt-1 block text-xs font-normal text-muted">{run.date === today ? "Today in India" : <button type="button" className="underline" onClick={() => setRun({ date: today })}>Back to today</button>}</span></label>
                </div>
                {again && <Notice role="alert">This replaces the {run.topics.length} topics and any prompts in this run. Press again to go ahead.</Notice>}
                <button type="button" disabled={!run.types.length || ownBad} onClick={startSearch} className="btn-pop bg-primary text-gray-900"><Search aria-hidden className="size-5" /> Find topics</button>
              </section>
            )}

            {run.step === 2 && (
              <section className="mt-4">
                <Topics run={run} hunt={hunt} checks={checks} onToggle={toggle} onMore={more} onRetry={() => find(failed.current, Math.max(LIMITS.target, run.topics.length + 7))} onWiden={() => go(1)} onOwn={addOwn} onStop={() => { stop.current?.abort(); setHunt(QUIET); }} />
                <div className="sticky bottom-0 z-10 -mx-2 mt-6 px-2 flex flex-wrap items-center gap-4 border-t-[3px] border-ink bg-paper py-4">
                  <button type="button" disabled={!ready.length || unchecked > 0} onClick={() => { stop.current?.abort(); setHunt(QUIET); go(3); }} className="btn-pop bg-primary text-gray-900">Next <ArrowRight aria-hidden className="size-5" /></button>
                  {unchecked > 0 && <p className="text-sm">{unchecked} ticked {unchecked === 1 ? "topic is" : "topics are"} not checked. {picked.some((t) => !t.proof && !checks[t.id]?.busy) && <button type="button" className={small} onClick={() => picked.filter((t) => !t.proof && !checks[t.id]?.busy).forEach((t) => void check(t))}>Check now</button>}</p>}
                </div>
              </section>
            )}

            {run.step === 3 && (
              <section className="mt-5 space-y-6">
                <label className="block text-sm font-bold">Comments for all posts (optional)<textarea rows={2} maxLength={LIMITS.comment} value={run.comment} onChange={(e) => setRun({ comment: e.target.value })} placeholder="e.g. make it funny, use night scenes" className={`${field} mt-2 font-normal`} /></label>
                <div>
                  <h3 className="mb-2 text-t24">Palette for every post</h3>
                  <PaletteGrid value={run.palette} recent={recent} onPick={(palette) => setRun((r) => ({ ...r, palette, posts: Object.fromEntries(Object.entries(r.posts).map(([k, p]) => [k, { ...p, palette: undefined }])) }))} />
                </div>
                <ul className="space-y-4">{ready.map((t) => <TopicSetup key={t.id} topic={t} post={run.posts[t.id] ?? newPost()} run={run} recent={recent} onChange={(p) => setPost(t.id, p)} />)}</ul>
                <button type="button" onClick={writeAll} disabled={!ready.length} className="btn-pop bg-primary text-gray-900"><WandSparkles aria-hidden className="size-5" /> {ready.every((t) => run.posts[t.id]?.written) ? "Back to my prompts" : "Write my prompts"}</button>
              </section>
            )}

            {run.step === 4 && (
              <section className="mt-5 space-y-5">
                <div className="flex flex-wrap items-center gap-3"><ChannelSwitch value={run.channel} onChange={(channel) => setRun({ channel })} /><span className="text-sm">Handle: @{run.channel === "x" ? page.x : page.instagram}</span></div>
                <Notice>
                  <ul className="list-disc space-y-1 pl-5">
                    <li>Attach an earlier post in the same palette as a style reference.</li>
                    <li>Check the spelling in the finished image.</li>
                    {ready.some((t) => { const p = run.posts[t.id] ?? newPost(); return lookFor(t, p.style, p.unlocked, p.written).realistic; }) && <li>Switch on Instagram&rsquo;s AI label for the realistic images.</li>}
                  </ul>
                </Notice>
                <ul className="space-y-6">{ready.map((t) => <PostCard key={t.id} topic={t} post={run.posts[t.id] ?? newPost()} run={run} page={page} recent={recent} writing={writing[t.id]} onChange={(p) => setPost(t.id, p)} onWrite={(only) => void write(t, only)} />)}</ul>
                <button type="button" disabled={!ready.some((t) => run.posts[t.id]?.written)} onClick={() => go(5)} className="btn-pop bg-primary text-gray-900">Finish <ArrowRight aria-hidden className="size-5" /></button>
              </section>
            )}

            {run.step === 5 && (
              <section className="mt-5 space-y-5">
                <ul className="space-y-4">
                  {ready.map((t) => {
                    const p = run.posts[t.id] ?? newPost(), pick = (o: "posted" | "skipped") => ({ type: "button" as const, "aria-pressed": p.outcome === o, onClick: () => finish(t, o), className: `${small} ${p.outcome === o ? "bg-ink! text-surface! hover:bg-ink!" : ""}` });
                    return (
                      <li key={t.id} className={`${box} p-4`}>
                        <div className="flex flex-wrap items-center justify-between gap-3"><p className="min-w-0 flex-1 basis-60 break-words font-bold">{p.written?.headline || t.headline}</p><div className="flex gap-2"><button {...pick("posted")}><Tick aria-hidden className="size-4" /> Posted</button><button {...pick("skipped")}><SkipForward aria-hidden className="size-4" /> Skipped</button></div></div>
                        {p.outcome && p.written?.say && <div className="mt-3 border-l-4 border-primary pl-3 text-sm leading-relaxed"><p><b>Where to comment:</b> {p.written.where}</p><p className="mt-1"><b>What to say:</b> {p.written.say}</p><div className="mt-2"><CopyButton text={p.written.say} label="Copy comment" /></div></div>}
                      </li>
                    );
                  })}
                </ul>
                <button type="button" onClick={startOver} className="btn-pop bg-primary text-gray-900">Start a new run</button>
              </section>
            )}
          </>
        )}
      </main>

      {panel === "general" && <General page={page} state={general} onChange={setGeneral} recent={recent} onClose={() => setPanel("")} onSave={(headline, palette) => update((d) => ({ ...d, history: [{ id: crypto.randomUUID(), headline, outcome: "saved", at: new Date().toISOString(), palette, general: true }, ...d.history] }))} />}
      {panel === "history" && <History history={data.history} onChange={(history) => update((d) => ({ ...d, history }))} onClose={() => setPanel("")} />}
    </div>
  );
}


function TopicSetup({ topic, post, run, recent, onChange }: { topic: Topic; post: Post; run: Run; recent: number[]; onChange: (p: Partial<Post>) => void }) {
  const [colours, setColours] = useState(false);
  const palette = paletteById(post.palette ?? run.palette);
  return (
    <li className={`${box} p-4`}>
      <p className="break-words font-bold">{topic.headline}</p>
      <div className="mt-3 grid gap-4 md:grid-cols-2">
        <label className="text-sm font-bold">Comments for this topic (optional)<textarea rows={2} maxLength={LIMITS.comment} value={post.comment} onChange={(e) => onChange({ comment: e.target.value })} className={`${field} mt-1 font-normal`} /></label>
        <div className="space-y-3"><StylePicker topic={topic} post={post} onChange={onChange} /><button type="button" className={small} aria-expanded={colours} onClick={() => setColours(!colours)}>{palette.name} <Swatch p={palette} /></button></div>
      </div>
      {colours && <div className="mt-4"><PaletteGrid compact value={palette.id} recent={recent} onPick={(id) => onChange({ palette: id })} /></div>}
    </li>
  );
}
