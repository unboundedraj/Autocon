"use client";

import { useRef, useState } from "react";
import { Check, Download, Trash2, Upload } from "lucide-react";
import { exportText, importHistory, type Entry } from "@/engines/posts/store";
import { Notice, Panel, box, small } from "./ui";

export default function History({ history, onChange, onClose }: { history: Entry[]; onChange: (h: Entry[]) => void; onClose: () => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const download = () => {
    const url = URL.createObjectURL(new Blob([exportText(history)], { type: "application/json" }));
    Object.assign(document.createElement("a"), { href: url, download: `engine-1-history-${new Date().toISOString().slice(0, 10)}.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const read = async (f?: File) => {
    if (!f) return;
    try {
      const r = importHistory(await f.text(), history);
      onChange(r.history);
      setNote({ text: `Imported. ${r.added} new.` });
    } catch (e) { setNote({ text: (e as Error).message, bad: true }); }
    if (file.current) file.current.value = "";
  };
  return (
    <Panel title="History" onClose={onClose}>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={small} onClick={download} disabled={!history.length}><Download aria-hidden className="size-4" /> Export history</button>
        <button type="button" className={small} onClick={() => file.current?.click()}><Upload aria-hidden className="size-4" /> Import history</button>
        <input ref={file} type="file" accept="application/json,.json" className="hidden" aria-label="History file" onChange={(e) => read(e.target.files?.[0])} />
      </div>
      <p className="mt-3 text-xs leading-relaxed text-muted">Kept in this browser only, so clearing its data deletes it. Topics from the last 90 days are left out of new searches.</p>
      {note && <div className="mt-3"><Notice role="status" tone={note.bad ? "danger" : "success"}>{note.text}</Notice></div>}
      <ul className="mt-4 space-y-2">
        {!history.length && <li className="text-sm">Nothing here yet.</li>}
        {history.map((e) => (
          <li key={e.id} className={`${box} flex flex-wrap items-center justify-between gap-2 p-3 text-sm`}>
            <span className="min-w-0 flex-1 basis-60 break-words"><b>{e.headline}</b><br /><span className="text-xs text-muted">{e.outcome === "posted" ? "Posted" : e.outcome === "skipped" ? "Skipped" : "Saved"} · {new Date(e.at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}{e.general ? " · General prompt" : ""}</span></span>
            <span className="flex gap-2">
              {e.outcome !== "posted" && <button type="button" className={small} onClick={() => onChange(history.map((x) => (x.id === e.id ? { ...x, outcome: "posted", at: new Date().toISOString() } : x)))}><Check aria-hidden className="size-4" /> Posted</button>}
              <button type="button" className={small} aria-label={`Remove ${e.headline}`} onClick={() => onChange(history.filter((x) => x.id !== e.id))}><Trash2 aria-hidden className="size-4" /></button>
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
