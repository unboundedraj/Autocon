// Costume catalogue. The 3D models live in three/costumes3d.ts and load on first use.

export type Costume = {
  id: string;
  name: string;
  emoji?: string;
  swatch?: string;
};

export const COSTUMES: Costume[] = [
  { id: "tuxedo", name: "Tuxedo", emoji: "🤵" },
  { id: "hero", name: "Hero", emoji: "🦸" },
  { id: "spacesuit", name: "Space Suit", emoji: "🚀" },
  { id: "knight", name: "Knight", emoji: "🛡️" },
  { id: "royal", name: "Royal Robe", emoji: "👑" },
  { id: "none", name: "No costume", emoji: "🚫" },
];

export const COSTUMES_BY_ID = new Map(COSTUMES.map((c) => [c.id, c]));
