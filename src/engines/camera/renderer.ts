// Per-frame pipeline:
//   camera → [crop · mirror · face warps] → [beauty] → [background] → [gesture fx behind you]
//          → [3D lens + face paint] → [gesture fx in front] → [filter] → GL canvas
//   GL canvas → compose canvas (+ caption) = what you see and what gets captured.
// The colour filter runs last so it grades the lens together with the scene.
import { GL, type Target } from "./gl";
import { BACKGROUND_FS, BEHIND_FS, BLUR_FS, COPY_FS, MAX_WARPS, MOSAIC_FS, OVERLAY_FS, PRIVACY_FS, SOURCE_FS } from "./shaders";
import { buildFilterShader, FILTERS_BY_ID } from "./filters";
import { DEFAULT_CUSTOM, LENSES_BY_ID, type CustomSpec } from "./lenses";
import { BACKGROUNDS_BY_ID } from "./backgrounds";
import { FaceTracker, HandTracker, Segmenter, type CameraFrame, type Face, type Hand, type Viewport } from "./vision";
import { GestureFx } from "./effects";
import { MaskCompositor, type QualityLevel } from "./composite";
import type { ThreeLayer } from "./three/layer";

export type ModelStatus = "idle" | "loading" | "ready" | "error";

export type RendererStatus = {
  face: ModelStatus;
  segmentation: ModelStatus;
  effects3d: ModelStatus;
  hands: ModelStatus;
  faces: number;
  /** True while the privacy shield is hiding the frame. */
  shielded: boolean;
  error?: string;
};

export type Selection = {
  lens: string;
  filter: string;
  background: string;
  intensity: number; // 0..1
  caption: string;
  captionY: number; // 0..1 from the top
  hood: boolean; // cover hair and ears too
  gestures: boolean; // hand-gesture effects
  custom: CustomSpec; // colours and pattern of the custom mask
  /** How richly the mask is blended into the picture. "auto" steps down when frames take too long. */
  quality: Quality;
};
export const QUALITIES = ["auto", "high", "low"] as const;
export type Quality = (typeof QUALITIES)[number];

export class MysticCamRenderer {
  readonly output: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private glCanvas = document.createElement("canvas");
  private g: GL;

  private videoTex: WebGLTexture;
  private segTex: WebGLTexture;
  private faceMaskTex: WebGLTexture;
  private overlayTex: WebGLTexture;
  private fxBehindTex: WebGLTexture;
  private fxFrontTex: WebGLTexture;
  private bgTex: WebGLTexture;
  private bgSize = { w: 1, h: 1 };
  private hasBgImage = false;

  private A!: Target;
  private B!: Target;
  private Q1!: Target;
  private Q2!: Target;

  private maskCanvas = document.createElement("canvas");
  private maskCtx = this.maskCanvas.getContext("2d")!;

  private tracker: FaceTracker | null = null;
  private trackerPromise: Promise<void> | null = null;
  private segmenter: Segmenter | null = null;
  private segPromise: Promise<void> | null = null;
  private hasMask = false;

  private hands: HandTracker | null = null;
  private handsPromise: Promise<void> | null = null;
  readonly fx = new GestureFx();

  private layer: ThreeLayer | null = null;
  private layerPromise: Promise<void> | null = null;

  private broken = new Set<string>();
  private compositor: MaskCompositor;
  private plainCutOut = false;
  private autoLevel: QualityLevel = 2;
  private pace = { last: 0, ms: 0, age: 0, before: 0, settled: false };
  private count = 0;
  private frame: CameraFrame = { image: document.createElement("canvas"), width: 0, height: 0, time: -1 };
  private frameCtx = this.frame.image.getContext("2d", { alpha: false })!;

  mirror = true;
  sel: Selection = { lens: "none", filter: "none", background: "none", intensity: 1, caption: "", captionY: 0.68, hood: false, gestures: true, custom: DEFAULT_CUSTOM, quality: "auto" };
  status: RendererStatus = { face: "idle", segmentation: "idle", effects3d: "idle", hands: "idle", faces: 0, shielded: false };
  onStatus?: (s: RendererStatus) => void;
  /** Stands in for the face tracker (used by the lab). */
  faceSource?: (vp: Viewport) => Face[];
  /** Stands in for person segmentation (used by the lab). */
  personSource?: () => { mask: Uint8Array; w: number; h: number };

  constructor(output: HTMLCanvasElement) {
    this.output = output;
    this.ctx = output.getContext("2d")!;
    this.g = new GL(this.glCanvas);
    this.compositor = new MaskCompositor(this.g);
    this.videoTex = this.g.texture();
    this.segTex = this.g.texture();
    this.faceMaskTex = this.g.texture();
    this.overlayTex = this.g.texture();
    this.fxBehindTex = this.g.texture();
    this.fxFrontTex = this.g.texture();
    this.bgTex = this.g.texture();
    this.resize(output.width || 720, output.height || 1280);
  }

  resize(w: number, h: number) {
    w = Math.max(2, Math.round(w));
    h = Math.max(2, Math.round(h));
    if (this.output.width !== w || this.output.height !== h) {
      this.output.width = w;
      this.output.height = h;
    }
    this.glCanvas.width = w;
    this.glCanvas.height = h;
    this.A = this.g.target(w, h, this.A);
    this.B = this.g.target(w, h, this.B);
    const qw = Math.max(2, Math.round(w / 4)), qh = Math.max(2, Math.round(h / 4));
    this.Q1 = this.g.target(qw, qh, this.Q1);
    this.Q2 = this.g.target(qw, qh, this.Q2);
    this.maskCanvas.width = qw;
    this.maskCanvas.height = qh;
  }

  setBackgroundImage(src: HTMLImageElement | ImageBitmap) {
    this.g.upload(this.bgTex, src);
    this.bgSize = { w: src.width, h: src.height };
    this.hasBgImage = true;
  }

  private setStatus(patch: Partial<RendererStatus>) {
    const next = { ...this.status, ...patch };
    if (
      next.face !== this.status.face ||
      next.segmentation !== this.status.segmentation ||
      next.effects3d !== this.status.effects3d ||
      next.hands !== this.status.hands ||
      next.faces !== this.status.faces ||
      next.shielded !== this.status.shielded ||
      next.error !== this.status.error
    ) {
      this.status = next;
      this.onStatus?.(next);
    }
  }

  private ensureTracker() {
    if (this.trackerPromise) return;
    this.setStatus({ face: "loading" });
    this.trackerPromise = FaceTracker.create(2)
      .then((t) => {
        this.tracker = t;
        this.setStatus({ face: "ready" });
      })
      .catch((e: Error) => {
        this.trackerPromise = null;
        this.setStatus({ face: "error", error: `Face tracking failed to load: ${e.message}` });
      });
  }

  private ensureSegmenter() {
    if (this.segPromise) return;
    this.setStatus({ segmentation: "loading" });
    this.segPromise = Segmenter.create()
      .then((s) => {
        this.segmenter = s;
        this.setStatus({ segmentation: "ready" });
      })
      .catch((e: Error) => {
        this.segPromise = null;
        this.setStatus({ segmentation: "error", error: `Background effects failed to load: ${e.message}` });
      });
  }

  private ensureHands() {
    if (this.handsPromise) return;
    this.setStatus({ hands: "loading" });
    this.handsPromise = HandTracker.create()
      .then((h) => {
        this.hands = h;
        this.setStatus({ hands: "ready" });
      })
      .catch((e: Error) => {
        this.handsPromise = null;
        this.setStatus({ hands: "error", error: `Hand gestures failed to load: ${e.message}` });
      });
  }

  private ensureLayer() {
    if (this.layerPromise) return;
    this.setStatus({ effects3d: "loading" });
    this.layerPromise = import("./three/layer")
      .then((m) => {
        this.layer = new m.ThreeLayer();
        this.setStatus({ effects3d: "ready" });
      })
      .catch((e: Error) => {
        this.layerPromise = null;
        this.setStatus({ effects3d: "error", error: `3D effects failed to load: ${e.message}` });
      });
  }

  /** Retry a model that failed to load. */
  retry() {
    if (this.status.face === "error") this.setStatus({ face: "idle", error: undefined });
    if (this.status.segmentation === "error") this.setStatus({ segmentation: "idle", error: undefined });
    if (this.status.effects3d === "error") this.setStatus({ effects3d: "idle", error: undefined });
    if (this.status.hands === "error") this.setStatus({ hands: "idle", error: undefined });
  }

  /** Current effect level: 2 is everything, 0 is the plain cut-out. */
  get level(): QualityLevel {
    return this.sel.quality === "high" ? 2 : this.sel.quality === "low" ? 0 : this.autoLevel;
  }

  /**
   * Auto quality: below about 27 fps for two seconds, drop the most expensive effects first. If a
   * step brings no real gain, something else is slow (usually face tracking), so it is undone.
   */
  private watchPace(now: number) {
    const p = this.pace, dt = now - p.last;
    p.last = now;
    if (this.sel.quality !== "auto" || dt <= 0 || dt > 250) return; // paused, hidden or just started
    p.ms = p.ms ? p.ms + (dt - p.ms) * 0.05 : dt;
    p.age += dt;
    if (p.age < 3000) return;
    if (p.before) {
      if (p.ms > p.before * 0.92) {
        this.autoLevel = (this.autoLevel + 1) as QualityLevel;
        p.settled = true;
      }
      p.before = p.age = 0;
    } else if (!p.settled && p.ms > 37 && this.autoLevel > 0) {
      p.before = p.ms;
      p.ms = p.age = 0;
      this.autoLevel = (this.autoLevel - 1) as QualityLevel;
    }
  }

  /** Resolves once everything the 3D layer loads in the background has arrived. */
  async whenSettled(): Promise<void> {
    await this.layerPromise;
    await this.layer?.settled;
    await this.layer?.avatarReady;
  }

  private refreshPerson(video: CameraFrame) {
    if (this.personSource) {
      const p = this.personSource();
      this.g.uploadMask(this.segTex, p.mask, p.w, p.h);
      this.hasMask = true;
    } else if (this.segmenter?.update(video) && this.segmenter.mask) {
      this.g.uploadMask(this.segTex, this.segmenter.mask, this.segmenter.maskW, this.segmenter.maskH);
      this.hasMask = true;
    }
  }

  private viewport(video: CameraFrame): Viewport {
    const W = this.output.width, H = this.output.height;
    const va = video.width / video.height;
    const ca = W / H;
    const crop = va > ca
      ? { w: ca / va, h: 1, x: (1 - ca / va) / 2, y: 0 }
      : { w: 1, h: va / ca, x: 0, y: (1 - va / ca) / 2 };
    return { w: W, h: H, crop, mirror: this.mirror };
  }

  /** Freeze the current camera frame; see CameraFrame. */
  private freeze(video: HTMLVideoElement): CameraFrame {
    const f = this.frame, w = video.videoWidth, h = video.videoHeight;
    if (f.width === w && f.height === h && f.time === video.currentTime) return f;
    if (f.width !== w || f.height !== h) {
      f.image.width = f.width = w;
      f.image.height = f.height = h;
    }
    f.time = video.currentTime;
    this.frameCtx.drawImage(video, 0, 0, w, h);
    return f;
  }

  render(source: HTMLVideoElement, now: number) {
    if (source.readyState < 2 || !source.videoWidth) return;
    const video = this.freeze(source);
    const t = now / 1000;
    this.count++;
    this.watchPace(now);
    const level = this.level;

    const W = this.output.width, H = this.output.height;
    const vp = this.viewport(video);
    const lens = LENSES_BY_ID.get(this.sel.lens) ?? LENSES_BY_ID.get("none")!;
    const bg = BACKGROUNDS_BY_ID.get(this.sel.background) ?? BACKGROUNDS_BY_ID.get("none")!;
    const filter = FILTERS_BY_ID.get(this.sel.filter) ?? FILTERS_BY_ID.get("none")!;

    // ---- face tracking
    let faces: Face[] = [];
    // Gesture effects aim at your eyes and head, so they need face tracking too.
    if (lens.needsFace || this.sel.gestures) {
      if (this.faceSource) faces = this.faceSource(vp);
      else if (this.status.face !== "error") this.ensureTracker();
      if (this.tracker) faces = this.tracker.detect(video, vp);
    }
    this.setStatus({ faces: faces.length });

    // ---- hand gestures → effect layers
    let hands: Hand[] = [];
    if (this.sel.gestures) {
      if (this.status.hands !== "error") this.ensureHands();
      // Load the person mask ahead of time so the first effect already sits behind you.
      if (this.status.segmentation !== "error") this.ensureSegmenter();
      if (this.hands) hands = this.hands.detect(video, vp);
    }
    const fxOn = this.sel.gestures || this.fx.busy ? this.fx.update(hands, faces, W, H, t) : { behind: false, front: false };

    const g = this.g;
    const crop = [vp.crop.x, vp.crop.y, vp.crop.w, vp.crop.h];
    g.upload(this.videoTex, video.image);

    // ---- pass 1: crop + mirror
    g.draw(g.program("source", SOURCE_FS), this.A, { u_video: this.videoTex }, {
      u_res: [W, H], u_time: t, u_crop: crop, u_mirror: this.mirror ? 1 : 0,
      u_warp: new Float32Array(MAX_WARPS * 4), u_warpDir: new Float32Array(MAX_WARPS * 4), u_warpCount: { i: 0 },
    });
    let cur = this.A;
    const other = () => (cur === this.A ? this.B : this.A);


    // ---- person mask, shared by backgrounds and effects drawn behind you
    const bgOn = bg.mode !== 0 && !(bg.mode === 4 && !this.hasBgImage);
    if (bgOn || this.fx.needsMask) {
      if (this.status.segmentation !== "error") this.ensureSegmenter();
      this.refreshPerson(video);
    } else if (lens.fx && level === 2 && (this.personSource || this.segmenter)) {
      // The shadow is soft, so an occasional update of the person mask is enough.
      if (this.personSource || !this.hasMask || this.count % 12 === 0) this.refreshPerson(video);
    } else this.hasMask = false;

    // ---- background
    if (bgOn) {
      if (this.hasMask) {
        if (bg.mode === 1) {
          const copy = g.program("copy", COPY_FS);
          const blur = g.program("blur", BLUR_FS);
          g.draw(copy, this.Q1, { u_src: cur.tex }, { u_res: [this.Q1.w, this.Q1.h] });
          for (let k = 0; k < 3; k++) {
            const s = 1 + k;
            g.draw(blur, this.Q2, { u_src: this.Q1.tex }, { u_res: [this.Q1.w, this.Q1.h], u_dir: [s / this.Q1.w, 0] });
            g.draw(blur, this.Q1, { u_src: this.Q2.tex }, { u_res: [this.Q1.w, this.Q1.h], u_dir: [0, s / this.Q1.h] });
          }
        }
        const ia = this.bgSize.w / this.bgSize.h, oa = W / H;
        const cover = ia > oa ? [oa / ia, 1, (1 - oa / ia) / 2, 0] : [1, ia / oa, 0, (1 - ia / oa) / 2];
        const out = other();
        g.draw(g.program("background", BACKGROUND_FS), out,
          { u_src: cur.tex, u_blur: this.Q1.tex, u_mask: this.segTex, u_bg: this.bgTex },
          { u_res: [W, H], u_time: t, u_crop: crop, u_mirror: this.mirror ? 1 : 0, u_mode: { i: bg.mode }, u_style: { i: bg.style ?? 0 }, u_bgCover: cover },
        );
        cur = out;
      }
    }

    // ---- gesture effects behind you (cut around you by the person mask)
    if (fxOn.behind) {
      g.upload(this.fxBehindTex, this.fx.behind, true);
      const out = other();
      g.draw(g.program("behind", BEHIND_FS), out, { u_src: cur.tex, u_overlay: this.fxBehindTex, u_mask: this.segTex }, {
        u_res: [W, H], u_crop: crop, u_mirror: this.mirror ? 1 : 0, u_hasMask: this.hasMask ? 1 : 0,
      });
      cur = out;
    }

    // ---- mask (3D mesh mask / helmet / mosaic), composited before the filter
    let covered = false;
    if (lens.fx) {
      if (this.status.effects3d !== "error") this.ensureLayer();
      if (this.layer) {
        this.layer.setDetail(level);
        this.layer.setEffect(lens.fx, this.sel.hood && !lens.helmet, this.sel.custom);
        if (faces.length && this.layer.render(video, faces, vp, t, level > 0 && !this.plainCutOut)) {
          g.upload(this.overlayTex, this.layer.canvas);
          const out = other();
          try {
            if (this.plainCutOut) throw null;
            this.compositor.draw(out, cur.tex, this.overlayTex, level === 2 && this.hasMask ? this.segTex : null, faces, vp, video.width, t, this.layer.info, level);
          } catch (e) {
            // A driver that rejects the shaders still gets a fully covering mask, just less blended.
            if (e) console.error(e);
            if (!this.plainCutOut) {
              this.plainCutOut = true;
              this.layer.render(video, faces, vp, t, false);
              g.upload(this.overlayTex, this.layer.canvas);
            }
            g.draw(g.program("overlay", OVERLAY_FS), out, { u_src: cur.tex, u_overlay: this.overlayTex }, { u_res: [W, H], u_mirror: this.mirror ? 1 : 0 });
          }
          cur = out;
          covered = true;
        }
      }
    } else {
      this.layer?.setEffect("", false);
    }
    if (lens.mosaic && faces.length) {
      this.drawFaceMask(faces, 1.3);
      g.upload(this.faceMaskTex, this.maskCanvas);
      const out = other();
      g.draw(g.program("mosaic", MOSAIC_FS), out, { u_src: cur.tex, u_mask: this.faceMaskTex }, {
        u_res: [W, H], u_cell: Math.max(14, faces[0].width / 4.5), // big blocks: features unreadable
      });
      cur = out;
      covered = true;
    }

    // ---- gesture effects in front (lasers, confetti, flashes)
    if (fxOn.front) {
      g.upload(this.fxFrontTex, this.fx.front, true);
      const out = other();
      g.draw(g.program("overlay", OVERLAY_FS), out, { u_src: cur.tex, u_overlay: this.fxFrontTex }, { u_res: [W, H], u_mirror: 0 });
      cur = out;
    }

    // ---- privacy shield: never show an uncovered face while a covering mask is selected
    const shielded = lens.cover && !covered;
    this.setStatus({ shielded });
    if (shielded) {
      const out = other();
      g.draw(g.program("privacy", PRIVACY_FS), out, { u_src: cur.tex }, { u_res: [W, H] });
      cur = out;
    }

    // ---- colour / style filter → GL canvas (falls back to Original if a shader won't compile)
    const fx = this.broken.has(filter.id) ? FILTERS_BY_ID.get("none")! : filter;
    let prog;
    try {
      prog = g.program(`filter:${fx.id}`, buildFilterShader(fx));
    } catch (e) {
      console.error(e);
      this.broken.add(fx.id);
      prog = g.program("filter:none", buildFilterShader(FILTERS_BY_ID.get("none")!));
    }
    g.draw(prog, null, { u_src: cur.tex }, {
      u_res: [W, H], u_time: t, u_intensity: fx.adjustable ? this.sel.intensity : 1, u_shake: fxOn.front || fxOn.behind ? [this.fx.shake.x, this.fx.shake.y] : [0, 0],
    });

    // ---- compose
    const ctx = this.ctx;
    ctx.drawImage(this.glCanvas, 0, 0);
    if (this.sel.caption.trim()) this.drawCaption();
  }

  private drawFaceMask(faces: Face[], inflate = 1) {
    const c = this.maskCtx;
    const s = this.maskCanvas.width / this.output.width;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.maskCanvas.width, this.maskCanvas.height);
    // Feathered fill via an offset shadow (ctx.filter isn't supported everywhere).
    const off = 10000;
    c.fillStyle = "#fff";
    c.shadowColor = "#fff";
    c.shadowOffsetX = off;
    c.shadowBlur = Math.max(2, faces[0].width * s * 0.08);
    for (const f of faces) {
      const cx = f.oval.reduce((a, p) => a + p.x, 0) / f.oval.length;
      const cy = f.oval.reduce((a, p) => a + p.y, 0) / f.oval.length;
      c.beginPath();
      f.oval.forEach((p, k) => {
        const x = (cx + (p.x - cx) * inflate) * s - off, y = (cy + (p.y - cy) * inflate) * s;
        if (k) c.lineTo(x, y);
        else c.moveTo(x, y);
      });
      c.closePath();
      c.fill();
    }
    c.shadowColor = "transparent";
  }

  private drawCaption() {
    const ctx = this.ctx;
    const W = this.output.width, H = this.output.height;
    const size = Math.round(Math.min(W, H) * 0.06);
    const bandH = size * 1.7;
    const y = Math.min(H - bandH, Math.max(0, this.sel.captionY * H - bandH / 2));
    ctx.save();
    ctx.fillStyle = "rgba(17,24,39,0.6)";
    ctx.fillRect(0, y, W, bandH);
    ctx.fillStyle = "#ffffff";
    ctx.font = `${size}px Bangers, Impact, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(this.sel.caption, W / 2, y + bandH / 2 + size * 0.05, W * 0.92);
    ctx.restore();
  }

  dispose() {
    this.tracker?.close();
    this.segmenter?.close();
    this.hands?.close();
    this.layer?.dispose();
    this.g.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
