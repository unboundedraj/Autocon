// A lit stand-in person for the lab, rendered into a canvas that plays the part of the camera.
// In "coverage" mode the face glows magenta (then green) and everything else is black, so a pixel
// that shows both colours in turn is skin the mask failed to hide.
import * as THREE from "three";
import { CANON_INDICES, CANON_POSITIONS } from "../three/canonicalFace";
import { EYE_A, EYE_B, LIPS_INNER } from "../three/masks";
import { LAB_FOV, moodPositions, poseMatrix, type Mood, type Pose } from "./fakeFace";

export type Room = "bright" | "dim" | "side" | "coverage";
export type Marker = "#ff00ff" | "#00ff00";

const ROOMS: Record<Exclude<Room, "coverage">, { wall: [string, string]; key: [string, number, THREE.Vector3Tuple]; fill: number; glow: [number, number, string] }> = {
  bright: { wall: ["#cfd6d8", "#8f9a9d"], key: ["#fff6ea", 2.4, [-0.4, 1, 1.4]], fill: 1.5, glow: [0.25, 0.3, "rgba(255,255,255,0.9)"] },
  dim: { wall: ["#2a2d38", "#14161d"], key: ["#a9b8ff", 0.5, [0.3, 1, 1]], fill: 0.3, glow: [0.7, 0.35, "rgba(90,110,190,0.5)"] },
  side: { wall: ["#8a5a35", "#1d1512"], key: ["#ffb066", 3.4, [-1.6, 0.35, 0.5]], fill: 0.25, glow: [0.05, 0.4, "rgba(255,190,110,0.95)"] },
};

export class StandIn {
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private head = new THREE.Group();
  private face: THREE.Mesh;
  private skin = new THREE.MeshStandardMaterial({ color: "#c98f6b", roughness: 0.55 });
  private magenta = new THREE.MeshBasicMaterial({ color: "#ff00ff", side: THREE.DoubleSide, toneMapped: false });
  private black = new THREE.MeshBasicMaterial({ color: "#000000" });
  private key = new THREE.DirectionalLight();
  private hemi = new THREE.HemisphereLight("#ffffff", "#776655", 1);
  private walls = new Map<string, THREE.Texture>();

  constructor(w: number, h: number) {
    this.canvas = document.createElement("canvas");
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setSize(w, h, false);
    this.camera = new THREE.PerspectiveCamera(LAB_FOV, w / h, 1, 1000);
    this.scene.add(this.key, this.hemi, this.head);

    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(CANON_POSITIONS.slice(), 3));
    const idx = Array.from(CANON_INDICES);
    for (const loop of [EYE_A, EYE_B, LIPS_INNER]) for (let k = 1; k < loop.length - 1; k++) idx.push(loop[0], loop[k], loop[k + 1]);
    g.setIndex(idx);
    this.face = new THREE.Mesh(g, this.skin);
    this.face.frustumCulled = false;
    this.skin.side = THREE.DoubleSide;

    const part = (geo: THREE.BufferGeometry, mat: THREE.Material, at: THREE.Vector3Tuple, scale: THREE.Vector3Tuple, to: THREE.Object3D) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(...at);
      m.scale.set(...scale);
      to.add(m);
      return m;
    };
    const ball = new THREE.SphereGeometry(1, 48, 32);
    const hair = new THREE.MeshStandardMaterial({ color: "#2a1c14", roughness: 0.8 });
    const shirt = new THREE.MeshStandardMaterial({ color: "#5b6b7d", roughness: 0.95 });
    this.head.add(this.face);
    part(ball, hair, [0, 4.6, -4.6], [8.4, 8.6, 9.6], this.head);
    part(ball, this.skin, [0, -1.5, -4.2], [7.4, 8.2, 7.2], this.head);
    for (const s of [-1, 1]) part(ball, this.skin, [s * 8.0, 0.4, -4.6], [0.9, 3.0, 1.8], this.head);
    // Neck and shoulders stay put; only the head turns.
    part(new THREE.CylinderGeometry(5.4, 6.4, 14, 40), this.skin, [0, -13, -53], [1, 1, 1], this.scene);
    part(ball, shirt, [0, -31, -55], [23, 14, 10], this.scene);
    part(new THREE.TorusGeometry(6.6, 1.1, 12, 48), shirt, [0, -17.6, -53], [1, 1, 1], this.scene).rotation.x = Math.PI / 2 - 0.2;
  }

  private wall(room: Exclude<Room, "coverage">) {
    let t = this.walls.get(room);
    if (!t) {
      const c = document.createElement("canvas");
      c.width = 640;
      c.height = 480;
      const x = c.getContext("2d")!;
      const R = ROOMS[room];
      const g = x.createLinearGradient(0, 0, 640, 200);
      g.addColorStop(0, R.wall[0]);
      g.addColorStop(1, R.wall[1]);
      x.fillStyle = g;
      x.fillRect(0, 0, 640, 480);
      x.filter = "blur(14px)";
      x.fillStyle = "rgba(0,0,0,0.18)";
      x.fillRect(430, 120, 130, 360); // a shelf
      for (let k = 0; k < 5; k++) { x.fillStyle = ["#a14b3b", "#c9a45c", "#3f6b72", "#7d8a5a", "#5a4a78"][k]; x.globalAlpha = 0.35; x.fillRect(440 + k * 22, 170, 16, 60); }
      x.globalAlpha = 1;
      const b = x.createRadialGradient(R.glow[0] * 640, R.glow[1] * 480, 10, R.glow[0] * 640, R.glow[1] * 480, 210);
      b.addColorStop(0, R.glow[2]);
      b.addColorStop(1, "rgba(0,0,0,0)");
      x.filter = "none";
      x.fillStyle = b;
      x.fillRect(0, 0, 640, 480);
      t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      this.walls.set(room, t);
    }
    return t;
  }

  render(pose: Pose, mood: Mood, room: Room, marker: Marker = "#ff00ff") {
    this.magenta.color.set(marker);
    this.head.matrixAutoUpdate = false;
    this.head.matrix.fromArray(poseMatrix(pose));
    this.head.matrixWorldNeedsUpdate = true;
    const pos = this.face.geometry.getAttribute("position") as THREE.BufferAttribute;
    (pos.array as Float32Array).set(moodPositions(mood));
    pos.needsUpdate = true;
    this.face.geometry.computeVertexNormals();
    if (room === "coverage") {
      this.scene.background = new THREE.Color("#000000");
      // First everything in black, then the face on top of the same depth.
      this.scene.overrideMaterial = this.black;
      this.face.visible = false;
      this.renderer.autoClear = true;
      this.renderer.render(this.scene, this.camera);
      this.scene.overrideMaterial = null;
      this.scene.background = null;
      this.face.visible = true;
      this.face.material = this.magenta;
      const others: THREE.Object3D[] = [];
      this.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh && o !== this.face) others.push(o); });
      others.forEach((o) => (o.visible = false));
      this.renderer.autoClear = false;
      this.renderer.render(this.scene, this.camera);
      others.forEach((o) => (o.visible = true));
      this.renderer.autoClear = true;
      this.face.material = this.skin;
      return;
    }
    const R = ROOMS[room];
    this.scene.background = this.wall(room);
    this.key.color.set(R.key[0]);
    this.key.intensity = R.key[1];
    this.key.position.set(...R.key[2]);
    this.hemi.intensity = R.fill;
    this.renderer.render(this.scene, this.camera);
  }

  /** Who is where: the person in white, as segmentation would report it. */
  matte(w = 256, h = 192): { mask: Uint8Array<ArrayBuffer>; w: number; h: number } {
    const g = this.renderer;
    const rt = (this.rt ??= new THREE.WebGLRenderTarget(w, h));
    const bg = this.scene.background, white = this.magenta.color.getHex();
    this.scene.background = null;
    this.magenta.color.set("#ffffff");
    this.scene.overrideMaterial = this.magenta;
    g.setRenderTarget(rt);
    g.setClearColor(0, 1);
    g.clear();
    g.render(this.scene, this.camera);
    const px = new Uint8Array(w * h * 4), mask = new Uint8Array(w * h);
    g.readRenderTargetPixels(rt, 0, 0, w, h, px);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) mask[y * w + x] = px[((h - 1 - y) * w + x) * 4];
    g.setRenderTarget(null);
    this.scene.overrideMaterial = null;
    this.scene.background = bg;
    this.magenta.color.setHex(white);
    return { mask, w, h };
  }
  private rt: THREE.WebGLRenderTarget | null = null;

  dispose() {
    this.rt?.dispose();
    this.walls.forEach((t) => t.dispose());
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
