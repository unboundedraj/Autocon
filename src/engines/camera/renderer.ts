// Tracking runs in background workers. A captured frame is frozen and only drawn once its own
// tracking results are back, so the mask always matches the picture it is drawn on.
//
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
import { placeFaces, placeHands, type CameraFrame, type Face, type FaceReading, type HandReading, type PersonMask, type Viewport } from "./vision";
import { Lane } from "./tracking";
import type { TrackerKind } from "./tracking.worker";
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
/**
 * Where each model runs best together (measured with gestures on: 30 fps, against 19 with all on the
 * GPU). The face model is light, and off the GPU it no longer queues behind the drawing. If one won't
 * start there, the other is used.
 */
const PREFER: Record<TrackerKind, "GPU" | "CPU"> = { face: "CPU", hands: "GPU", person: "GPU" };
/** With no new camera frame, still redraw this often (ms) so effects keep moving. */
const IDLE_REDRAW = 40;
export const QUALITIES = ["auto", "high", "low"] as const;
export type Quality = (typeof QUALITIES)[number];

/** A frozen camera frame together with what was found in it. */
type Shot = { frame: CameraFrame; ctx: CanvasRenderingContext2D; faces: FaceReading[] | null; person: PersonMask | null };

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

  private lanes: { face?: Lane<FaceReading[]>; hands?: Lane<HandReading[]>; person?: Lane<PersonMask> } = {};
  private opening = new Set<TrackerKind>();
  private hasMask = false;
  /** Latest results that needn't match the picture exactly: gestures, and the person mask for soft shadows. */
  private handsSeen: HandReading[] = [];
  private looseMask: PersonMask | null = null;

  private pool: Shot[] = [];
  /** On screen, tracked and waiting to be shown, and still being tracked. */
  private shown: Shot | null = null;
  private ready: Shot | null = null;
  private pending: Shot | null = null;
  private capturedTime = -1;
  /** Camera frames counted by the browser, and when the last one came. */
  private seen = { video: null as HTMLVideoElement | null, frames: 0, at: 0 };
  private lastDraw = 0;
  private source: HTMLVideoElement | null = null;
  private closed = false;
  readonly fx = new GestureFx();

  private layer: ThreeLayer | null = null;
  private layerPromise: Promise<void> | null = null;

  private broken = new Set<string>();
  private compositor: MaskCompositor;
  private plainCutOut = false;
  private autoLevel: QualityLevel = 2;
  private pace = { last: 0, ms: 0, age: 0, before: 0, settled: false };
  private count = 0;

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

  /** Start a tracker in the background. */
  private ensure(kind: TrackerKind) {
    const key = kind === "person" ? "segmentation" : kind;
    if (this.lanes[kind] || this.opening.has(kind) || this.status[key] === "error") return;
    this.opening.add(kind);
    this.setStatus({ [key]: "loading" });
    const what = { face: "Face tracking", hands: "Hand gestures", person: "Background effects" }[kind];
    const fail = (message: string) => {
      this.lanes[kind]?.close();
      delete this.lanes[kind];
      this.setStatus({ [key]: "error", error: `${what} stopped working: ${message}` });
    };
    Lane.open(kind, PREFER[kind])
      .then((lane) => {
        if (this.closed) return lane.close();
        lane.onBroken = fail;
        (this.lanes as Record<TrackerKind, Lane<unknown>>)[kind] = lane;
        this.setStatus({ [key]: "ready" });
      })
      .catch((e: Error) => fail(e.message))
      .finally(() => this.opening.delete(kind));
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

  private viewport(video: CameraFrame): Viewport {
    const W = this.output.width, H = this.output.height;
    const va = video.width / video.height;
    const ca = W / H;
    const crop = va > ca
      ? { w: ca / va, h: 1, x: (1 - ca / va) / 2, y: 0 }
      : { w: 1, h: va / ca, x: 0, y: (1 - va / ca) / 2 };
    return { w: W, h: H, crop, mirror: this.mirror };
  }

  /** Freeze the current camera frame into a spare buffer; see CameraFrame. */
  private freeze(video: HTMLVideoElement): Shot {
    let s = this.pool.find((x) => x !== this.shown && x !== this.ready && x !== this.pending);
    if (!s) {
      const image = document.createElement("canvas");
      s = { frame: { image, width: 0, height: 0, time: -1 }, ctx: image.getContext("2d", { alpha: false })!, faces: null, person: null };
      this.pool.push(s);
    }
    const f = s.frame, w = video.videoWidth, h = video.videoHeight;
    if (f.width !== w || f.height !== h) {
      f.image.width = f.width = w;
      f.image.height = f.height = h;
    }
    f.time = this.capturedTime = this.frameKey(video);
    s.ctx.drawImage(video, 0, 0, w, h);
    s.faces = s.person = null;
    return s;
  }

  private get needs() {
    const lens = LENSES_BY_ID.get(this.sel.lens), bg = BACKGROUNDS_BY_ID.get(this.sel.background);
    return { face: !!lens?.needsFace || this.sel.gestures, person: !!bg && bg.mode !== 0 && !(bg.mode === 4 && !this.hasBgImage) };
  }

  /**
   * Changes once per camera frame. A live camera's currentTime runs like a clock, so the browser's
   * own frame callback is used; it can pause in hidden tabs, where time in 1/30 s steps stands in.
   */
  private frameKey(v: HTMLVideoElement): number {
    const seen = this.seen;
    if (seen.video !== v && "requestVideoFrameCallback" in v) {
      seen.video = v;
      const count = () => {
        if (this.closed || seen.video !== v) return;
        seen.frames++;
        seen.at = performance.now();
        v.requestVideoFrameCallback(count);
      };
      v.requestVideoFrameCallback(count);
    }
    return seen.video === v && performance.now() - seen.at < 200 ? seen.frames + 0.5 : Math.floor(v.currentTime * 30);
  }

  /** Take the next camera frame and start tracking it, unless one is already under way. */
  private capture() {
    const v = this.source;
    if (this.closed || this.pending || !v || v.readyState < 2 || !v.videoWidth || this.frameKey(v) === this.capturedTime) return;
    const need = this.needs, { face, hands, person } = this.lanes;
    const s = (this.pending = this.freeze(v));
    // These must belong to exactly this frame.
    const exact = [
      need.face && face ? face.run(s.frame).then((r) => { s.faces = r; }) : null,
      need.person && person ? person.run(s.frame).then((r) => { s.person = r; }) : null,
    ];
    // These may arrive whenever they are done, but they read this buffer, so it can't be reused before.
    const loose: Promise<unknown>[] = [];
    if (this.sel.gestures && hands && !hands.busy) loose.push(hands.run(s.frame).then((r) => { this.handsSeen = r ?? []; }));
    if (!need.person && person && !person.busy && this.wantsLooseMask()) loose.push(person.run(s.frame).then((r) => { this.looseMask = r ?? this.looseMask; }));
    loose.forEach((p) => p.catch(() => {}));
    void Promise.all(exact).then(() => {
      if (this.closed) return;
      this.pending = null;
      this.ready = s; // an older one that was never shown is simply dropped
      // Keep background trackers busy without waiting for the next repaint. (Main-thread tracking
      // must wait, or it would never let the page breathe.)
      if (exact.some(Boolean) && face?.background !== false && person?.background !== false) this.capture();
    });
  }

  private wantsLooseMask() {
    if (this.fx.needsMask) return true;
    // The shadow is soft, so an occasional update is enough.
    return !!LENSES_BY_ID.get(this.sel.lens)?.fx && this.level === 2 && (!this.hasMask || this.count % 12 === 0);
  }

  render(source: HTMLVideoElement, now: number) {
    if (source.readyState < 2 || !source.videoWidth) return;
    this.source = source;
    const need = this.needs;
    if (this.faceSource) {
      this.shown = this.freeze(source); // the lab brings its own tracking, in step
    } else {
      if (need.face) this.ensure("face");
      if (need.person || this.fx.needsMask) this.ensure("person");
      if (this.sel.gestures) {
        this.ensure("hands");
        this.ensure("person"); // ahead of time, so the first effect already sits behind you
      }
      this.capture();
      if (this.ready) {
        this.shown = this.ready;
        this.ready = null;
        this.count++;
        this.watchPace(now);
      } else if (!this.shown || now - this.lastDraw < IDLE_REDRAW) return;
    }
    this.lastDraw = now;
    this.draw(this.shown, now);
  }

  private draw(shot: Shot, now: number) {
    const video = shot.frame;
    const t = now / 1000;
    const level = this.level;

    const W = this.output.width, H = this.output.height;
    const vp = this.viewport(video);
    const lens = LENSES_BY_ID.get(this.sel.lens) ?? LENSES_BY_ID.get("none")!;
    const bg = BACKGROUNDS_BY_ID.get(this.sel.background) ?? BACKGROUNDS_BY_ID.get("none")!;
    const filter = FILTERS_BY_ID.get(this.sel.filter) ?? FILTERS_BY_ID.get("none")!;

    // ---- tracking results of this very frame. None means nobody is covered, and the shield goes up.
    const faces: Face[] = this.faceSource ? this.faceSource(vp) : placeFaces(shot.faces ?? [], vp);
    this.setStatus({ faces: faces.length });
    const hands = this.sel.gestures ? placeHands(this.handsSeen, vp) : [];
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
    const softShadow = !!lens.fx && level === 2;
    const mask = this.personSource?.() ?? shot.person ?? (this.fx.needsMask || softShadow ? this.looseMask : null);
    this.hasMask = !!mask;
    if (mask) g.uploadMask(this.segTex, mask.mask, mask.w, mask.h);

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
    this.closed = true;
    for (const l of Object.values(this.lanes)) l?.close();
    this.layer?.dispose();
    this.g.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
