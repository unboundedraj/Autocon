// Three.js privacy layer: one scene in camera space (cm, camera at the origin, MediaPipe's field of view).
//
// The mask is a solid PBR surface on the live 468-point face mesh. Each landmark is placed on its own
// camera ray at the head's depth, so it lands on exactly the tracked pixel while sharing real depth
// with the head-tracked hood and characters. The eyes are always sealed; the mouth is sealed
// too, or filled with an opaque painted mouth (teeth, tongue) that opens with yours. The mesh is
// inflated past the face outline so fast motion doesn't expose skin.
// Renders the visible crop of the *unmirrored* frame; mirroring happens at composite.
import * as THREE from "three";
import { CANON_INDICES, CANON_POSITIONS, CANON_UVS } from "./canonicalFace";
import { FACE_OVAL, LIPS_INNER, MASKS, customMask, hoodMaterial, mouthMaterial } from "./masks";
import type { CustomSpec } from "../lenses";
import { Hood } from "./helmets";
import { KEY_AZIMUTH, RoomLight, buildStudio, lightDir, loadMetalStudio } from "./studio";
import { AVATARS, type Avatar } from "./avatars";
import type { CameraFrame, Face, Viewport } from "../vision";
import type { LayerInfo } from "../composite";

const FOV = 63; // MediaPipe face-geometry default vertical field of view
const MAX_FACES = 2;
const INFLATE = 1.1; // mask extends 10% past the tracked face outline
const INFLATE_UP = 1.06; // and a little more toward the hairline
/**
 * MediaPipe assumes a 63° lens; webcams and phones are nearer 40°, so off to one side it makes the
 * back of the head swing in too far. This share of that swing is taken back out for the hood.
 */
const LENS_FIX = 0.4;
const HEMI = 0.15, KEY = 1.1, ENV = 0.9, RIM = 0.7; // the environment does most of the lighting

/**
 * The canonical face is one closed surface: its triangles already span both eyes and the mouth,
 * which is what keeps them hidden. With `mouth` false the triangles across the inner lips are
 * dropped, so a painted mouth can fill the hole.
 */
function sealedIndices(mouth: boolean): Uint16Array {
  const inner = new Set(LIPS_INNER);
  const base: number[] = [];
  for (let i = 0; i < CANON_INDICES.length; i += 3) {
    const t = [CANON_INDICES[i], CANON_INDICES[i + 1], CANON_INDICES[i + 2]];
    if (!mouth && t.every((v) => inner.has(v))) continue;
    base.push(...t);
  }
  // Wind every triangle to face the camera (checked on the nose tip of the canonical face).
  const at = (i: number) => new THREE.Vector3().fromArray(CANON_POSITIONS, i * 3);
  let nz = 0;
  for (let i = 0; i < base.length; i += 3) {
    const t = base.slice(i, i + 3);
    if (!t.includes(1)) continue;
    const a = at(t[0]);
    nz += at(t[1]).sub(a).cross(at(t[2]).sub(a)).z;
  }
  if (nz < 0) for (let i = 0; i < base.length; i += 3) [base[i + 1], base[i + 2]] = [base[i + 2], base[i + 1]];
  return new Uint16Array(base);
}

// Painted-mouth fan: the inner-lip loop plus a centre vertex pushed back into the head.
const ML = LIPS_INNER.length;
const MOUTH_INDEX = (() => {
  const out: number[] = [];
  for (let k = 0; k < ML; k++) out.push(ML, k, (k + 1) % ML);
  return out;
})();
/** UVs for the painted mouth: u corner to corner, v lower lip (0) to upper lip (1). */
const MOUTH_UV = (() => {
  const out = new Float32Array((ML + 1) * 2);
  const half = ML / 2; // LIPS_INNER: corner, lower lip, corner, upper lip
  for (let k = 0; k < ML; k++) {
    const lower = k <= half;
    const t = lower ? k / half : (ML - k) / half;
    out[k * 2] = 0.5 - 0.5 * Math.cos(Math.PI * t);
    out[k * 2 + 1] = 0.5 + (lower ? -0.48 : 0.48) * Math.sin(Math.PI * t);
  }
  out[ML * 2] = out[ML * 2 + 1] = 0.5;
  return out;
})();

type Slot = {
  anchor: THREE.Group;
  maskMesh: THREE.Mesh;
  positions: Float32Array;
  mouthMesh: THREE.Mesh;
  mouthPositions: Float32Array;
  headwear: THREE.Object3D | null;
  hood: Hood | null;
  avatar: Avatar | null;
};

export class ThreeLayer {
  readonly canvas = document.createElement("canvas");
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(FOV, 16 / 9, 1, 2000);
  private hemi = new THREE.HemisphereLight(0xffffff, 0x9a94a0, HEMI);
  private key = new THREE.DirectionalLight(0xffffff, KEY);
  private rim = new THREE.DirectionalLight(0xdfe8ff, RIM);
  private room = new RoomLight();
  private pmrem: THREE.PMREMGenerator;
  private studio: THREE.Texture;
  private metal: THREE.Texture | null = null;
  private wantsMetal = false;
  /** Radians: turns the photographed studio so its white cyclorama and softboxes face the mask. */
  private metalTurn = (195 * Math.PI) / 180;
  /** Resolves when the photographed studio has loaded (or failed; the built one then stands in). */
  readonly settled: Promise<void>;
  private disposed = false;
  private slots: Slot[] = [];
  private indices = sealedIndices(true);
  private openIndices = sealedIndices(false);
  private fxId = "";
  private hood = true;
  private custom: CustomSpec | null = null;
  private maskMat: THREE.Material | null = null;
  private mouthMat: THREE.Material | null = null;
  private pulse = false;
  /** The current mask has parts that give off light. */
  private glows = false;
  /** Meshes left out of the glow pass: they are bright paint, not light. */
  private noGlow: THREE.Object3D[] = [];
  /** Meshes that give off no light: plain black in the glow pass, where they only hide things. */
  private dark: THREE.Mesh[] = [];
  private black = new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.DoubleSide });
  /** How to read the last picture; see LayerInfo. */
  info: LayerInfo = { main: [0, 0, 1, 1], glow: [0, 0, 0, 0], light: { x: 0, y: 1 }, noise: 0, black: [0, 0, 0], balance: [1, 1, 1] };
  private inv = new THREE.Matrix4();
  private shear = new THREE.Matrix4();
  private chin = new THREE.Vector3();
  private edge = FACE_OVAL.map(() => new THREE.Vector3());

  constructor() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      alpha: true,
      antialias: true,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
    });
    this.renderer.setPixelRatio(1);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.autoClear = false;
    // Neutral keeps chosen colours as chosen; ACES shifted hues and washed them out.
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1;

    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.studio = this.scene.environment = buildStudio(this.pmrem);
    this.settled = loadMetalStudio(this.pmrem)
      .then((t) => {
        if (this.disposed) return t.dispose();
        this.metal = t;
        this.useEnvironment();
      })
      .catch((e) => console.warn("Mystic Cam: metal reflections unavailable", e));
    this.rim.position.set(0, 0.6, -1);
    this.scene.add(this.hemi, this.key, this.rim);

    for (let i = 0; i < MAX_FACES; i++) this.slots.push(this.makeSlot());
  }

  private makeSlot(): Slot {
    const anchor = new THREE.Group();
    anchor.matrixAutoUpdate = false;
    anchor.visible = false;
    this.scene.add(anchor);

    const positions = new Float32Array(468 * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("uv", new THREE.BufferAttribute(CANON_UVS, 2));
    g.setIndex(new THREE.BufferAttribute(this.indices, 1));
    const maskMesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
    maskMesh.frustumCulled = false;
    maskMesh.visible = false;
    this.scene.add(maskMesh);

    const mouthPositions = new Float32Array((ML + 1) * 3);
    const mg = new THREE.BufferGeometry();
    mg.setAttribute("position", new THREE.BufferAttribute(mouthPositions, 3).setUsage(THREE.DynamicDrawUsage));
    mg.setAttribute("uv", new THREE.BufferAttribute(MOUTH_UV, 2));
    mg.setIndex(MOUTH_INDEX);
    const mouthMesh = new THREE.Mesh(mg, new THREE.MeshBasicMaterial());
    mouthMesh.frustumCulled = false;
    mouthMesh.visible = false;
    this.scene.add(mouthMesh);
    return { anchor, maskMesh, positions, mouthMesh, mouthPositions, headwear: null, hood: null, avatar: null };
  }

  /** Materials don't free their textures on dispose(); do it explicitly. */
  private disposeMaterial(m: THREE.Material, keepTextures = false) {
    if (!keepTextures) {
      for (const v of Object.values(m)) if (v instanceof THREE.Texture) v.dispose();
    }
    m.dispose();
  }

  /** `owned`: the object has its own textures (characters); hoods share the mask's. */
  private disposeObject(o: THREE.Object3D, keep: THREE.Material | null, owned = false) {
    o.traverse((n) => {
      const m = n as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      // Hood clones share the mask's textures, so only the mask itself frees them.
      for (const x of Array.isArray(mat) ? mat : mat ? [mat] : []) if (x !== keep) this.disposeMaterial(x, !owned);
    });
  }

  /** Select a mask or character by id, and whether the hood covers hair and ears. */
  setEffect(id: string, hood: boolean, custom?: CustomSpec) {
    const sameCustom = id !== "custom" || custom === this.custom;
    if (id === this.fxId && hood === this.hood && sameCustom) return;
    this.fxId = id;
    this.hood = hood;
    this.custom = custom ?? null;
    const mask = id === "custom" && custom ? customMask(custom) : MASKS[id];
    const avatar = AVATARS[id];

    const oldMat = this.maskMat;
    const oldMouth = this.mouthMat;
    this.maskMat = mask ? mask.material() : null;
    this.mouthMat = mask?.mouth ? mouthMaterial(mask.mouth) : null;
    this.pulse = !!mask?.pulse;
    this.wantsMetal = !!mask?.metal;
    this.useEnvironment();

    for (const s of this.slots) {
      if (s.headwear) {
        s.anchor.remove(s.headwear);
        this.disposeObject(s.headwear, oldMat, !!s.avatar);
        s.headwear = null;
        s.avatar = null;
        s.hood = null;
      }
      if (this.maskMat) s.maskMesh.material = this.maskMat;
      // A painted mouth replaces the sealed mouth fan.
      s.maskMesh.geometry.setIndex(new THREE.BufferAttribute(this.mouthMat ? this.openIndices : this.indices, 1));
      if (this.mouthMat) s.mouthMesh.material = this.mouthMat;
      if (avatar) {
        s.avatar = avatar();
        s.avatar.setDetail?.(this.detail);
        s.avatar.settled?.then(() => this.findGlow()).catch((e) => console.error("Mystic Cam: character failed to load", e));
        s.headwear = s.avatar.root;
      } else if (mask && (hood || mask.extras)) {
        const g = new THREE.Group();
        if (hood) {
          s.hood = new Hood(hoodMaterial(mask, this.maskMat!));
          g.add(s.hood.mesh);
        }
        if (mask.extras) g.add(mask.extras());
        s.headwear = g;
      }
      if (s.headwear) s.anchor.add(s.headwear);
    }
    if (oldMat) this.disposeMaterial(oldMat);
    if (oldMouth) this.disposeMaterial(oldMouth);
    this.findGlow();
  }

  private findGlow() {
    this.glows = false;
    this.noGlow = this.slots.map((s) => s.mouthMesh);
    this.dark = [];
    const look = (o: THREE.Object3D) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (!m || Array.isArray(m)) return;
      if ((m as THREE.Material) instanceof THREE.MeshBasicMaterial) {
        if (m.map || m.userData.lit) this.noGlow.push(o); // painted blush, or fur that does its own lighting
        else this.glows = true;
      } else if (m.userData.glows) this.glows = true;
      else if (m.emissive && m.emissive.getHex() && m.emissiveIntensity > 0.3) this.glows = true;
      else this.dark.push(o as THREE.Mesh);
    };
    for (const s of this.slots) {
      if (this.maskMat) look(s.maskMesh);
      s.headwear?.traverse(look);
    }
  }

  private useEnvironment() {
    this.scene.environment = this.wantsMetal && this.metal ? this.metal : this.studio;
  }

  /** Light the mask like the room: level, colour cast and direction. */
  private light(video: CameraFrame, face: Face | undefined, t: number) {
    const vw = video.width, vh = video.height;
    let box = null;
    if (face) {
      const n = face.norm;
      const x0 = Math.max(0, Math.min(n[234].x, n[454].x)), x1 = Math.min(1, Math.max(n[234].x, n[454].x));
      const y0 = Math.max(0, n[10].y), y1 = Math.min(1, n[152].y);
      box = { x: x0 * vw, y: y0 * vh, w: (x1 - x0) * vw, h: (y1 - y0) * vh };
    }
    const L = this.room.update(video.image, vw, vh, box, t);
    lightDir(L.azimuth, L.elevation, this.key.position);
    this.key.color.setRGB(...L.tint);
    this.hemi.color.setRGB(...L.tint);
    this.info.light = { x: this.key.position.x, y: this.key.position.y };
    this.info.noise = L.noise;
    this.info.black = L.tint.map((v) => v * L.black);
    // The lights already carry most of the cast; reflections don't, so finish it here.
    this.info.balance = L.tint.map((v) => 1 + (v - 1) * 0.3);
    // Strong side light: more key, less fill, so the far side falls into shade.
    this.key.intensity = KEY * L.exposure * (1 + L.side * 2.6);
    this.hemi.intensity = HEMI * L.exposure;
    this.rim.intensity = RIM * L.exposure;
    this.scene.environmentIntensity = ENV * L.exposure * (1 - L.side * 0.4);
    const turn = THREE.MathUtils.degToRad(L.azimuth - KEY_AZIMUTH);
    this.scene.environmentRotation.set(0, this.scene.environment === this.metal ? this.metalTurn + turn : turn, 0);
  }

  /** A wide-open jaw can drop below a character's head: stretch the head down to keep it hidden. */
  private coverChin(root: THREE.Object3D, head: THREE.Matrix4, f: Face, vw: number, vh: number) {
    const focal = vh / 2 / Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const k = 152 * 3, m = head.elements;
    const z = m[2] * CANON_POSITIONS[k] + m[6] * CANON_POSITIONS[k + 1] + m[10] * CANON_POSITIONS[k + 2] + m[14];
    const n = f.norm[152];
    this.chin.set(((n.x * vw - vw / 2) * -z) / focal, ((n.y * vh - vh / 2) * z) / focal, z).applyMatrix4(this.inv.copy(head).invert());
    const drop = Math.max(0, CANON_POSITIONS[k + 1] - 0.3 - this.chin.y);
    const top = 10, s = Math.min(1.35, 1 + (drop * 1.3) / 20);
    root.scale.y = s;
    root.position.y = top * (1 - s);
  }

  /** Effect level for characters that can be drawn more simply. */
  setDetail(level: 0 | 1 | 2) {
    if (level === this.detail) return;
    this.detail = level;
    for (const s of this.slots) s.avatar?.setDetail?.(level);
  }
  private detail: 0 | 1 | 2 = 2;

  /** Resolves when the selected character's model is in. */
  get avatarReady(): Promise<unknown> {
    return Promise.all(this.slots.map((s) => s.avatar?.settled));
  }

  /** Renders into `this.canvas` at the output size. Returns false when nothing was drawn. */
  render(video: CameraFrame, faces: Face[], vp: Viewport, t: number, glow = true): boolean {
    const vw = video.width, vh = video.height;
    if (!vw || !vh || !this.fxId) return false;
    const W = vp.w, H = vp.h;
    // Glowing parts are drawn again on their own, in a quarter-size strip under the picture.
    const strip = glow && this.glows, gw = Math.ceil(W / 4), gh = strip ? Math.ceil(H / 4) : 0;
    if (this.canvas.width !== W || this.canvas.height !== H + gh) this.renderer.setSize(W, H + gh, false);
    this.info.main = [0, gh / (H + gh), 1, H / (H + gh)];
    this.info.glow = strip ? [0, 0, gw / W, gh / (H + gh)] : [0, 0, 0, 0];

    const cx = vp.crop.x * vw, cy = vp.crop.y * vh, cw = vp.crop.w * vw, ch = vp.crop.h * vh;
    this.camera.aspect = vw / vh;
    this.camera.setViewOffset(vw, vh, cx, cy, cw, ch);
    this.camera.updateProjectionMatrix();

    this.light(video, faces[0], t);
    if (this.pulse && this.maskMat && "emissiveIntensity" in this.maskMat) {
      (this.maskMat as THREE.MeshStandardMaterial).emissiveIntensity = 1.1 + Math.sin(t * 3) * 0.3;
    }

    this.slots.forEach((s, i) => {
      const f = faces.find((x) => x.slot === i);
      s.maskMesh.visible = !!f && !!this.maskMat;
      s.mouthMesh.visible = s.maskMesh.visible && !!this.mouthMat;
      s.anchor.visible = !!f?.matrix;
      if (!f) return;

      if (f.matrix) {
        s.anchor.matrix.fromArray(f.matrix);
        if (s.hood) {
          const [x, y, z] = [f.matrix[12], f.matrix[13], f.matrix[14]], kx = (LENS_FIX * x) / -z, ky = (LENS_FIX * y) / -z;
          s.anchor.matrix.premultiply(this.shear.set(1, 0, -kx, kx * z, 0, 1, -ky, ky * z, 0, 0, 1, 0, 0, 0, 0, 1));
        }
        s.anchor.matrixWorldNeedsUpdate = true;
      }
      s.avatar?.update(f.expr, t, { head: s.anchor.matrix, shapes: f.shapes, light: this.key.position, lightColor: this.key.color, keyPower: this.key.intensity, ambient: this.scene.environmentIntensity });
      if (s.avatar && f.matrix) this.coverChin(s.avatar.root, s.anchor.matrix, f, vw, vh);

      if (s.maskMesh.visible) {
        // Face outline centre, used to inflate the mask outward.
        let mx = 0, my = 0;
        for (const k of FACE_OVAL) {
          mx += f.norm[k].x;
          my += f.norm[k].y;
        }
        mx = (mx / FACE_OVAL.length) * vw;
        my = (my / FACE_OVAL.length) * vh;
        const pp = s.positions;
        // Head depth from the head matrix; each landmark's own depth is relative to it.
        const focal = vh / 2 / Math.tan(THREE.MathUtils.degToRad(FOV / 2));
        let headZ = 0, meanZ = 0;
        for (let k = 0; k < 468; k++) {
          meanZ += (f.norm[k].z * vw) / 468;
          if (f.matrix) headZ += (f.matrix[2] * CANON_POSITIONS[k * 3] + f.matrix[6] * CANON_POSITIONS[k * 3 + 1] + f.matrix[10] * CANON_POSITIONS[k * 3 + 2] + f.matrix[14]) / 468;
        }
        if (!(headZ < -5)) headZ = -48;
        const cmPerPx = -headZ / focal;
        for (let k = 0; k < 468; k++) {
          const n = f.norm[k];
          const x = n.x * vw, y = n.y * vh;
          const up = y < my ? INFLATE_UP : 1;
          const px = mx + (x - mx) * INFLATE, py = my + (y - my) * INFLATE * up;
          const z = Math.min(-2, headZ - (n.z * vw - meanZ) * cmPerPx * INFLATE);
          pp[k * 3] = ((px - vw / 2) * -z) / focal;
          pp[k * 3 + 1] = ((py - vh / 2) * z) / focal;
          pp[k * 3 + 2] = z;
        }
        const g = s.maskMesh.geometry;
        g.getAttribute("position").needsUpdate = true;
        g.computeVertexNormals();
        if (s.hood && f.matrix) {
          this.inv.copy(s.anchor.matrix).invert();
          FACE_OVAL.forEach((li, k) => this.edge[k].fromArray(pp, li * 3).applyMatrix4(this.inv));
          s.hood.update(this.edge);
        }

        if (s.mouthMesh.visible) {
          // Inner-lip loop from the mask, centre pushed back as the mouth opens.
          const mp = s.mouthPositions;
          let ax = 0, ay = 0, az = 0;
          LIPS_INNER.forEach((li, k) => {
            mp[k * 3] = pp[li * 3];
            mp[k * 3 + 1] = pp[li * 3 + 1];
            mp[k * 3 + 2] = pp[li * 3 + 2];
            ax += mp[k * 3]; ay += mp[k * 3 + 1]; az += mp[k * 3 + 2];
          });
          const wl = Math.hypot(pp[LIPS_INNER[0] * 3] - pp[LIPS_INNER[ML / 2] * 3], pp[LIPS_INNER[0] * 3 + 1] - pp[LIPS_INNER[ML / 2] * 3 + 1]);
          mp[ML * 3] = ax / ML;
          mp[ML * 3 + 1] = ay / ML;
          mp[ML * 3 + 2] = az / ML - wl * (0.15 + f.mouthOpen * 0.35);
          const mg = s.mouthMesh.geometry;
          mg.getAttribute("position").needsUpdate = true;
          mg.computeVertexNormals();
        }
      }
    });

    // A model that is still loading can't hide anyone: leave the picture to the privacy shield.
    if (this.slots.some((s) => s.avatar?.ready === false)) return false;
    const r = this.renderer;
    r.setRenderTarget(null);
    r.clear(true, true, true);
    r.setViewport(0, gh, W, H);
    r.render(this.scene, this.camera);
    if (strip) {
      // No light at all: only what shines by itself is left, still hidden by whatever is in front.
      const lit = [this.key, this.hemi, this.rim];
      const was = lit.map((l) => l.intensity), env = this.scene.environmentIntensity;
      const shown = this.noGlow.filter((o) => o.visible);
      lit.forEach((l) => (l.intensity = 0));
      shown.forEach((o) => (o.visible = false));
      const painted = this.dark.map((o) => o.material);
      this.dark.forEach((o) => (o.material = this.black));
      this.scene.environmentIntensity = 0;
      r.setViewport(0, 0, gw, gh);
      r.render(this.scene, this.camera);
      lit.forEach((l, i) => (l.intensity = was[i]));
      shown.forEach((o) => (o.visible = true));
      this.dark.forEach((o, i) => (o.material = painted[i]));
      this.scene.environmentIntensity = env;
    }
    return true;
  }

  dispose() {
    for (const s of this.slots) if (s.headwear) this.disposeObject(s.headwear, this.maskMat, !!s.avatar);
    if (this.maskMat) this.disposeMaterial(this.maskMat);
    if (this.mouthMat) this.disposeMaterial(this.mouthMat);
    this.disposed = true;
    this.black.dispose();
    this.studio.dispose();
    this.metal?.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
