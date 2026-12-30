"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import ThemeToggle from "@/components/ThemeToggle";
import { ArrowLeft, Check, Copy, Loader2, RefreshCw, Send, Sparkles, Zap } from "lucide-react";
import { generateTweet, SignInNeeded, TWEET_LIMIT } from "../api/tweet";

const MIN_WORDS = 4;

const examples = [
  "Serendipity: the occurrence of events by chance in a happy or beneficial way.",
  "Compound interest means you earn returns not just on your savings, but on the returns themselves.",
  "Most great products start as a scrappy solution to the founder's own problem.",
];

/** Keeps the text while signing in. */
const KEPT = "tweet-source";

const countWords = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

export default function Tweet() {
  const [source, setSource] = useState("");
  const [tweet, setTweet] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [signIn, setSignIn] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => {
    const kept = sessionStorage.getItem(KEPT);
    if (!kept) return;
    sessionStorage.removeItem(KEPT);
    queueMicrotask(() => setSource(kept));
  }, []);

  const words = countWords(source);
  const overLimit = tweet.length > TWEET_LIMIT;

  const run = async () => {
    if (words < MIN_WORDS) {
      setError(`Write a full sentence or definition: at least ${MIN_WORDS} words.`);
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError("");
    setSignIn(false);
    setCopied(false);
    try {
      setTweet(await generateTweet(source, controller.signal));
    } catch (err) {
      if (err instanceof SignInNeeded) {
        sessionStorage.setItem(KEPT, source);
        setSignIn(true);
      } else if ((err as Error).name !== "AbortError") {
        setError((err as Error).message || "Something went wrong. Try again.");
      }
    } finally {
      if (abortRef.current === controller) setLoading(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(tweet);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Couldn't copy. Select the text and copy it manually.");
    }
  };

  const post = () => {
    const url = `https://x.com/intent/tweet?text=${encodeURIComponent(tweet)}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  return (
    <div className="theme-creative min-h-screen">
      <header className="border-b-[3px] border-ink bg-surface">
        <nav aria-label="Main" className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link href="/" className="flex items-center gap-2" aria-label="Unbounded Raj home">
            <span className="grid size-10 place-items-center rounded-lg border-[3px] border-ink bg-warning shadow-pop-sm">
              <Zap aria-hidden className="size-5" strokeWidth={2.5} />
            </span>
            <span className="font-display text-t24 tracking-wide">Unbounded Raj</span>
          </Link>
          <div className="flex items-center gap-4">
            <Link href="/#tools" className="inline-flex items-center gap-1 text-sm font-semibold underline-offset-4 hover:underline">
              <ArrowLeft aria-hidden className="size-4" /> All tools
            </Link>
            <ThemeToggle />
          </div>
        </nav>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
        <p className="inline-flex items-center gap-2 rounded-full border-[3px] border-ink bg-surface px-4 py-1 text-sm font-semibold shadow-pop-sm">
          <Sparkles aria-hidden className="size-4" /> Powered by Grok and Groq
        </p>
        <h1 className="mt-4 text-[clamp(48px,8vw,88px)] uppercase">Tweet generator</h1>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-muted">
          Give it a sentence or a definition. You get a tweet that keeps the meaning and adds the hook.
        </p>

        <section aria-labelledby="source-label" className="mt-10 rounded-2xl border-[3px] border-ink bg-surface p-6 shadow-pop">
          <label id="source-label" htmlFor="source" className="font-display text-t24 tracking-wide">
            Your sentence or definition
          </label>
          <textarea
            id="source"
            rows={4}
            value={source}
            onChange={(e) => setSource(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) run();
            }}
            aria-describedby="source-help"
            aria-invalid={!!error && words < MIN_WORDS}
            placeholder="e.g. Ephemeral: lasting for a very short time."
            className="mt-3 w-full resize-y rounded-xl border-[3px] border-ink bg-paper p-4 text-base leading-relaxed placeholder:text-muted/70 focus:outline-none"
          />
          <div id="source-help" className="mt-2 flex flex-wrap justify-between gap-2 text-xs text-muted">
            <span>Full sentence or “Term: definition”. Ctrl + Enter to generate.</span>
            <span>{words} {words === 1 ? "word" : "words"}</span>
          </div>

          <div className="mt-5">
            <p className="text-xs font-bold uppercase tracking-widest text-muted">Try one</p>
            <ul className="mt-2 flex flex-wrap gap-2">
              {examples.map((ex) => (
                <li key={ex}>
                  <button
                    type="button"
                    onClick={() => { setSource(ex); setError(""); }}
                    className="max-w-xs truncate rounded-full border-2 border-ink bg-paper px-3 py-1 text-left text-xs font-semibold hover:bg-warning"
                    title={ex}
                  >
                    {ex}
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <button
            type="button"
            onClick={run}
            disabled={loading}
            aria-busy={loading}
            className="btn-pop mt-6 w-full justify-center bg-primary sm:w-auto"
          >
            {loading ? (
              <>
                <Loader2 aria-hidden className="size-5 animate-spin" /> Generating…
              </>
            ) : (
              <>
                <Sparkles aria-hidden className="size-5" /> {tweet ? "Generate again" : "Generate tweet"}
              </>
            )}
          </button>

          {signIn && (
            <p role="alert" className="mt-4 rounded-xl border-[3px] border-warning bg-surface p-3 text-sm font-semibold">
              Sign in to generate tweets. <Link href="/sign-in?next=/tweet" prefetch={false} className="underline underline-offset-4">Sign in</Link>. Your text will be kept.
            </p>
          )}
          {error && (
            <p role="alert" className="mt-4 rounded-xl border-[3px] border-danger bg-surface p-3 text-sm font-semibold text-danger dark:text-red-400">
              {error}
            </p>
          )}
        </section>

        {tweet && (
          <section aria-labelledby="result-label" className="mt-10 rotate-[-0.4deg] rounded-2xl border-[3px] border-ink bg-surface p-6 shadow-pop-lg">
            <div className="flex items-center gap-3">
              <span aria-hidden className="size-10 rounded-full border-[3px] border-ink bg-success" />
              <div className="leading-tight">
                <h2 id="result-label" className="font-body text-sm font-bold tracking-normal">Unbounded Raj</h2>
                <p className="text-xs text-muted">@unboundedraj · draft</p>
              </div>
            </div>

            <label htmlFor="tweet" className="sr-only">Generated tweet (editable)</label>
            <textarea
              id="tweet"
              rows={5}
              value={tweet}
              onChange={(e) => setTweet(e.target.value)}
              aria-describedby="tweet-count"
              className="mt-4 w-full resize-y rounded-xl border-2 border-dashed border-ink/40 bg-transparent p-3 text-base leading-relaxed focus:outline-none"
            />
            <p
              id="tweet-count"
              aria-live="polite"
              className={`mt-1 text-right text-xs font-bold ${overLimit ? "text-danger dark:text-red-400" : "text-muted"}`}
            >
              {tweet.length}/{TWEET_LIMIT}{overLimit && " · too long for X"}
            </p>

            <div className="mt-4 flex flex-col gap-3 sm:flex-row">
              <button type="button" onClick={copy} className="btn-pop justify-center bg-surface text-t20">
                {copied ? <Check aria-hidden className="size-5" /> : <Copy aria-hidden className="size-5" />}
                {copied ? "Copied!" : "Copy"}
              </button>
              <button
                type="button"
                onClick={post}
                disabled={overLimit}
                className="btn-pop justify-center bg-warning text-t20"
              >
                <Send aria-hidden className="size-5" /> Post to X
              </button>
              <button
                type="button"
                onClick={run}
                disabled={loading}
                className="btn-pop justify-center bg-surface text-t20 sm:ml-auto"
              >
                <RefreshCw aria-hidden className={`size-5 ${loading ? "animate-spin" : ""}`} /> Regenerate
              </button>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
