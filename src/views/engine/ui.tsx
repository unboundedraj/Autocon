"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Copy, ExternalLink, Loader2, X } from "lucide-react";
import type { Channel, Source } from "@/engines/posts/types";
import { hostOf, httpsLink } from "@/engines/posts/text";

export const box = "rounded-2xl border-[3px] border-ink bg-surface shadow-pop-sm";
export const field = "w-full rounded-xl border-[3px] border-ink bg-paper px-3 py-2 text-sm leading-relaxed placeholder:text-muted/70 focus:outline-none";
export const small = "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border-2 border-ink bg-surface px-3 py-1 text-sm font-semibold hover:bg-paper disabled:cursor-not-allowed disabled:opacity-50";

export function CopyButton({ text, label, big, disabled }: { text: string; label: string; big?: boolean; disabled?: boolean }) {
  const [state, setState] = useState<"" | "done" | "failed">("");
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setState("done"); } catch { setState("failed"); }
    setTimeout(() => setState(""), 2000);
  };
  const Icon = state === "done" ? Check : Copy;
  return (
    <button type="button" onClick={copy} disabled={disabled} className={big ? "btn-pop w-full justify-center bg-primary text-gray-900 sm:w-auto" : small}>
      <Icon aria-hidden className={big ? "size-5" : "size-4"} />
      <span aria-live="polite">{state === "done" ? "Copied" : state === "failed" ? "Copy failed: select it" : label}</span>
    </button>
  );
}

export function Notice({ tone = "warning", children, role }: { tone?: "warning" | "danger" | "success"; children: ReactNode; role?: "alert" | "status" }) {
  const edge = { warning: "border-warning", danger: "border-danger", success: "border-success" }[tone];
  return <div role={role} className={`rounded-xl border-[3px] bg-surface p-3 text-sm leading-relaxed ${edge}`}>{children}</div>;
}
export const Busy = ({ children }: { children: ReactNode }) => <p role="status" className="flex items-center gap-2 text-sm font-semibold"><Loader2 aria-hidden className="size-4 shrink-0 animate-spin" /> {children}</p>;

export function Choice<T extends string>({ value, options, onChange, label, disabled }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string; disabled?: boolean }) {
  return (
    <div role="group" aria-label={label} className="inline-flex overflow-hidden rounded-lg border-2 border-ink">
      {options.map(([v, name]) => (
        <button key={v} type="button" aria-pressed={v === value} disabled={disabled} onClick={() => onChange(v)} className={`min-h-9 px-3 text-sm font-semibold disabled:opacity-50 ${v === value ? "bg-ink text-surface" : "bg-surface hover:bg-paper"}`}>{name}</button>
      ))}
    </div>
  );
}
export const ChannelSwitch = ({ value, onChange }: { value: Channel; onChange: (v: Channel) => void }) => <Choice label="Handle on the image" value={value} onChange={onChange} options={[["instagram", "Instagram"], ["x", "X"]]} />;

export function Sources({ list }: { list: Source[] }) {
  const safe = list.filter((s) => httpsLink(s.url));
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {safe.map((s) => (
        <li key={s.url} className="min-w-0 max-w-full">
          <a href={s.url} target="_blank" rel="noopener noreferrer nofollow" title={s.title} className="inline-flex max-w-full items-center gap-1 font-semibold underline underline-offset-2">
            <ExternalLink aria-hidden className="size-3 shrink-0" /> <span className="truncate">{hostOf(s.url)}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** A panel over the page. The page underneath keeps its state. */
export function Panel({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    document.documentElement.style.overflow = "hidden";
    return () => { document.documentElement.style.overflow = ""; };
  }, []);
  return (
    <dialog ref={ref} onClose={onClose} onClick={(e) => e.target === e.currentTarget && onClose()} aria-label={title} className="m-auto max-h-[92dvh] w-[min(960px,calc(100vw-16px))] overflow-hidden rounded-2xl border-[3px] border-ink bg-paper p-0 text-ink backdrop:bg-black/60">
      <div className="flex max-h-[91dvh] flex-col">
        <div className="flex items-center justify-between gap-4 border-b-[3px] border-ink bg-surface px-4 py-3">
          <h2 className="text-t32 uppercase">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className={small}><X aria-hidden className="size-4" /></button>
        </div>
        <div className="overflow-y-auto p-4 sm:p-6">{children}</div>
      </div>
    </dialog>
  );
}
