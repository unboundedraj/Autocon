export type Palette = { id: number; name: string; bg: string; accent: string; text: string };

/** Relative luminance contrast, as WCAG defines it. */
export function contrast(a: string, b: string) {
  const light = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// To add a palette, add a line: name, background, accent, text. Text needs 7:1 contrast against the
// background and the accent 4.5:1; the build stops with a message if a palette falls short.
const ROWS: [string, string, string, string][] = [
  ["Midnight and marigold", "#10131F", "#FFB21A", "#FFF8EA"],
  ["Ink and vermilion", "#141414", "#FF4B2E", "#FFFFFF"],
  ["Peacock and mint", "#04383B", "#7FE7C4", "#F4FFF9"],
  ["Royal plum", "#2A0F3D", "#FF8AD8", "#FFF3FC"],
  ["Deep ocean", "#06264A", "#4FD1FF", "#F0FAFF"],
  ["Monsoon forest", "#0E2F1F", "#B6F05A", "#F7FFE9"],
  ["Maroon and gold", "#3D0A14", "#F2C14E", "#FFF6E3"],
  ["Cocoa and peach", "#2E1B14", "#FFA873", "#FFF3EA"],
  ["Indigo and lemon", "#1B1464", "#FFE94A", "#FFFFFF"],
  ["Charcoal and turquoise", "#1E2328", "#2EE6C5", "#F5FAFA"],
  ["Neon night", "#0B0B14", "#C6FF3D", "#FFFFFF"],
  ["Electric violet", "#1A0B3B", "#A78BFF", "#F6F2FF"],
  ["Rust and sand", "#4A1C0C", "#FFC48A", "#FFF4E6"],
  ["Slate and coral", "#1F2A3A", "#FF8370", "#F7F9FC"],
  ["Olive and butter", "#2B2E12", "#FFE08A", "#FFFCEB"],
  ["Berry and rose", "#3B0A2A", "#FF9DB8", "#FFF1F5"],
  ["Graphite and sky", "#22262B", "#8CC8FF", "#FFFFFF"],
  ["Tricolour dusk", "#0A1F3C", "#FF9F43", "#FFFFFF"],
  ["Cream and tomato", "#FFF6E5", "#C5290F", "#1E1A17"],
  ["Paper and cobalt", "#FAFAF5", "#1D3FD1", "#14161C"],
  ["Mint and forest", "#E6F8EE", "#0B6B45", "#10231A"],
  ["Lilac and grape", "#F3ECFF", "#6A28C9", "#1F1233"],
  ["Turmeric and ink", "#FFC928", "#7A1200", "#1A1300"],
  ["Blush and maroon", "#FFE9EC", "#A3123F", "#2A0B14"],
];

export const PALETTES: Palette[] = ROWS.map(([name, bg, accent, text], i) => {
  for (const c of [bg, accent, text]) if (!/^#[0-9A-F]{6}$/i.test(c)) throw new Error(`Palette "${name}": ${c} is not a #RRGGBB colour.`);
  if (contrast(text, bg) < 7) throw new Error(`Palette "${name}": text contrast is ${contrast(text, bg).toFixed(2)}:1, it needs 7:1.`);
  if (contrast(accent, bg) < 4.5) throw new Error(`Palette "${name}": accent contrast is ${contrast(accent, bg).toFixed(2)}:1, it needs 4.5:1.`);
  return { id: i + 1, name, bg, accent, text };
});

export const paletteById = (id: number) => PALETTES.find((p) => p.id === id) ?? PALETTES[0];
/** A random palette that was not used lately. */
export function surprise(recent: number[]) {
  const fresh = PALETTES.filter((p) => !recent.includes(p.id));
  const pool = fresh.length ? fresh : PALETTES;
  return pool[Math.floor(Math.random() * pool.length)].id;
}
