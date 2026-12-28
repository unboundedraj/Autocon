"use client";

import Link from "next/link";
import ThemeToggle from "@/components/ThemeToggle";
import { useEffect, useState } from "react";
import type { LucideIcon } from "lucide-react";
import {
  ArrowRight,
  BookOpen,
  Download,
  Film,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  MessageSquareText,
  MousePointerClick,
  PenLine,
  Sparkles,
  Star,
  Cog,
  Zap,
} from "lucide-react";

type Tone = "primary" | "secondary" | "warning" | "success" | "danger";

type Tool = {
  name: string;
  path: string;
  kind: "Post" | "Story" | "Tweet";
  description: string;
  icon: LucideIcon;
  tone: Tone;
  soon?: boolean;
};

// Literal class strings so Tailwind can see them.
const toneBg: Record<Tone, string> = {
  primary: "bg-primary",
  secondary: "bg-secondary",
  warning: "bg-warning",
  success: "bg-success",
  danger: "bg-danger",
};

const tools: Tool[] = [
  { name: "Post 1", path: "/post1", kind: "Post", description: "Scroll-stopping single posts with bold, editorial type.", icon: ImageIcon, tone: "primary" },
  { name: "Post 2", path: "/post2", kind: "Post", description: "Multi-slide carousels you can tweak card by card.", icon: Layers, tone: "warning" },
  { name: "Post 3", path: "/post3", kind: "Post", description: "Formatted content cards for quick visual explainers.", icon: LayoutGrid, tone: "success" },
  { name: "Story 1", path: "/story1", kind: "Story", description: "Vocabulary word cards, sized for stories.", icon: BookOpen, tone: "secondary" },
  { name: "Story 2", path: "/story2", kind: "Story", description: "Narrative story frames that read like a comic strip.", icon: Film, tone: "primary", soon: true },
  { name: "Story 3", path: "/story3", kind: "Story", description: "Story visualisations for bigger ideas.", icon: Sparkles, tone: "warning", soon: true },
  { name: "Tweet", path: "/tweet", kind: "Tweet", description: "Turn a sentence or definition into a ready-to-post tweet.", icon: MessageSquareText, tone: "danger" },
];

const rotatingWords = ["posts", "carousels", "stories", "word cards", "tweets"];

const marqueeItems = ["Posts", "Carousels", "Stories", "Word cards", "Tweets", "One click", "Zero fuss"];

type Engine = {
  id: number;
  name: string;
  tone: Tone;
  description?: string; // filled in once the engine is defined
  path?: string; // set when the engine is live
};

const engineDetails: Partial<Record<number, Pick<Engine, "description" | "path">>> = {
  1: {
    description: "Lens Cam: a privacy camera with realistic full-face masks. Your face never shows.",
    path: "/engines/lens-cam",
  },
};

const engines: Engine[] = [1, 2, 3, 4, 5].map((id, i) => ({
  id,
  name: `Engine ${id}`,
  tone: (["primary", "warning", "success", "secondary", "danger"] as Tone[])[i],
  ...engineDetails[id],
}));

const steps = [
  { n: "01", title: "Pick a tool", body: "Choose the format: post, story or tweet.", icon: MousePointerClick, tone: "primary" as Tone },
  { n: "02", title: "Drop your words", body: "Type or generate the copy. The template does the layout.", icon: PenLine, tone: "warning" as Tone },
  { n: "03", title: "Export & post", body: "Download a crisp image and ship it.", icon: Download, tone: "success" as Tone },
];

function Nav() {
  return (
    <header className="sticky top-0 z-40 border-b-[3px] border-ink bg-surface">
      <nav aria-label="Main" className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <Link href="/" className="flex items-center gap-2" aria-label="Unbounded Raj home">
          <span className="grid size-10 place-items-center rounded-lg border-[3px] border-ink bg-warning shadow-pop-sm">
            <Zap aria-hidden className="size-5" strokeWidth={2.5} />
          </span>
          <span className="font-display text-t24 tracking-wide">Unbounded Raj</span>
        </Link>
        <ul className="hidden items-center gap-6 text-sm font-semibold md:flex">
          <li><a href="#engines" className="underline-offset-4 hover:underline">Engines</a></li>
          <li><a href="#tools" className="underline-offset-4 hover:underline">Tools</a></li>
          <li><a href="#how" className="underline-offset-4 hover:underline">How it works</a></li>
        </ul>
        <div className="flex items-center gap-3">
          <ThemeToggle />
          <a href="#tools" className="btn-pop bg-primary min-h-11 px-4 py-2 text-t20 shadow-pop-sm">
            Start creating
          </a>
        </div>
      </nav>
    </header>
  );
}

function RotatingWord() {
  const [i, setI] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setI((p) => (p + 1) % rotatingWords.length), 2200);
    return () => clearInterval(id);
  }, []);
  return (
    <span className="relative inline-block">
      {/* Static text for screen readers; the animated word is decorative. */}
      <span className="sr-only">posts, carousels, stories, word cards and tweets</span>
      <span
        key={i}
        aria-hidden
        className="inline-block -rotate-2 animate-pop-in whitespace-nowrap rounded-xl border-[3px] border-ink bg-primary px-3 pb-1 shadow-pop"
      >
        {rotatingWords[i]}
      </span>
    </span>
  );
}

function Starburst({ className = "" }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={`grid size-28 place-items-center bg-warning text-center font-display text-t24 leading-none text-ink ${className}`}
      style={{
        clipPath:
          "polygon(50% 0%,61% 14%,78% 6%,80% 24%,98% 25%,89% 41%,100% 54%,84% 63%,90% 81%,72% 80%,64% 97%,50% 86%,36% 97%,28% 80%,10% 81%,16% 63%,0% 54%,11% 41%,2% 25%,20% 24%,22% 6%,39% 14%)",
      }}
    >
      1-click
      <br />
      magic!
    </div>
  );
}

function HeroVisual() {
  return (
    <div aria-hidden className="relative mx-auto h-[360px] w-full max-w-md select-none sm:h-[420px]">
      <div className="halftone absolute inset-6 rounded-3xl opacity-15" />

      {/* Story card */}
      <div className="absolute left-0 top-6 w-36 rotate-[-8deg] rounded-2xl border-[3px] border-ink bg-secondary p-3 shadow-pop sm:w-48">
        <div className="flex h-56 flex-col justify-between sm:h-72 rounded-xl border-[3px] border-ink bg-surface p-4 text-ink">
          <span className="w-fit rounded-full border-2 border-ink bg-warning px-2 text-xs font-bold">STORY</span>
          <div>
            <p className="font-display text-t24 leading-none sm:text-t32">Serendipity</p>
            <p className="mt-2 text-xs leading-snug text-muted">(n.) finding something good without looking for it.</p>
          </div>
          <div className="flex gap-1">
            <span className="h-1.5 flex-1 rounded-full bg-ink" />
            <span className="h-1.5 flex-1 rounded-full bg-ink/20" />
            <span className="h-1.5 flex-1 rounded-full bg-ink/20" />
          </div>
        </div>
      </div>

      {/* Post card */}
      <div className="absolute right-0 top-0 w-48 rotate-[5deg] sm:w-60 rounded-2xl border-[3px] border-ink bg-surface p-4 shadow-pop-lg">
        <div className="grid aspect-square place-items-center rounded-xl border-[3px] border-ink bg-primary p-4">
          <p className="text-center font-display text-t24 leading-none sm:text-t32">
            Ideas are cheap.
            <br />
            <span className="text-surface [text-shadow:2px_2px_0_#111827]">Shipping isn&rsquo;t.</span>
          </p>
        </div>
        <div className="mt-3 flex items-center justify-between text-xs font-semibold">
          <span>@unboundedraj</span>
          <span className="flex gap-0.5">
            {[0, 1, 2, 3, 4].map((s) => <Star key={s} className="size-3 fill-warning" />)}
          </span>
        </div>
      </div>

      {/* Tweet card */}
      <div className="absolute bottom-0 left-4 w-56 -rotate-2 sm:left-10 sm:w-64 rounded-2xl border-[3px] border-ink bg-surface p-4 shadow-pop">
        <div className="flex items-center gap-2">
          <span className="size-8 rounded-full border-2 border-ink bg-success" />
          <div className="leading-tight">
            <p className="text-sm font-bold">Unbounded Raj</p>
            <p className="text-xs text-muted">@unboundedraj</p>
          </div>
        </div>
        <p className="mt-3 text-sm leading-snug">Made 7 posts before my coffee got cold. ☕</p>
      </div>

      <Starburst className="absolute -bottom-2 right-0 animate-wiggle" />
    </div>
  );
}

function Hero() {
  return (
    <section className="relative overflow-hidden border-b-[3px] border-ink">
      <div className="halftone pointer-events-none absolute -right-24 -top-24 size-96 rounded-full opacity-10" aria-hidden />
      <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 py-16 sm:px-6 md:py-24 lg:grid-cols-[1.15fr_1fr]">
        <div className="animate-pop-in">
          <p className="mb-6 inline-flex items-center gap-2 rounded-full border-[3px] border-ink bg-surface px-4 py-1 text-sm font-semibold shadow-pop-sm">
            <Sparkles aria-hidden className="size-4" /> Content automation platform
          </p>
          <h1 className="text-[clamp(56px,9vw,112px)] uppercase">
            Make
            <br />
            <RotatingWord />
            <br />
            that <span className="text-danger [-webkit-text-stroke:2px_var(--color-ink)]">pop.</span>
          </h1>
          <p className="mt-8 max-w-xl text-base leading-relaxed text-muted">
            Pick a template, drop in your words and export a polished post, story or tweet in seconds.
            No design tools, no blank canvas.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <a href="#tools" className="btn-pop bg-warning">
              Start creating <ArrowRight aria-hidden className="size-5" strokeWidth={3} />
            </a>
            <a href="#how" className="btn-pop bg-surface">
              How it works
            </a>
          </div>
          <dl className="mt-10 grid max-w-md grid-cols-3 gap-3">
            {[
              { k: "Templates", v: "7" },
              { k: "To export", v: "1 click" },
              { k: "Ideas", v: "Endless" },
            ].map((s) => (
              <div key={s.k} className="rounded-xl border-[3px] border-ink bg-surface px-3 py-2 shadow-pop-sm">
                <dt className="text-xs font-semibold uppercase text-muted">{s.k}</dt>
                <dd className="font-display text-t32 leading-none">{s.v}</dd>
              </div>
            ))}
          </dl>
        </div>
        <HeroVisual />
      </div>
    </section>
  );
}

function Marquee() {
  const row = [...marqueeItems, ...marqueeItems];
  return (
    <div aria-hidden className="overflow-hidden border-b-[3px] border-ink bg-warning py-3">
      <div className="flex w-max animate-marquee gap-8">
        {row.map((t, idx) => (
          <span key={idx} className="flex items-center gap-8 font-display text-t32 tracking-wide">
            {t}
            <Star className="size-6 fill-current" />
          </span>
        ))}
      </div>
    </div>
  );
}

function ToolCard({ tool }: { tool: Tool }) {
  const Icon = tool.icon;
  const inner = (
    <>
      <div className="flex items-start justify-between gap-3">
        <span className={`grid size-14 place-items-center rounded-xl border-[3px] border-ink ${toneBg[tool.tone]}`}>
          <Icon aria-hidden className="size-7" strokeWidth={2.25} />
        </span>
        <span className="rounded-full border-2 border-ink bg-paper px-3 py-0.5 text-xs font-bold uppercase">
          {tool.soon ? "Soon" : tool.kind}
        </span>
      </div>
      <h3 className="mt-6 text-t32">{tool.name}</h3>
      <p className="mt-2 text-sm leading-relaxed text-muted">{tool.description}</p>
      <span className="mt-6 inline-flex items-center gap-2 text-sm font-bold">
        {tool.soon ? "In the works" : "Open tool"}
        {!tool.soon && (
          <ArrowRight aria-hidden className="size-4 transition-transform group-hover:translate-x-1" strokeWidth={3} />
        )}
      </span>
    </>
  );

  const base = "group flex h-full flex-col rounded-2xl border-[3px] border-ink bg-surface p-6";

  if (tool.soon) {
    return (
      <div className={`${base} border-dashed opacity-70`} aria-label={`${tool.name}, coming soon`}>
        {inner}
      </div>
    );
  }

  return (
    <Link
      href={tool.path}
      className={`${base} shadow-pop transition-transform duration-150 hover:-translate-y-1 hover:rotate-[-0.6deg] hover:shadow-pop-lg active:translate-y-0.5 active:shadow-pop-sm`}
    >
      {inner}
    </Link>
  );
}

function Tools() {
  return (
    <section id="tools" className="scroll-mt-20 border-b-[3px] border-ink bg-surface">
      <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <p className="text-sm font-bold uppercase tracking-widest text-primary">The toolbox</p>
            <h2 className="mt-2 text-[clamp(44px,6vw,72px)] uppercase">Pick your weapon</h2>
          </div>
          <p className="max-w-sm text-sm leading-relaxed text-muted">
            Every tool is a ready-made template. Bring the words, we handle the layout.
          </p>
        </div>
        <ul className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {tools.map((t) => (
            <li key={t.path}>
              <ToolCard tool={t} />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function EngineCard({ engine }: { engine: Engine }) {
  const live = Boolean(engine.path);
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className={`grid size-12 place-items-center rounded-xl border-[3px] border-ink ${toneBg[engine.tone]}`}>
          <Cog aria-hidden className="size-6" strokeWidth={2.25} />
        </span>
        <span className="rounded-full border-2 border-ink bg-paper px-3 py-0.5 text-xs font-bold uppercase">
          {live ? "Live" : "Soon"}
        </span>
      </div>
      <p aria-hidden className="mt-5 font-display text-[56px] leading-none text-ink/15">
        {String(engine.id).padStart(2, "0")}
      </p>
      <h3 className="mt-1 text-t32">{engine.name}</h3>
      <p className="mt-2 text-sm leading-relaxed text-muted">
        {engine.description ?? "Details on the way."}
      </p>
      {live && (
        <span className="mt-auto inline-flex items-center gap-2 pt-6 text-sm font-bold">
          Launch engine <ArrowRight aria-hidden className="size-4 transition-transform group-hover:translate-x-1" strokeWidth={3} />
        </span>
      )}
    </>
  );

  const base = "group flex h-full flex-col rounded-2xl border-[3px] border-ink bg-surface p-5";
  return live ? (
    <Link
      href={engine.path!}
      className={`${base} shadow-pop transition-transform duration-150 hover:-translate-y-1 hover:shadow-pop-lg active:translate-y-0.5 active:shadow-pop-sm`}
    >
      {body}
    </Link>
  ) : (
    <div className={`${base} shadow-pop`} aria-label={`${engine.name}, coming soon`}>
      {body}
    </div>
  );
}

function Engines() {
  return (
    <section id="engines" className="scroll-mt-20 border-b-[3px] border-ink bg-ink text-surface">
      <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <p className="text-sm font-bold uppercase tracking-widest text-warning dark:text-amber-700">Automation engines</p>
            <h2 className="mt-2 max-w-3xl text-[clamp(40px,6vw,72px)] uppercase">
              Choose your social media automation engine
            </h2>
          </div>
          <p className="max-w-sm text-sm leading-relaxed text-surface/80">
            Each engine runs a different end-to-end workflow. More details landing soon.
          </p>
        </div>
        <ul className="mt-12 grid gap-6 text-ink sm:grid-cols-2 lg:grid-cols-5">
          {engines.map((e) => (
            <li key={e.id}>
              <EngineCard engine={e} />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function HowItWorks() {
  return (
    <section id="how" className="scroll-mt-20 border-b-[3px] border-ink">
      <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <p className="text-sm font-bold uppercase tracking-widest text-danger dark:text-red-400">How it works</p>
        <h2 className="mt-2 text-[clamp(44px,6vw,72px)] uppercase">Three steps. That&rsquo;s it.</h2>
        <ol className="mt-12 grid gap-8 md:grid-cols-3">
          {steps.map((s, idx) => {
            const Icon = s.icon;
            return (
              <li
                key={s.n}
                className={`relative rounded-2xl border-[3px] border-ink bg-surface p-6 shadow-pop ${
                  idx === 1 ? "md:translate-y-6 md:rotate-1" : idx === 2 ? "md:-rotate-1" : "md:-rotate-1"
                }`}
              >
                <span className={`absolute -top-5 left-6 rounded-lg border-[3px] border-ink px-3 font-display text-t24 ${toneBg[s.tone]}`}>
                  {s.n}
                </span>
                <Icon aria-hidden className="mt-4 size-9" strokeWidth={2} />
                <h3 className="mt-4 text-t32">{s.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted">{s.body}</p>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

function CTA() {
  return (
    <section className="relative overflow-hidden border-b-[3px] border-ink bg-primary">
      <div className="halftone pointer-events-none absolute inset-0 opacity-15" aria-hidden />
      <div className="relative mx-auto flex max-w-6xl flex-col items-center gap-8 px-4 py-20 text-center sm:px-6">
        <h2 className="text-[clamp(48px,8vw,96px)] uppercase">
          Your feed called.
          <br />
          It wants more.
        </h2>
        <a href="#tools" className="btn-pop bg-warning">
          Make something now <ArrowRight aria-hidden className="size-5" strokeWidth={3} />
        </a>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="bg-ink text-surface">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-4 py-8 text-sm sm:flex-row sm:px-6">
        <p className="font-display text-t24 tracking-wide">Unbounded Raj</p>
        <p className="text-surface/80">© {new Date().getFullYear()} Unbounded Raj · Streamlining creativity, one template at a time.</p>
      </div>
    </footer>
  );
}

export default function Home() {
  return (
    <div className="theme-creative min-h-screen">
      <a
        href="#tools"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:border-[3px] focus:border-ink focus:bg-warning focus:px-4 focus:py-2"
      >
        Skip to tools
      </a>
      <Nav />
      <main>
        <Hero />
        <Marquee />
        <Engines />
        <Tools />
        <HowItWorks />
        <CTA />
      </main>
      <Footer />
    </div>
  );
}
