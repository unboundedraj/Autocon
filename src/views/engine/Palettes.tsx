"use client";

import { Check, Shuffle } from "lucide-react";
import { PALETTES, surprise, type Palette } from "@/engines/posts/palettes";
import { small } from "./ui";

/** Every palette as a small sample post. */
export function PaletteGrid({ value, recent, onPick, compact }: { value: number; recent: number[]; onPick: (id: number) => void; compact?: boolean }) {
  return (
    <div>
      <button type="button" className={small} onClick={() => onPick(surprise([...recent, value]))}><Shuffle aria-hidden className="size-4" /> Surprise me</button>
      <ul className={`mt-3 grid gap-3 ${compact ? "grid-cols-3 sm:grid-cols-4" : "grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8"}`}>
        {PALETTES.map((p) => <li key={p.id}><Sample p={p} on={p.id === value} recent={recent.includes(p.id)} onPick={() => onPick(p.id)} /></li>)}
      </ul>
    </div>
  );
}

function Sample({ p, on, recent, onPick }: { p: Palette; on: boolean; recent: boolean; onPick: () => void }) {
  return (
    <button type="button" aria-pressed={on} aria-label={`${p.name}${recent ? ", used recently" : ""}`} onClick={onPick} className={`relative block w-full overflow-hidden rounded-lg border-[3px] border-ink text-left transition-transform hover:-translate-y-0.5 ${on ? "shadow-pop-sm outline-3 outline-offset-2 outline-primary" : ""}`} style={{ background: p.bg, color: p.text }}>
      <span aria-hidden className="block h-9" style={{ background: `linear-gradient(to bottom, ${p.accent}66, ${p.bg})` }} />
      <span className="block px-2 pb-2">
        <span aria-hidden className="inline-block px-1 text-[8px] font-bold leading-[14px]" style={{ background: p.accent, color: p.bg }}>TAG</span>
        <span className="mt-1 block min-h-[3.6em] break-words text-[11px] font-bold leading-tight">{p.name.split(" ").map((w, i, a) => <span key={i} style={i === a.length - 1 ? { color: p.accent } : undefined}>{w} </span>)}</span>
      </span>
      {recent && <span className="absolute left-1 top-1 rounded bg-white px-1 text-[9px] font-bold text-gray-900">Used</span>}
      {on && <span aria-hidden className="absolute right-1 top-1 grid size-5 place-items-center rounded-full bg-white text-gray-900"><Check className="size-3.5" strokeWidth={3} /></span>}
    </button>
  );
}

export const Swatch = ({ p }: { p: Palette }) => (
  <span aria-hidden className="inline-flex overflow-hidden rounded border-2 border-ink">{[p.bg, p.accent, p.text].map((c) => <span key={c} className="size-4" style={{ background: c }} />)}</span>
);
