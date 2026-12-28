// Rigid head-tracked headwear: the privacy hood and full helmets.
// Canonical face space: centimetres, +y up, +z toward the camera,
// nose tip ≈ (0, -1.1, 7.5), forehead ≈ (0, 8.3, 4.5), chin ≈ (0, -9.4, 4.3), face sides ≈ (±7.7, 0.7, -2.4).
import * as THREE from "three";

/**
 * Hood covering hair, ears and the sides of the head. It's an ellipsoid shell with
 * the front cut away; the face mask fills the opening and the shell overlaps its edges.
 */
export function buildHood(material: THREE.Material): THREE.Object3D {
  const src = new THREE.SphereGeometry(1, 64, 48);
  // Wide enough to cover the ears, tall enough to cover hair above the crown.
  const scale = new THREE.Vector3(10.4, 13.8, 11.6);
  const center = new THREE.Vector3(0, 3.2, -3.6);
  const pos = src.getAttribute("position");
  const world = (i: number) => new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)).multiply(scale).add(center);
  const idx = src.getIndex()!;
  const keep: number[] = [];
  for (let i = 0; i < idx.count; i += 3) {
    const a = idx.getX(i), b = idx.getX(i + 1), c = idx.getX(i + 2);
    // Drop the front of the shell (where the face is), and the very bottom.
    const front = [a, b, c].some((v) => world(v).z > 2.4 && world(v).y > -8.5 && world(v).y < 10.5);
    const bottom = [a, b, c].every((v) => world(v).y < -10.2);
    if (!front && !bottom) keep.push(a, b, c);
  }
  src.setIndex(keep);
  src.computeVertexNormals();
  const mesh = new THREE.Mesh(src, material);
  mesh.scale.copy(scale);
  mesh.position.copy(center);
  // Inside is visible through the opening at the edges.
  if ("side" in material) (material as THREE.Material).side = THREE.DoubleSide;
  return mesh;
}

const glossy = (color: THREE.ColorRepresentation, o: THREE.MeshPhysicalMaterialParameters = {}) =>
  new THREE.MeshPhysicalMaterial({ color, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08, ...o });

/** Front section of a sphere (centred on +z). */
function visorShell(r: number, width: number, top: number, height: number, mat: THREE.Material) {
  return new THREE.Mesh(new THREE.SphereGeometry(r, 64, 48, Math.PI / 2 - width / 2, width, top, height), mat);
}

/** Equirectangular paint canvas for a sphere's UVs (u: around from -x through +z, v: top to bottom). */
function paint(w: number, h: number, draw: (x: CanvasRenderingContext2D) => void, color = true) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d")!);
  const t = new THREE.CanvasTexture(c);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const metal = (color: THREE.ColorRepresentation, roughness = 0.3) => new THREE.MeshStandardMaterial({ color, metalness: 1, roughness });

function astronaut(): THREE.Object3D {
  const root = new THREE.Group();
  // Panel seams, a mission stripe over the crown and small vents, painted on the shell.
  const seams = (x: CanvasRenderingContext2D, base: string, line: string) => {
    x.fillStyle = base;
    x.fillRect(0, 0, 1024, 512);
    x.strokeStyle = line;
    x.lineWidth = 3;
    for (const u of [0.06, 0.44, 0.56, 0.94]) { x.beginPath(); x.moveTo(u * 1024, 0); x.lineTo(u * 1024, 512); x.stroke(); }
    for (const v of [0.12, 0.82]) { x.beginPath(); x.moveTo(0, v * 512); x.lineTo(1024, v * 512); x.stroke(); }
  };
  const map = paint(1024, 512, (x) => {
    seams(x, "#f4f4f5", "#c9ccd2");
    // Stripe from the brow over the top to the back (front of the shell is u = 0.25)
    x.fillStyle = "#1d4ed8";
    x.fillRect(0.25 * 1024 - 14, 0, 28, 0.13 * 512);
    x.fillStyle = "#dc2626";
    x.fillRect(0.25 * 1024 - 5, 0, 10, 0.13 * 512);
    x.fillStyle = "#9ca3af";
    for (let k = 0; k < 6; k++) { x.beginPath(); x.arc(0.75 * 1024 + (k - 2.5) * 22, 0.4 * 512, 6, 0, Math.PI * 2); x.fill(); }
  });
  const bump = paint(1024, 512, (x) => seams(x, "#808080", "#202020"), false);
  const shellMat = new THREE.MeshPhysicalMaterial({ color: "#ffffff", map, bumpMap: bump, bumpScale: 1.5, roughness: 0.4, clearcoat: 0.8, clearcoatRoughness: 0.2 });
  const shell = new THREE.Mesh(new THREE.SphereGeometry(13.1, 96, 64), shellMat);

  // Opaque mirrored gold visor: reflects the room, shows nothing behind it.
  const visor = visorShell(13.45, 2.1, 0.62, 1.5, new THREE.MeshPhysicalMaterial({ color: "#e8b44c", metalness: 1, roughness: 0.03, clearcoat: 1, envMapIntensity: 2.4, iridescence: 0.3 }));
  // White sun shade over the top of the visor
  const shade = visorShell(13.7, 2.25, 0.44, 0.4, new THREE.MeshPhysicalMaterial({ color: "#fafafa", roughness: 0.35, clearcoat: 1 }));
  const rim = new THREE.Mesh(new THREE.TorusGeometry(13.3, 0.55, 16, 128, Math.PI * 1.15), metal("#d4d4d8", 0.25));
  rim.rotation.set(0, 0, Math.PI / 2 + Math.PI * 0.575);
  rim.position.z = 0.4;
  rim.scale.set(1, 1, 0.3);
  // Bolts around the visor frame
  const boltMat = metal("#6b7280", 0.35);
  for (let k = 0; k < 9; k++) {
    const a = Math.PI * 0.2 + (k / 8) * Math.PI * 0.6;
    for (const side of [-1, 1]) {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.3, 12), boltMat);
      const r = 13.2;
      b.position.set(side * Math.sin(a) * 9.8, Math.cos(a) * r * 0.62 - 1.2, Math.sqrt(Math.max(0, r * r - (Math.sin(a) * 9.8) ** 2 - (Math.cos(a) * r * 0.62 - 1.2) ** 2)));
      b.lookAt(b.position.clone().multiplyScalar(2));
      b.rotateX(Math.PI / 2);
      if (k > 0 && k < 8) root.add(b);
    }
  }
  // Side valves / comm discs
  for (const side of [-1, 1]) {
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(2.7, 2.9, 1.4, 48), metal("#9ca3af", 0.25));
    disc.rotation.z = Math.PI / 2;
    disc.position.set(side * 12.9, -1.5, 0.5);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 0.8, 32), new THREE.MeshPhysicalMaterial({ color: "#1d4ed8", metalness: 0.6, roughness: 0.3, clearcoat: 1 }));
    cap.rotation.z = Math.PI / 2;
    cap.position.set(side * 13.8, -1.5, 0.5);
    root.add(disc, cap);
  }
  // Twin helmet lamps
  for (const side of [-1, 1]) {
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.5, 2), new THREE.MeshPhysicalMaterial({ color: "#27272a", roughness: 0.4, clearcoat: 0.6 }));
    lamp.position.set(side * 9.2, 8.2, 6.4);
    lamp.rotation.set(-0.35, side * 0.55, side * 0.35);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.6, 24), new THREE.MeshStandardMaterial({ color: "#fffbe6", emissive: "#fff3c4", emissiveIntensity: 2.5 }));
    lens.position.set(0, 0, 1.01);
    lamp.add(lens);
    root.add(lamp);
  }
  // Antenna
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 6, 8), metal("#4b5563"));
  antenna.position.set(-7.5, 12.2, -3.5);
  antenna.rotation.set(-0.3, 0, 0.45);
  const tip = new THREE.Mesh(new THREE.SphereGeometry(0.4, 12, 8), new THREE.MeshStandardMaterial({ color: "#ef4444", emissive: "#ef4444", emissiveIntensity: 1.5 }));
  tip.position.y = 3;
  antenna.add(tip);
  // Neck ring with anodised locking collar
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(9.5, 10.5, 3.2, 96, 1, true), metal("#9ca3af", 0.25));
  ring.position.y = -12.2;
  ring.material.side = THREE.DoubleSide;
  const collar = new THREE.Mesh(new THREE.TorusGeometry(10.6, 0.8, 16, 96), new THREE.MeshPhysicalMaterial({ color: "#1e40af", metalness: 0.7, roughness: 0.25, clearcoat: 1 }));
  collar.rotation.x = Math.PI / 2;
  collar.position.y = -13.4;
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + 0.3;
    const lock = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.4, 1), metal("#d4d4d8"));
    lock.position.set(Math.sin(a) * 11.2, -13.4, Math.cos(a) * 11.2);
    lock.rotation.y = a;
    root.add(lock);
  }
  root.add(shell, visor, shade, rim, ring, collar, antenna);
  root.position.set(0, 2.0, -2.0);
  return root;
}

function rider(): THREE.Object3D {
  const root = new THREE.Group();
  // Race livery: centre stripes, a black swoosh and the number on both sides.
  const livery = paint(1024, 512, (x) => {
    x.fillStyle = "#b91c1c";
    x.fillRect(0, 0, 1024, 512);
    const front = 0.25 * 1024, back = 0.75 * 1024;
    for (const c of [front, back]) {
      x.fillStyle = "#f8fafc";
      x.fillRect(c - 40, 0, 22, 512);
      x.fillRect(c + 18, 0, 22, 512);
      x.fillStyle = "#111827";
      x.fillRect(c - 10, 0, 20, 512);
    }
    // Swooshes along both sides
    x.fillStyle = "#111827";
    for (const c of [0, 0.5 * 1024, 1024]) {
      x.beginPath();
      x.moveTo(c - 150, 330);
      x.quadraticCurveTo(c, 250, c + 150, 300);
      x.quadraticCurveTo(c, 290, c - 150, 360);
      x.fill();
    }
    x.font = "bold 92px Arial, sans-serif";
    x.textAlign = "center";
    x.textBaseline = "middle";
    for (const c of [0.0, 0.5 * 1024, 1024]) {
      x.fillStyle = "#f8fafc";
      x.strokeStyle = "#111827";
      x.lineWidth = 8;
      x.strokeText("27", c, 190);
      x.fillText("27", c, 190);
    }
  });
  const shellMat = new THREE.MeshPhysicalMaterial({ color: "#ffffff", map: livery, roughness: 0.25, metalness: 0.25, clearcoat: 1, clearcoatRoughness: 0.05 });
  const shell = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), shellMat);
  shell.scale.set(12.2, 13.4, 13.6);
  const chinMat = glossy("#b91c1c", { roughness: 0.22, metalness: 0.25 });
  const chin = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32, 0, Math.PI * 2, Math.PI * 0.55, Math.PI * 0.4), chinMat);
  chin.scale.set(11.6, 12.6, 14.4);
  chin.position.set(0, -0.6, 0.8);
  // Black rubber gasket framing the visor, then the visor: iridescent mirror, fully opaque.
  const gasket = visorShell(14.22, 1.84, 1.05, 0.76, new THREE.MeshStandardMaterial({ color: "#0a0a0a", roughness: 0.8 }));
  gasket.scale.set(0.88, 0.97, 1);
  const visor = visorShell(14.3, 1.7, 1.12, 0.62, new THREE.MeshPhysicalMaterial({ color: "#1e1b4b", metalness: 1, roughness: 0.04, clearcoat: 1, envMapIntensity: 2, iridescence: 1, iridescenceIOR: 1.8, iridescenceThicknessMinimum: 200, iridescenceThicknessMaximum: 700 }));
  visor.scale.set(0.88, 0.97, 1);
  // Visor pivot plates
  for (const side of [-1, 1]) {
    const plate = new THREE.Mesh(new THREE.CylinderGeometry(2, 2, 0.8, 40), glossy("#1f2937", { metalness: 0.5 }));
    plate.rotation.z = Math.PI / 2;
    plate.position.set(side * 12.1, 1.2, 4.2);
    const screw = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.5, 6), metal("#9ca3af"));
    screw.rotation.z = Math.PI / 2;
    screw.position.set(side * 12.6, 1.2, 4.2);
    root.add(plate, screw);
  }
  // Brow vents and a rear spoiler
  const dark = glossy("#111827", { roughness: 0.4 });
  for (const side of [-1, 1]) {
    const vent = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.8, 3.2), dark);
    vent.position.set(side * 2.6, 12.4, 5.2);
    vent.rotation.x = -0.45;
    root.add(vent);
  }
  const spoiler = new THREE.Mesh(new THREE.BoxGeometry(9, 0.9, 3.4), dark);
  spoiler.position.set(0, 8.6, -13.2);
  spoiler.rotation.x = 0.55;
  // Chin vent grille
  const grille = new THREE.Group();
  const grilleBack = new THREE.Mesh(new THREE.BoxGeometry(4.6, 2.2, 0.6), dark);
  grille.add(grilleBack);
  for (let k = 0; k < 4; k++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.22, 0.4), metal("#9ca3af", 0.4));
    slat.position.set(0, -0.75 + k * 0.5, 0.35);
    grille.add(slat);
  }
  grille.position.set(0, -6.6, 13.75);
  grille.rotation.x = -0.35;
  // Padded neck roll
  const roll = new THREE.Mesh(new THREE.TorusGeometry(10, 1.5, 16, 80), new THREE.MeshPhysicalMaterial({ color: "#111111", roughness: 0.9, sheen: 1, sheenColor: new THREE.Color("#444") }));
  roll.rotation.x = Math.PI / 2;
  roll.position.set(0, -12.2, -0.5);
  roll.scale.set(1, 1.1, 1);
  root.add(shell, chin, gasket, visor, spoiler, grille, roll);
  root.position.set(0, 1.2, -2.6);
  return root;
}

export const HELMETS: Record<string, () => THREE.Object3D> = { astronaut, rider };
