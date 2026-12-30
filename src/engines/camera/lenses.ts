// Mask catalogue. Every mask fully covers the face; while a covering mask is selected,
// the renderer hides the whole frame whenever it can't guarantee coverage.

export type Lens = {
  id: string;
  name: string;
  /** Chip visual: CSS background, or an emoji. */
  swatch?: string;
  emoji?: string;
  needsFace: boolean;
  /** Promises full face coverage (enables the privacy shield). */
  cover: boolean;
  /** 3D effect id: a mask in three/masks.ts or a character in three/avatars.ts. */
  fx?: string;
  /** Pixelate the face instead of drawing a mask. */
  mosaic?: boolean;
  /** Character heads cover hair by themselves; the hood toggle doesn't apply. */
  helmet?: boolean;
};

const mask = (id: string, name: string, swatch: string): Lens => ({ id, name, swatch, needsFace: true, cover: true, fx: id });

/** Cartoon people in three/people.ts. */
const person = (id: string, name: string, emoji: string): Lens => ({ id, name, emoji, needsFace: true, cover: true, fx: id, helmet: true });

export const LENSES: Lens[] = [
  mask("chrome", "Chrome", "radial-gradient(circle at 35% 30%,#ffffff,#9ca3af 45%,#1f2937 80%,#e5e7eb)"),
  mask("gilded", "Gilded", "radial-gradient(circle at 35% 30%,#fff3c4,#e0a93b 45%,#7a5410)"),
  mask("porcelain", "Porcelain", "radial-gradient(circle at 35% 30%,#ffffff,#f1ece2 55%,#c9a227 90%)"),
  mask("marble", "Marble", "linear-gradient(135deg,#f5f5f4 40%,#a8a29e 45%,#f5f5f4 50%,#d6d3d1)"),
  mask("carbon", "Carbon", "linear-gradient(90deg,#0a0a0a 35%,#22d3ee 50%,#0a0a0a 65%)"),
  mask("lava", "Lava Rock", "radial-gradient(circle,#ff7a00 8%,#1c1714 30%,#ff5a00 34%,#1c1714 40%)"),
  { id: "custom", name: "Custom", emoji: "🎨", needsFace: true, cover: true, fx: "custom" },
  mask("crystal", "Crystal", "conic-gradient(#bfe9ff,#e0e7ff,#a5f3fc,#f5d0fe,#bfe9ff)"),
  mask("hologram", "Hologram", "repeating-linear-gradient(0deg,#04121a 0 5px,#22d3ee 5px 6px)"),
  mask("bronze", "Bronze", "radial-gradient(circle at 35% 30%,#d9a066,#8c5a2b 50%,#4c8c78)"),
  mask("obsidian", "Obsidian", "radial-gradient(circle at 35% 30%,#6b5b95,#0b0b0f 45%,#000)"),
  mask("jade", "Jade", "radial-gradient(circle at 35% 30%,#d1fae5,#3f9a6e 50%,#1f5d42)"),
  mask("ice", "Ice", "radial-gradient(circle at 35% 30%,#ffffff,#bae6fd 50%,#60a5fa)"),
  mask("neon", "Neon Wire", "repeating-linear-gradient(45deg,#050208 0 5px,#d946ef 5px 6px,#050208 6px 10px,#22d3ee 10px 11px)"),
  { id: "skull", name: "Skull", emoji: "💀", needsFace: true, cover: true, fx: "skull" },
  { id: "alien", name: "Alien", emoji: "👽", needsFace: true, cover: true, fx: "alien" },
  { id: "volto", name: "Volto", emoji: "🎭", needsFace: true, cover: true, fx: "volto" },
  mask("noh", "Noh", "radial-gradient(circle at 50% 40%,#f4efe4 55%,#b91c1c 56% 62%,#f4efe4 63%)"),
  mask("kumadori", "Kumadori", "linear-gradient(135deg,#f8f5f0 35%,#c81e1e 36% 46%,#f8f5f0 47%)"),
  mask("totem", "Totem", "repeating-linear-gradient(0deg,#7a4e2d 0 6px,#0f766e 6px 9px,#7a4e2d 9px 14px,#b91c1c 14px 17px)"),
  person("kabir", "Kabir", "🧔🏽"),
  person("zoya", "Zoya", "👩🏽‍🦱"),
  person("theo", "Theo", "👨🏻‍🦰"),
  person("amara", "Amara", "👩🏿‍🦱"),
  person("hana", "Hana", "👩🏻"),
  person("gus", "Gus", "👨🏼‍🦳"),
  person("dev", "Dev", "😷"),
  person("mina", "Mina", "👩🏻‍🦱"),
  person("freya", "Freya", "👱🏻‍♀️"),
  person("milo", "Milo", "🧢"),
  person("tara", "Tara", "👧🏽"),
  person("isla", "Isla", "🎀"),
  person("leo", "Leo", "🤓"),
  person("nora", "Nora", "💁🏽‍♀️"),
  { id: "fox", name: "Fox", emoji: "🦊", needsFace: true, cover: true, fx: "fox", helmet: true },
  { id: "pumpkin", name: "Pumpkin", emoji: "🎃", needsFace: true, cover: true, fx: "pumpkin", helmet: true },
  { id: "robot", name: "Robot", emoji: "🤖", needsFace: true, cover: true, fx: "robot", helmet: true },
  { id: "mosaic", name: "Mosaic", swatch: "conic-gradient(#9ca3af 0 25%,#4b5563 0 50%,#9ca3af 0 75%,#4b5563 0)", needsFace: true, cover: true, mosaic: true },
  { id: "none", name: "No mask", emoji: "🚫", needsFace: false, cover: false },
];

export const LENSES_BY_ID = new Map(LENSES.map((l) => [l.id, l]));
export const DEFAULT_LENS = "lava";

// ------------------------------------------------------------------ custom mask

export const CUSTOM_PATTERNS = [
  { id: "solid", name: "Plain" },
  { id: "stripes", name: "Stripes" },
  { id: "dots", name: "Polka dots" },
  { id: "checks", name: "Checks" },
  { id: "zigzag", name: "Zigzag" },
  { id: "camo", name: "Camo" },
  { id: "tiger", name: "Tiger" },
  { id: "hexagons", name: "Honeycomb" },
  { id: "scales", name: "Scales" },
  { id: "stars", name: "Stars" },
  { id: "swirls", name: "Swirls" },
] as const;
export type CustomPattern = (typeof CUSTOM_PATTERNS)[number]["id"];
/** The custom mask's look: mask colour, pattern and pattern colour. */
export type CustomSpec = { pattern: CustomPattern; base: string; ink: string };
export const DEFAULT_CUSTOM: CustomSpec = { pattern: "stripes", base: "#1d4ed8", ink: "#facc15" };
