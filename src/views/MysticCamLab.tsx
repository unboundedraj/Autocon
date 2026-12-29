"use client";

// Development-only test page for Mystic Cam (see src/engines/camera/lab).
import { useEffect, useRef, useState } from "react";
import { LAB_LENSES, Lab, SHOTS, STRESS } from "@/engines/camera/lab/lab";

export default function MysticCamLab() {
  const host = useRef<HTMLDivElement>(null);
  const lab = useRef<Lab | null>(null);
  const [ready, setReady] = useState(false);
  const [lens, setLens] = useState("all");
  const [report, setReport] = useState("");

  useEffect(() => {
    const l = new Lab();
    lab.current = l;
    (window as unknown as { __lab?: unknown }).__lab = { lab: l, SHOTS, STRESS, ids: LAB_LENSES.map((x) => x.id) };
    let alive = true;
    l.ready().then(() => alive && setReady(true));
    return () => {
      alive = false;
      l.dispose();
    };
  }, []);

  const ids = lens === "all" ? LAB_LENSES.map((l) => l.id) : [lens];
  const draw = async () => {
    setReport("Rendering…");
    const c = await lab.current!.sheet(ids, SHOTS, lens === "all" ? 0.4 : 0.8);
    host.current!.replaceChildren(c);
    setReport("");
  };

  return (
    <main className="min-h-dvh bg-white p-4 text-black">
      <h1 className="text-xl font-bold">Mystic Cam lab</h1>
      <div className="my-3 flex flex-wrap items-center gap-2 text-sm">
        <select className="border p-1" value={lens} onChange={(e) => setLens(e.target.value)} aria-label="Mask">
          <option value="all">All masks</option>
          {LAB_LENSES.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <button type="button" className="border px-2 py-1 disabled:opacity-40" disabled={!ready} onClick={draw}>Contact sheet</button>
        <button type="button" className="border px-2 py-1 disabled:opacity-40" disabled={!ready} onClick={async () => setReport(JSON.stringify(await lab.current!.coverage(ids, [...SHOTS, ...STRESS]), null, 1))}>Coverage test</button>
        <button type="button" className="border px-2 py-1 disabled:opacity-40" disabled={!ready} onClick={async () => { const out = []; for (const i of ids) out.push({ i, msPerFrame: await lab.current!.speed(i) }); setReport(JSON.stringify(out)); }}>Speed</button>
        <span>{ready ? "Ready" : "Loading 3D…"}</span>
      </div>
      {report && <pre className="mb-3 whitespace-pre-wrap text-xs">{report}</pre>}
      <div ref={host} className="overflow-auto" />
    </main>
  );
}
