// Background effects driven by person segmentation (see BACKGROUND_FS).

export type Background = {
  id: string;
  name: string;
  swatch: string;
  /** 0 = off, 1 blur, 2 colour pop, 3 procedural, 4 uploaded image, 5 aura */
  mode: 0 | 1 | 2 | 3 | 4 | 5;
  style?: number;
};

export const BACKGROUNDS: Background[] = [
  { id: "none", name: "Off", swatch: "linear-gradient(135deg,#e5e7eb,#9ca3af)", mode: 0 },
  { id: "portrait", name: "Portrait", swatch: "radial-gradient(circle,#fff 20%,#94a3b8)", mode: 1 },
  { id: "colorpop", name: "Color Pop", swatch: "linear-gradient(90deg,#6b7280 50%,#f43f5e 50%)", mode: 2 },
  { id: "aura", name: "Aura", swatch: "radial-gradient(circle,#111827 35%,#a855f7 60%,#22d3ee)", mode: 5 },
  { id: "studio", name: "Studio", swatch: "radial-gradient(circle at 50% 30%,#fafaf9,#a8a29e)", mode: 3, style: 0 },
  { id: "sunset", name: "Sunset", swatch: "linear-gradient(180deg,#4c1d95,#fb7185,#fcd34d)", mode: 3, style: 1 },
  { id: "comicburst", name: "Comic Burst", swatch: "repeating-conic-gradient(#3b82f6 0 15deg,#facc15 0 30deg)", mode: 3, style: 2 },
  { id: "space", name: "Deep Space", swatch: "radial-gradient(circle at 70% 30%,#6b21a8,#020617)", mode: 3, style: 3 },
  { id: "synth", name: "Synthwave", swatch: "linear-gradient(180deg,#f472b6,#1e1b4b 55%,#22d3ee)", mode: 3, style: 4 },
  { id: "candy", name: "Candy", swatch: "linear-gradient(135deg,#f9a8d4,#a5b4fc,#99f6e4)", mode: 3, style: 5 },
  { id: "custom", name: "Your Photo", swatch: "repeating-linear-gradient(45deg,#e5e7eb 0 6px,#fff 6px 12px)", mode: 4 },
];

export const BACKGROUNDS_BY_ID = new Map(BACKGROUNDS.map((b) => [b.id, b]));
