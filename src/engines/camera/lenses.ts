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
  /** 3D effect id: a mask in three/masks.ts, a helmet in three/helmets.ts or a character in three/avatars.ts. */
  fx?: string;
  /** Pixelate the face instead of drawing a mask. */
  mosaic?: boolean;
  /** Helmets and character heads cover hair by themselves; the hood toggle doesn't apply. */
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
  mask("obsidian", "Obsidian", "radial-gradient(circle at 35% 30%,#6b5b95,#0b0b0f 45%,#000)"),
  mask("jade", "Jade", "radial-gradient(circle at 35% 30%,#d1fae5,#3f9a6e 50%,#1f5d42)"),
  mask("rosegold", "Rose Gold", "radial-gradient(circle at 35% 30%,#fff1ec,#f0b8a8 45%,#a8665a)"),
  mask("ice", "Ice", "radial-gradient(circle at 35% 30%,#ffffff,#bae6fd 50%,#60a5fa)"),
  mask("neon", "Neon Wire", "repeating-linear-gradient(45deg,#050208 0 5px,#d946ef 5px 6px,#050208 6px 10px,#22d3ee 10px 11px)"),
  { id: "fox", name: "Fox", emoji: "🦊", needsFace: true, cover: true, fx: "fox" },
  { id: "skull", name: "Skull", emoji: "💀", needsFace: true, cover: true, fx: "skull" },
  { id: "dragon", name: "Dragon", emoji: "🐉", needsFace: true, cover: true, fx: "dragon" },
  { id: "alien", name: "Alien", emoji: "👽", needsFace: true, cover: true, fx: "alien" },
  { id: "volto", name: "Volto", emoji: "🎭", needsFace: true, cover: true, fx: "volto" },
  mask("noh", "Noh", "radial-gradient(circle at 50% 40%,#f4efe4 55%,#b91c1c 56% 62%,#f4efe4 63%)"),
  mask("kumadori", "Kumadori", "linear-gradient(135deg,#f8f5f0 35%,#c81e1e 36% 46%,#f8f5f0 47%)"),
  mask("totem", "Totem", "repeating-linear-gradient(0deg,#7a4e2d 0 6px,#0f766e 6px 9px,#7a4e2d 9px 14px,#b91c1c 14px 17px)"),
  { id: "sunny", name: "Sunny", emoji: "👩", needsFace: true, cover: true, fx: "sunny", helmet: true },
  { id: "leo", name: "Leo", emoji: "🧔", needsFace: true, cover: true, fx: "leo", helmet: true },
  { id: "zoe", name: "Zoe", emoji: "👩🏾", needsFace: true, cover: true, fx: "zoe", helmet: true },
  { id: "max", name: "Max", emoji: "🧑🏿‍🦱", needsFace: true, cover: true, fx: "max", helmet: true },
  { id: "nana", name: "Nana", emoji: "👵", needsFace: true, cover: true, fx: "nana", helmet: true },
  { id: "vlad", name: "Vlad", emoji: "🧛", needsFace: true, cover: true, fx: "vlad", helmet: true },
  { id: "zombie", name: "Zombie", emoji: "🧟", needsFace: true, cover: true, fx: "zombie", helmet: true },
  { id: "kitty", name: "Kitty", emoji: "🐱", needsFace: true, cover: true, fx: "kitty", helmet: true },
  { id: "panda", name: "Panda", emoji: "🐼", needsFace: true, cover: true, fx: "panda", helmet: true },
  { id: "puppy", name: "Puppy", emoji: "🐶", needsFace: true, cover: true, fx: "puppy", helmet: true },
  { id: "bunny", name: "Bunny", emoji: "🐰", needsFace: true, cover: true, fx: "bunny", helmet: true },
  { id: "bear", name: "Bear", emoji: "🐻", needsFace: true, cover: true, fx: "bear", helmet: true },
  { id: "lion", name: "Lion", emoji: "🦁", needsFace: true, cover: true, fx: "lion", helmet: true },
  { id: "tiger", name: "Tiger", emoji: "🐯", needsFace: true, cover: true, fx: "tiger", helmet: true },
  { id: "frog", name: "Frog", emoji: "🐸", needsFace: true, cover: true, fx: "frog", helmet: true },
  { id: "koala", name: "Koala", emoji: "🐨", needsFace: true, cover: true, fx: "koala", helmet: true },
  { id: "owl", name: "Owl", emoji: "🦉", needsFace: true, cover: true, fx: "owl", helmet: true },
  { id: "monster", name: "Monster", emoji: "👾", needsFace: true, cover: true, fx: "monster", helmet: true },
  { id: "ghost", name: "Ghost", emoji: "👻", needsFace: true, cover: true, fx: "ghost", helmet: true },
  { id: "pumpkin", name: "Pumpkin", emoji: "🎃", needsFace: true, cover: true, fx: "pumpkin", helmet: true },
  { id: "robot", name: "Robot", emoji: "🤖", needsFace: true, cover: true, fx: "robot", helmet: true },
  { id: "astronaut", name: "Astronaut", emoji: "🧑‍🚀", needsFace: true, cover: true, fx: "astronaut", helmet: true },
  { id: "rider", name: "Rider", emoji: "🏍️", needsFace: true, cover: true, fx: "rider", helmet: true },
  { id: "mosaic", name: "Mosaic", swatch: "conic-gradient(#9ca3af 0 25%,#4b5563 0 50%,#9ca3af 0 75%,#4b5563 0)", needsFace: true, cover: true, mosaic: true },
  { id: "none", name: "No mask", emoji: "🚫", needsFace: false, cover: false },
];

export const LENSES_BY_ID = new Map(LENSES.map((l) => [l.id, l]));
export const DEFAULT_LENS = "chrome";
