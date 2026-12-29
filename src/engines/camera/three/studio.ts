// Image-based lighting: a soft photo studio for coloured masks, and a richer photographed one
// (Poly Haven HDRI, CC0) for metals, which look black without something detailed to reflect.
import * as THREE from "three";
import { HDRLoader } from "three/examples/jsm/loaders/HDRLoader.js";

/** Where the studio's key light sits: degrees around the subject from the camera axis, and up. */
export const KEY_AZIMUTH = -38;
export const KEY_ELEVATION = 38;

/** Direction toward a light. Azimuth 0 is the camera, positive is the right of the camera picture. */
export function lightDir(azimuth: number, elevation: number, out = new THREE.Vector3()) {
  const a = THREE.MathUtils.degToRad(azimuth), e = THREE.MathUtils.degToRad(elevation);
  return out.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
}

export function buildStudio(pmrem: THREE.PMREMGenerator): THREE.Texture {
  const s = new THREE.Scene();
  const made: { dispose(): void }[] = [];
  // Backdrop: mid-grey around the subject, darker behind the camera and on the floor.
  const shell = new THREE.SphereGeometry(20, 48, 32);
  const col = new Float32Array(shell.getAttribute("position").count * 3);
  for (let i = 0; i < col.length / 3; i++) {
    const y = shell.getAttribute("position").getY(i) / 20;
    const v = 0.36 + 0.24 * Math.max(0, y) - 0.12 * Math.max(0, -y);
    col.set([v * 1.02, v, v * 0.98], i * 3);
  }
  shell.setAttribute("color", new THREE.BufferAttribute(col, 3));
  const shellMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
  s.add(new THREE.Mesh(shell, shellMat));
  made.push(shell, shellMat);
  /** A softbox: brighter in the middle, falling off toward its edges. */
  const box = (az: number, el: number, w: number, h: number, colour: string, power: number) => {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const x = c.getContext("2d")!;
    const g = x.createRadialGradient(32, 32, 6, 32, 32, 44);
    g.addColorStop(0, "#ffffff");
    g.addColorStop(1, "#a8a8a8");
    x.fillStyle = g;
    x.fillRect(0, 0, 64, 64);
    const map = new THREE.CanvasTexture(c);
    const mat = new THREE.MeshBasicMaterial({ map, color: new THREE.Color(colour).multiplyScalar(power), side: THREE.DoubleSide });
    const geo = new THREE.PlaneGeometry(w, h);
    const m = new THREE.Mesh(geo, mat);
    lightDir(az, el, m.position).multiplyScalar(12);
    m.lookAt(0, 0, 0);
    s.add(m);
    made.push(map, mat, geo);
  };
  box(KEY_AZIMUTH, KEY_ELEVATION, 9, 9, "#fff0dc", 6.2); // warm key
  box(62, 12, 6, 10, "#dfeaff", 1.7); // cool fill
  box(8, 80, 13, 2.2, "#ffffff", 4); // overhead strip
  box(152, 30, 3, 9, "#eaf1ff", 7); // rim, behind
  box(-150, 22, 2.4, 9, "#fff4e6", 5);
  const env = pmrem.fromScene(s, 0.02, 0.1, 60).texture;
  made.forEach((m) => m.dispose());
  return env;
}

export async function loadMetalStudio(pmrem: THREE.PMREMGenerator): Promise<THREE.Texture> {
  const t = await new HDRLoader().loadAsync("/mystic-cam/hdri/studio_small_09_1k.hdr");
  const env = pmrem.fromEquirectangular(t).texture;
  t.dispose();
  return env;
}

type RGB = [number, number, number];
type Light = { azimuth: number; elevation: number; exposure: number; side: number; tint: RGB };

/**
 * Reads the room from the camera picture: brightness, colour, and where the light comes from.
 * The direction compares opposite sides of the frame and, more reliably, of the face itself.
 */
export class RoomLight {
  private c = document.createElement("canvas");
  private x: CanvasRenderingContext2D;
  private target: Light = { azimuth: KEY_AZIMUTH, elevation: KEY_ELEVATION, exposure: 1, side: 0, tint: [1, 1, 1] };
  private lastRead = -1;
  private lastT = -1;
  readonly now: Light = { azimuth: KEY_AZIMUTH, elevation: KEY_ELEVATION, exposure: 1, side: 0, tint: [1, 1, 1] };

  constructor() {
    this.c.width = 24;
    this.c.height = 12;
    this.x = this.c.getContext("2d", { willReadFrequently: true })!;
  }

  private read(src: CanvasImageSource, face: { x: number; y: number; w: number; h: number } | null) {
    const { x } = this;
    x.drawImage(src, 0, 0, 12, 12);
    if (face && face.w > 4 && face.h > 4) x.drawImage(src, face.x, face.y, face.w, face.h, 12, 0, 12, 12);
    const d = x.getImageData(0, 0, 24, 12).data;
    const lin = (v: number) => (v / 255) ** 2.2;
    /** Mean brightness of the left/right and top/bottom thirds, as -1..1 contrasts. */
    const contrast = (ox: number) => {
      let l = 1e-3, r = 1e-3, t = 1e-3, b = 1e-3;
      for (let j = 0; j < 12; j++) for (let i = 0; i < 12; i++) {
        const k = (j * 24 + i + ox) * 4, v = lin(d[k] * 0.299 + d[k + 1] * 0.587 + d[k + 2] * 0.114);
        if (i < 4) l += v; else if (i > 7) r += v;
        if (j < 4) t += v; else if (j > 7) b += v;
      }
      return { x: (r - l) / (r + l), y: (t - b) / (t + b) };
    };
    // Colour and level: brighter areas count more, since they are the light.
    const s: RGB = [0, 0, 0];
    let lum = 0;
    for (let j = 0; j < 12; j++) for (let i = 0; i < 12; i++) {
      const k = (j * 24 + i) * 4, v = (d[k] * 0.299 + d[k + 1] * 0.587 + d[k + 2] * 0.114) / 255;
      lum += v / 144;
      for (let q = 0; q < 3; q++) s[q] += lin(d[k + q]) * v;
    }
    const mean = Math.max(1e-4, (s[0] + s[1] + s[2]) / 3);
    const frame = contrast(0), on = face ? contrast(12) : { x: 0, y: 0 };
    const cx = Math.max(-1, Math.min(1, on.x * 1.3 + frame.x * 0.35));
    const cy = Math.max(-1, Math.min(1, on.y * 0.8 + frame.y * 0.4));
    // Weak evidence keeps the flattering default; strong evidence follows the room.
    const e = THREE.MathUtils.smoothstep(Math.abs(cx), 0.06, 0.32);
    this.target = {
      azimuth: THREE.MathUtils.lerp(KEY_AZIMUTH, Math.sign(cx) * (30 + 45 * Math.min(1, Math.abs(cx) / 0.6)), e),
      elevation: Math.max(8, Math.min(60, KEY_ELEVATION + cy * 35)),
      exposure: Math.max(0.42, Math.min(1.06, 0.4 + lum * 1.15)),
      side: e * Math.min(1, Math.abs(cx) / 0.6),
      // Half the room's cast, so a red curtain doesn't turn the mask red.
      tint: s.map((v) => Math.max(0.7, Math.min(1.3, 1 + (v / mean - 1) * 0.55))) as RGB,
    };
  }

  update(src: CanvasImageSource, face: { x: number; y: number; w: number; h: number } | null, t: number) {
    if (this.lastRead < 0 || t - this.lastRead > 0.2 || t < this.lastRead) {
      this.read(src, face);
      this.lastRead = t;
    }
    const k = this.lastT < 0 ? 1 : 1 - Math.exp(-Math.max(0, t - this.lastT) / 0.5); // settles in about half a second
    this.lastT = t;
    const n = this.now, g = this.target;
    for (const p of ["azimuth", "elevation", "exposure", "side"] as const) n[p] += (g[p] - n[p]) * k;
    for (let q = 0; q < 3; q++) n.tint[q] += (g.tint[q] - n.tint[q]) * k;
    return n;
  }
}
