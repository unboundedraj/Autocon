// Three.js privacy layer.
//
// Pass 1 (orthographic, camera-pixel space, y-up): a solid PBR mask on the live 468-point
//         face mesh. Eyes are sealed with extra triangles; the mouth is sealed too, or
//         filled with an opaque painted mouth (teeth, tongue) that opens with yours.
//         The mesh is inflated past the face outline so fast motion doesn't expose skin.
// Pass 2 (perspective, cm): head-tracked hood / characters from MediaPipe's facial
//         transformation matrix, with an invisible head occluder for correct depth.
// Renders the visible crop of the *unmirrored* frame; mirroring happens at composite.
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { CANON_INDICES, CANON_POSITIONS, CANON_UVS } from "./canonicalFace";
import { EYE_A, EYE_B, FACE_OVAL, LIPS_INNER, MASKS, customMask, hoodMaterial, mouthMaterial } from "./masks";
import type { CustomSpec } from "../lenses";
import { buildHood } from "./helmets";
import { AVATARS, type Avatar } from "./avatars";
import type { CameraFrame, Face, Viewport } from "../vision";

const FOV = 63; // MediaPipe face-geometry default vertical field of view
const MAX_FACES = 2;
const INFLATE = 1.1; // mask extends 10% past the tracked face outline
const INFLATE_UP = 1.06; // and a little more toward the hairline

/**
 * Canonical triangles plus fans that seal both eyes and the mouth. With `mouth` false the
 * mouth is left open instead: its fan and the canonical triangles spanning the inner lips
 * are dropped, so a painted mouth can fill the hole.
 */
function sealedIndices(mouth: boolean): Uint16Array {
  const inner = new Set(LIPS_INNER);
  const base: number[] = [];
  for (let i = 0; i < CANON_INDICES.length; i += 3) {
    const t = [CANON_INDICES[i], CANON_INDICES[i + 1], CANON_INDICES[i + 2]];
    if (!mouth && t.every((v) => inner.has(v))) continue;
    base.push(...t);
  }
  for (const loop of mouth ? [EYE_A, EYE_B, LIPS_INNER] : [EYE_A, EYE_B]) {
    for (let k = 1; k < loop.length - 1; k++) base.push(loop[0], loop[k], loop[k + 1]);
  }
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
  avatar: Avatar | null;
};

export class ThreeLayer {
  readonly canvas = document.createElement("canvas");
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(FOV, 16 / 9, 1, 2000);
  private maskScene = new THREE.Scene();
  private maskCam = new THREE.OrthographicCamera(0, 1, 0, -1, 1, 40000);
  private lights: { hemi: THREE.HemisphereLight; key: THREE.DirectionalLight }[] = [];
  private slots: Slot[] = [];
  private indices = sealedIndices(true);
  private openIndices = sealedIndices(false);
  private windingChecked = false;
  private fxId = "";
  private hood = true;
  private custom: CustomSpec | null = null;
  private maskMat: THREE.Material | null = null;
  private mouthMat: THREE.Material | null = null;
  private pulse = false;
  private inv = new THREE.Matrix4();
  private chin = new THREE.Vector3();
  private probe = document.createElement("canvas");
  private probeCtx: CanvasRenderingContext2D;
  private frame = 0;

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
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    for (const sc of [this.scene, this.maskScene]) {
      sc.environment = env;
      const hemi = new THREE.HemisphereLight(0xffffff, 0x8888aa, 1.0);
      const key = new THREE.DirectionalLight(0xffffff, 1.6);
      key.position.set(0.4, 1, 1.2);
      sc.add(hemi, key);
      this.lights.push({ hemi, key });
    }
    // Soft cool rim light from behind for the 3D headwear and characters (studio look).
    const rim = new THREE.DirectionalLight(0xdfe8ff, 0.9);
    rim.position.set(0, 0.6, -1);
    this.scene.add(rim);
    this.maskCam.position.set(0, 0, 20000);
    this.maskCam.lookAt(0, 0, 0);

    this.probe.width = this.probe.height = 12;
    this.probeCtx = this.probe.getContext("2d", { willReadFrequently: true })!;

    for (let i = 0; i < MAX_FACES; i++) this.slots.push(this.makeSlot());
  }

  private makeSlot(): Slot {
    const anchor = new THREE.Group();
    anchor.matrixAutoUpdate = false;
    anchor.visible = false;
    this.scene.add(anchor);

    // Invisible depth-only head so headwear sits behind the face correctly.
    const occMat = new THREE.MeshBasicMaterial({ colorWrite: false });
    const face = new THREE.BufferGeometry();
    face.setAttribute("position", new THREE.BufferAttribute(CANON_POSITIONS, 3));
    face.setIndex(new THREE.BufferAttribute(this.indices, 1));
    const occFace = new THREE.Mesh(face, occMat);
    occFace.position.z = -0.4;
    occFace.renderOrder = -10;
    anchor.add(occFace);

    const positions = new Float32Array(468 * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("uv", new THREE.BufferAttribute(CANON_UVS, 2));
    g.setIndex(new THREE.BufferAttribute(this.indices, 1));
    const maskMesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
    maskMesh.frustumCulled = false;
    maskMesh.visible = false;
    this.maskScene.add(maskMesh);

    const mouthPositions = new Float32Array((ML + 1) * 3);
    const mg = new THREE.BufferGeometry();
    mg.setAttribute("position", new THREE.BufferAttribute(mouthPositions, 3).setUsage(THREE.DynamicDrawUsage));
    mg.setAttribute("uv", new THREE.BufferAttribute(MOUTH_UV, 2));
    mg.setIndex(MOUTH_INDEX);
    const mouthMesh = new THREE.Mesh(mg, new THREE.MeshBasicMaterial());
    mouthMesh.frustumCulled = false;
    mouthMesh.visible = false;
    this.maskScene.add(mouthMesh);
    return { anchor, maskMesh, positions, mouthMesh, mouthPositions, headwear: null, avatar: null };
  }

  /** Materials don't free their textures on dispose(); do it explicitly. */
  private disposeMaterial(m: THREE.Material, keepTextures = false) {
    if (!keepTextures) {
      for (const v of Object.values(m)) if (v instanceof THREE.Texture) v.dispose();
    }
    m.dispose();
  }

  private disposeObject(o: THREE.Object3D, keep: THREE.Material | null) {
    o.traverse((n) => {
      const m = n as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      // Hood clones share the mask's textures, so only the mask itself frees them.
      for (const x of Array.isArray(mat) ? mat : mat ? [mat] : []) if (x !== keep) this.disposeMaterial(x, true);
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

    for (const s of this.slots) {
      if (s.headwear) {
        s.anchor.remove(s.headwear);
        this.disposeObject(s.headwear, oldMat);
        s.headwear = null;
        s.avatar = null;
      }
      if (this.maskMat) s.maskMesh.material = this.maskMat;
      // A painted mouth replaces the sealed mouth fan.
      s.maskMesh.geometry.setIndex(new THREE.BufferAttribute(this.mouthMat ? this.openIndices : this.indices, 1));
      if (this.mouthMat) s.mouthMesh.material = this.mouthMat;
      if (avatar) {
        s.avatar = avatar();
        s.headwear = s.avatar.root;
      } else if (mask && (hood || mask.extras)) {
        const g = new THREE.Group();
        if (hood) g.add(buildHood(hoodMaterial(mask, this.maskMat!)));
        if (mask.extras) g.add(mask.extras());
        s.headwear = g;
      }
      if (s.headwear) s.anchor.add(s.headwear);
    }
    if (oldMat) this.disposeMaterial(oldMat);
    if (oldMouth) this.disposeMaterial(oldMouth);
  }

  private estimateLight(video: CameraFrame) {
    if (this.frame++ % 8 !== 0) return;
    this.probeCtx.drawImage(video.image, 0, 0, 12, 12);
    const d = this.probeCtx.getImageData(0, 0, 12, 12).data;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < d.length; i += 4) {
      r += d[i];
      g += d[i + 1];
      b += d[i + 2];
    }
    const n = (d.length / 4) * 255;
    r /= n; g /= n; b /= n;
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    // Match the room so the mask doesn't look pasted on.
    const k = 0.55 + l * 1.3;
    for (const { hemi, key } of this.lights) {
      hemi.intensity = 0.5 + k * 0.6;
      hemi.color.setRGB(0.6 + r * 0.6, 0.6 + g * 0.6, 0.6 + b * 0.6);
      key.intensity = 0.6 + k * 1.1;
    }
    this.scene.environmentIntensity = this.maskScene.environmentIntensity = 0.45 + l * 1.1;
  }

  /** Make sure the mesh faces the camera (normals out of the face). */
  private checkWinding(g: THREE.BufferGeometry) {
    if (this.windingChecked) return;
    g.computeVertexNormals();
    const nz = g.getAttribute("normal").getZ(1); // nose tip
    if (nz < 0) {
      for (const arr of [this.indices, this.openIndices]) {
        for (let i = 0; i < arr.length; i += 3) {
          const t = arr[i + 1];
          arr[i + 1] = arr[i + 2];
          arr[i + 2] = t;
        }
      }
      for (const s of this.slots) s.maskMesh.geometry.getIndex()!.needsUpdate = true;
    }
    this.windingChecked = true;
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

  /** Renders into `this.canvas` at the output size. Returns false when nothing was drawn. */
  render(video: CameraFrame, faces: Face[], vp: Viewport, t: number): boolean {
    const vw = video.width, vh = video.height;
    if (!vw || !vh || !this.fxId) return false;
    const W = vp.w, H = vp.h;
    if (this.canvas.width !== W || this.canvas.height !== H) this.renderer.setSize(W, H, false);

    const cx = vp.crop.x * vw, cy = vp.crop.y * vh, cw = vp.crop.w * vw, ch = vp.crop.h * vh;
    this.camera.aspect = vw / vh;
    this.camera.setViewOffset(vw, vh, cx, cy, cw, ch);
    this.camera.updateProjectionMatrix();
    Object.assign(this.maskCam, { left: cx, right: cx + cw, top: -cy, bottom: -(cy + ch) });
    this.maskCam.updateProjectionMatrix();

    this.estimateLight(video);
    if (this.pulse && this.maskMat && "emissiveIntensity" in this.maskMat) {
      (this.maskMat as THREE.MeshStandardMaterial).emissiveIntensity = 1.6 + Math.sin(t * 3) * 0.5;
    }

    this.slots.forEach((s, i) => {
      const f = faces[i];
      const on = !!f;
      s.maskMesh.visible = on && !!this.maskMat;
      s.mouthMesh.visible = s.maskMesh.visible && !!this.mouthMat;
      s.anchor.visible = on && !!f.matrix;
      if (!on) return;

      if (f.matrix) {
        s.anchor.matrix.fromArray(f.matrix);
        s.anchor.matrixWorldNeedsUpdate = true;
      }
      s.avatar?.update(f.expr, t);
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
        for (let k = 0; k < 468; k++) {
          const n = f.norm[k];
          const x = n.x * vw, y = n.y * vh;
          const up = y < my ? INFLATE_UP : 1;
          pp[k * 3] = mx + (x - mx) * INFLATE;
          pp[k * 3 + 1] = -(my + (y - my) * INFLATE * up);
          pp[k * 3 + 2] = -n.z * vw * INFLATE;
        }
        const g = s.maskMesh.geometry;
        g.getAttribute("position").needsUpdate = true;
        this.checkWinding(g);
        g.computeVertexNormals();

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

    const r = this.renderer;
    r.setRenderTarget(null);
    r.clear(true, true, true);
    r.render(this.maskScene, this.maskCam);
    r.clearDepth();
    r.render(this.scene, this.camera);
    return true;
  }

  dispose() {
    for (const s of this.slots) if (s.headwear) this.disposeObject(s.headwear, this.maskMat);
    if (this.maskMat) this.disposeMaterial(this.maskMat);
    if (this.mouthMat) this.disposeMaterial(this.mouthMat);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
