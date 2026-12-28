// Mask catalogue. Every mask fully covers the face; while a covering mask is selected,
// the renderer hides the whole frame whenever it can't guarantee coverage.

export type Lens = {
  id: string;
  name: string;
  /** Chip visual: CSS background, or an emoji for helmets. */
  swatch?: string;
  emoji?: string;
  needsFace: boolean;
  /** Promises full face coverage (enables the privacy shield). */
  cover: boolean;
  /** 3D effect id: a mask in three/masks.ts or a helmet in three/helmets.ts. */
  fx?: string;
  /** Pixelate the face instead of drawing a mask. */
  mosaic?: boolean;
  /** Helmets cover hair by themselves; the hood toggle doesn't apply. */
  helmet?: boolean;
};

const mask = (id: string, name: string, swatch: string): Lens => ({ id, name, swatch, needsFace: true, cover: true, fx: id });

export const LENSES: Lens[] = [
  mask("chrome", "Chrome", "radial-gradient(circle at 35% 30%,#ffffff,#9ca3af 45%,#1f2937 80%,#e5e7eb)"),
  mask("gilded", "Gilded", "radial-gradient(circle at 35% 30%,#fff3c4,#e0a93b 45%,#7a5410)"),
  mask("porcelain", "Porcelain", "radial-gradient(circle at 35% 30%,#ffffff,#f1ece2 55%,#c9a227 90%)"),
  mask("marble", "Marble", "linear-gradient(135deg,#f5f5f4 40%,#a8a29e 45%,#f5f5f4 50%,#d6d3d1)"),
  mask("carbon", "Carbon", "linear-gradient(90deg,#0a0a0a 35%,#22d3ee 50%,#0a0a0a 65%)"),
  mask("lava", "Lava Rock", "radial-gradient(circle,#ff7a00 8%,#1c1714 30%,#ff5a00 34%,#1c1714 40%)"),
  mask("crystal", "Crystal", "conic-gradient(#bfe9ff,#e0e7ff,#a5f3fc,#f5d0fe,#bfe9ff)"),
  mask("hologram", "Hologram", "repeating-linear-gradient(0deg,#04121a 0 5px,#22d3ee 5px 6px)"),
  mask("bronze", "Bronze", "radial-gradient(circle at 35% 30%,#d9a066,#8c5a2b 50%,#4c8c78)"),
  mask("wood", "Carved Wood", "repeating-linear-gradient(170deg,#8a5a32 0 6px,#6e4424 6px 9px)"),
  { id: "astronaut", name: "Astronaut", emoji: "🧑‍🚀", needsFace: true, cover: true, fx: "astronaut", helmet: true },
  { id: "rider", name: "Rider", emoji: "🏍️", needsFace: true, cover: true, fx: "rider", helmet: true },
  { id: "mosaic", name: "Mosaic", swatch: "conic-gradient(#9ca3af 0 25%,#4b5563 0 50%,#9ca3af 0 75%,#4b5563 0)", needsFace: true, cover: true, mosaic: true },
  { id: "none", name: "No mask", emoji: "🚫", needsFace: false, cover: false },
];

export const LENSES_BY_ID = new Map(LENSES.map((l) => [l.id, l]));
export const DEFAULT_LENS = "chrome";
