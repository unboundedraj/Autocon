"use client";

import { useState } from "react";
import { Save } from "lucide-react";
import { paletteById } from "@/engines/posts/palettes";
import { flagsIn, generalPrompt } from "@/engines/posts/rules";
import { LIMITS, type Channel, type Identity, type Style } from "@/engines/posts/types";
import { PaletteGrid } from "./Palettes";
import { ChannelSwitch, Choice, CopyButton, Notice, Panel, box, field, small } from "./ui";

export type GeneralState = { idea: string; palette: number; style: Style; channel: Channel; confirmed: boolean };

/** A ready prompt for anything. Built here in the browser: no Groq, no network. */
export default function General({ page, state, onChange, recent, onSave, onClose }: { page: Identity; state: GeneralState; onChange: (s: GeneralState) => void; recent: number[]; onSave: (title: string, palette: number) => void; onClose: () => void }) {
  const [title, setTitle] = useState(""), [saved, setSaved] = useState("");
  const set = (p: Partial<GeneralState>) => onChange({ ...state, ...p });
  const flags = flagsIn(state.idea), risky = flags.politics !== "no" || flags.living !== "no";
  const locked = flags.living === "yes" || (risky && !state.confirmed);
  const prompt = generalPrompt({ page, channel: state.channel, palette: paletteById(state.palette), style: locked ? "illustrated" : state.style, idea: state.idea });

  return (
    <Panel title="General prompt" onClose={onClose}>
      <div className="grid gap-6 md:grid-cols-2">
        <div className="min-w-0 space-y-5">
          <div>
            <label htmlFor="idea" className="text-sm font-bold">My idea (optional)</label>
            <textarea id="idea" rows={5} maxLength={LIMITS.idea} value={state.idea} onChange={(e) => set({ idea: e.target.value, confirmed: false })} placeholder="Leave empty, or describe the post" className={`${field} mt-2`} />
            <p className="text-right text-xs text-muted">{state.idea.length} / {LIMITS.idea}</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Choice label="Picture style" value={locked ? "illustrated" : state.style} disabled={locked} onChange={(style) => set({ style })} options={[["realistic", "Realistic"], ["illustrated", "Illustrated"]]} />
            <ChannelSwitch value={state.channel} onChange={(channel) => set({ channel })} />
          </div>
          {risky && (
            <Notice>
              {flags.living === "yes" ? "This names a living public figure, so it must be an illustration." : (
                <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={state.confirmed} onChange={(e) => set({ confirmed: e.target.checked })} /><span>This may be current politics or news, so it is an illustration. I confirm it is neither, and involves no living public figure.</span></label>
              )}
            </Notice>
          )}
          <div>
            <p className="mb-2 text-sm font-bold">Palette</p>
            <PaletteGrid compact value={state.palette} recent={recent} onPick={(palette) => set({ palette })} />
          </div>
        </div>
        <div className="min-w-0 space-y-4 max-md:-order-1">
          <CopyButton big text={prompt} label="Copy prompt" />
          <pre data-testid="general-prompt" className={`${box} max-h-[46dvh] overflow-auto whitespace-pre-wrap break-words p-4 font-body text-xs leading-relaxed max-md:max-h-52`}>{prompt}</pre>
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); onSave(title.trim(), state.palette); setSaved(title.trim()); setTitle(""); }}>
            <label className="min-w-0 flex-1 text-sm font-bold">Save to history (optional)<input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="Title of the post" className={`${field} mt-2 font-normal`} /></label>
            <button type="submit" disabled={!title.trim()} className={small}><Save aria-hidden className="size-4" /> Save</button>
          </form>
          {saved && <p role="status" className="text-sm">Saved “{saved}”. Open History to mark it Posted.</p>}
        </div>
      </div>
    </Panel>
  );
}
