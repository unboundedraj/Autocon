// Lazy-loaded MediaPipe face tracking, hand gestures and person segmentation.
// The WASM version must match the installed @mediapipe/tasks-vision (pinned in package.json).
import { FaceSteadier } from "./smoothing";
import type { FaceLandmarker, GestureRecognizer, ImageSegmenter } from "@mediapipe/tasks-vision";

const MP_VERSION = "1.5.0";
const WASM_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/wasm`;
const FACE_MODEL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
const GESTURE_MODEL =
  "https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/latest/gesture_recognizer.task";
const SEGMENT_MODEL =
  "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite";

// MediaPipe's WASM runtime writes routine status lines ("INFO: Created TensorFlow Lite XNNPACK
// delegate…", glog-style "I0000 …"/"W0000 …") to stderr, which surfaces as console.error and shows
// up as an error in Next's dev overlay/terminal. Downgrade just those lines to console.debug.
const MEDIAPIPE_LOG = /^(INFO:|[IW]\d{4} \d{2}:\d{2}:\d{2})/;
let consoleFiltered = false;
function quietMediaPipeLogs() {
  if (consoleFiltered) return;
  consoleFiltered = true;
  const error = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    if (typeof args[0] === "string" && MEDIAPIPE_LOG.test(args[0])) console.debug(...args);
    else error(...args);
  };
}

/** Checked at run time: bundlers rewrite `typeof window` when they build. */
export const IN_WORKER = "WorkerGlobalScope" in globalThis;

/** Bundlers may turn a module worker into a classic one. Only the classic kind accepts importScripts. */
function inModuleWorker() {
  if (!IN_WORKER) return false;
  try {
    (globalThis as unknown as { importScripts(...urls: string[]): void }).importScripts();
    return false;
  } catch {
    return true;
  }
}

let filesetPromise: Promise<{ mp: typeof import("@mediapipe/tasks-vision"); fileset: unknown }> | null = null;

function loadFileset() {
  quietMediaPipeLogs();
  filesetPromise ??= (async () => {
    const mp = await import("@mediapipe/tasks-vision");
    // Module workers can only load the ES-module build of the runtime, classic ones only the other.
    const fileset = await mp.FilesetResolver.forVisionTasks(WASM_BASE, inModuleWorker());
    return { mp, fileset };
  })().catch((e) => {
    filesetPromise = null; // allow a retry after a network failure
    throw e;
  });
  return filesetPromise;
}

export type Delegate = "GPU" | "CPU";
async function withFallback<T>(first: Delegate, create: (delegate: Delegate) => Promise<T>): Promise<T> {
  try {
    return await create(first);
  } catch {
    return await create(first === "GPU" ? "CPU" : "GPU");
  }
}

/** Monotonic timestamps: MediaPipe rejects repeated or decreasing values. */
function makeClock() {
  let last = 0;
  return () => {
    const now = performance.now();
    last = now > last ? now : last + 0.001;
    return last;
  };
}

// ---------------------------------------------------------------------------
// Geometry

/**
 * One frozen camera frame. Tracking takes tens of milliseconds and the video keeps playing
 * meanwhile, so everything (tracking, lighting, segmentation, the picture itself) must read the
 * same frozen frame; otherwise the mask lands where the face used to be and skin shows.
 */
export type CameraFrame = { image: HTMLCanvasElement; width: number; height: number; /** Changes with each new frame. */ time: number };
/** What the trackers look at: a frozen frame, or a copy of one inside a worker. */
export type TrackInput = { image: TexImageSource; width: number; height: number; time: number };

export type Pt = { x: number; y: number };

/** Maps normalised camera-frame points onto the visible canvas (y-down px). */
export type Viewport = {
  w: number;
  h: number;
  crop: { x: number; y: number; w: number; h: number };
  mirror: boolean;
};

export type Face = {
  /** Which tracked person this is (0 or 1); stays the same while they are in view. */
  slot: number;
  /** Raw normalised landmarks in the (unmirrored, uncropped) camera frame. */
  norm: { x: number; y: number; z: number }[];
  /** Column-major 4×4 canonical-face → camera transform (cm), when available. */
  matrix: Float32Array | null;
  blinkL: number;
  blinkR: number;
  pts: Pt[];
  eyeL: Pt; // screen-left eye
  eyeR: Pt;
  eyeOpenL: number; // 0 closed … 1 open
  eyeOpenR: number;
  nose: Pt;
  noseBridge: Pt;
  mouthTop: Pt;
  mouthBottom: Pt;
  mouthL: Pt;
  mouthR: Pt;
  mouthCenter: Pt;
  chin: Pt;
  forehead: Pt;
  cheekL: Pt;
  cheekR: Pt;
  center: Pt;
  width: number;
  height: number;
  roll: number; // radians, screen space
  up: Pt; // unit vector pointing to the top of the head
  oval: Pt[];
  mouthOpen: number; // 0..1
  smile: number; // 0..1
  browUp: number; // 0..1
  pucker: number; // 0..1
  /** Expression for animated avatars, in the canonical face frame (+x = the subject's left). */
  expr: Expression;
  /** Every blendshape score, under its ARKit name. */
  shapes: ReadonlyMap<string, number>;
};

export type Expression = {
  blinkL: number; // subject's left eye (canonical +x), 0 open … 1 shut
  blinkR: number;
  lookX: number; // gaze toward canonical +x, -1..1
  lookY: number; // gaze up, -1..1
  jaw: number; // 0..1
  smile: number;
  frown: number;
  pucker: number;
  browUp: number;
  browDown: number;
  cheekPuff: number;
  squint: number;
};

// Face-oval contour from the MediaPipe face mesh topology.
const FACE_OVAL = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136,
  172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
];

const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
export const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** MediaPipe doesn't document the packing; the face sits ~30-60 cm down -z, so find that translation. */
export function columnMajor(data: ArrayLike<number>): Float32Array {
  const m = new Float32Array(16);
  const isColumnMajor = Math.abs(data[14]) >= Math.abs(data[11]);
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 4; c++) m[c * 4 + r] = isColumnMajor ? data[c * 4 + r] : data[r * 4 + c];
  return m;
}

/** What tracking knows about one face, before it is placed on any canvas. */
export type FaceReading = { slot: number; norm: { x: number; y: number; z: number }[]; matrix: Float32Array | null; shapes: Map<string, number> | null };
/** Hand landmarks in the camera frame (0..1) and the recognised gesture. */
export type HandReading = { pts: Pt[]; gesture: string; score: number };
export type PersonMask = { mask: Uint8Array<ArrayBuffer>; w: number; h: number };

export const placeFaces = (r: FaceReading[], vp: Viewport): Face[] => r.map((f) => toFace(f.norm, f.shapes, vp, f.matrix, f.slot));
export const placeHands = (r: HandReading[], { crop, w, h, mirror }: Viewport): Hand[] =>
  r.map((x) => ({ ...x, pts: x.pts.map((l) => ({ x: (((mirror ? 1 - l.x : l.x) - crop.x) / crop.w) * w, y: ((l.y - crop.y) / crop.h) * h })) }));

export function toFace(
  landmarks: { x: number; y: number; z: number }[],
  blend: Map<string, number> | null,
  vp: Viewport,
  matrix: ArrayLike<number> | null,
  slot = 0,
): Face {
  const { crop, w, h, mirror } = vp;
  const pts = landmarks.map((l) => {
    const fx = mirror ? 1 - l.x : l.x;
    return { x: ((fx - crop.x) / crop.w) * w, y: ((l.y - crop.y) / crop.h) * h };
  });
  const p = (i: number) => pts[i];

  // Subject's anatomical eyes; sort into screen-left/right after mirroring.
  let eyeA = mid(p(33), p(133));
  let eyeB = mid(p(362), p(263));
  let openA = dist(p(159), p(145)) / Math.max(dist(p(33), p(133)), 1);
  let openB = dist(p(386), p(374)) / Math.max(dist(p(362), p(263)), 1);
  if (eyeA.x > eyeB.x) {
    [eyeA, eyeB] = [eyeB, eyeA];
    [openA, openB] = [openB, openA];
  }
  let cheekL = p(50);
  let cheekR = p(280);
  if (cheekL.x > cheekR.x) [cheekL, cheekR] = [cheekR, cheekL];
  let mouthL = p(61);
  let mouthR = p(291);
  if (mouthL.x > mouthR.x) [mouthL, mouthR] = [mouthR, mouthL];

  const roll = Math.atan2(eyeB.y - eyeA.y, eyeB.x - eyeA.x);
  const width = dist(p(234), p(454));
  const height = dist(p(10), p(152));
  const bs = (k: string) => blend?.get(k) ?? 0;
  const lipGap = dist(p(13), p(14)) / Math.max(height, 1);

  return {
    shapes: blend ?? new Map(),
    slot,
    norm: landmarks,
    matrix: matrix ? columnMajor(matrix) : null,
    blinkL: bs("eyeBlinkLeft"),
    blinkR: bs("eyeBlinkRight"),
    pts,
    eyeL: eyeA,
    eyeR: eyeB,
    eyeOpenL: Math.min(1, openA / 0.28),
    eyeOpenR: Math.min(1, openB / 0.28),
    nose: p(1),
    noseBridge: p(168),
    mouthTop: p(13),
    mouthBottom: p(14),
    mouthL,
    mouthR,
    mouthCenter: mid(p(13), p(14)),
    chin: p(152),
    forehead: p(10),
    cheekL,
    cheekR,
    center: mid(p(10), p(152)),
    width,
    height,
    roll,
    up: { x: Math.sin(roll), y: -Math.cos(roll) },
    oval: FACE_OVAL.map(p),
    mouthOpen: blend ? Math.min(1, bs("jawOpen") * 1.4) : Math.min(1, lipGap * 6),
    smile: blend ? (bs("mouthSmileLeft") + bs("mouthSmileRight")) / 2 : 0,
    browUp: blend ? bs("browInnerUp") : 0,
    pucker: blend ? bs("mouthPucker") : 0,
    expr: {
      blinkL: bs("eyeBlinkLeft"),
      blinkR: bs("eyeBlinkRight"),
      lookX: (bs("eyeLookOutLeft") + bs("eyeLookInRight") - bs("eyeLookInLeft") - bs("eyeLookOutRight")) / 2,
      lookY: (bs("eyeLookUpLeft") + bs("eyeLookUpRight") - bs("eyeLookDownLeft") - bs("eyeLookDownRight")) / 2,
      jaw: blend ? Math.min(1, bs("jawOpen") * 1.3) : Math.min(1, lipGap * 6),
      smile: (bs("mouthSmileLeft") + bs("mouthSmileRight")) / 2,
      frown: (bs("mouthFrownLeft") + bs("mouthFrownRight")) / 2,
      pucker: Math.max(bs("mouthPucker"), bs("mouthFunnel")),
      browUp: Math.max(bs("browInnerUp"), (bs("browOuterUpLeft") + bs("browOuterUpRight")) / 2),
      browDown: (bs("browDownLeft") + bs("browDownRight")) / 2,
      cheekPuff: bs("cheekPuff"),
      squint: (bs("eyeSquintLeft") + bs("eyeSquintRight")) / 2,
    },
  };
}

// ---------------------------------------------------------------------------
// Face tracking

export class FaceTracker {
  private landmarker: FaceLandmarker | null = null;
  private clock = makeClock();
  private steadier = new FaceSteadier();

  static async create(prefer: Delegate = "GPU", maxFaces = 2): Promise<FaceTracker> {
    const { mp, fileset } = await loadFileset();
    const t = new FaceTracker();
    t.landmarker = await withFallback(prefer, (delegate) =>
      mp.FaceLandmarker.createFromOptions(fileset as never, {
        baseOptions: { modelAssetPath: FACE_MODEL, delegate },
        runningMode: "VIDEO",
        numFaces: maxFaces,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
        minFaceDetectionConfidence: 0.5,
        minFacePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      }),
    );
    return t;
  }

  track(frame: TrackInput): FaceReading[] {
    if (!this.landmarker) return [];
    const now = this.clock();
    const r = this.landmarker.detectForVideo(frame.image, now);
    const raw = (r.faceLandmarks ?? []).map((norm, i) => {
      const m = r.facialTransformationMatrixes?.[i]?.data;
      return { norm, matrix: m ? columnMajor(m) : null };
    });
    return this.steadier.update(raw, now, frame.height / Math.max(1, frame.width)).map((f) => {
      const cats = r.faceBlendshapes?.[f.index]?.categories;
      return { slot: f.slot, norm: f.norm, matrix: f.matrix, shapes: cats ? new Map(cats.map((c) => [c.categoryName, c.score])) : null };
    });
  }

  close() {
    this.landmarker?.close();
    this.landmarker = null;
  }
}

// ---------------------------------------------------------------------------
// Hands and gestures

/** A tracked hand in canvas space: 21 landmarks (MediaPipe hand topology) and its canned gesture. */
export type Hand = { pts: Pt[]; gesture: string; score: number };

export class HandTracker {
  private recognizer: GestureRecognizer | null = null;
  private clock = makeClock();

  static async create(prefer: Delegate = "GPU"): Promise<HandTracker> {
    const { mp, fileset } = await loadFileset();
    const t = new HandTracker();
    t.recognizer = await withFallback(prefer, (delegate) =>
      mp.GestureRecognizer.createFromOptions(fileset as never, {
        baseOptions: { modelAssetPath: GESTURE_MODEL, delegate },
        runningMode: "VIDEO",
        numHands: 2,
        minHandDetectionConfidence: 0.5,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      }),
    );
    return t;
  }

  track(frame: TrackInput): HandReading[] {
    if (!this.recognizer) return [];
    const r = this.recognizer.recognizeForVideo(frame.image, this.clock());
    return r.landmarks.map((lm, i) => ({
      pts: lm.map((l) => ({ x: l.x, y: l.y })),
      gesture: r.gestures[i]?.[0]?.categoryName ?? "None",
      score: r.gestures[i]?.[0]?.score ?? 0,
    }));
  }

  close() {
    this.recognizer?.close();
    this.recognizer = null;
  }
}

// ---------------------------------------------------------------------------
// Person segmentation

export class Segmenter {
  private segmenter: ImageSegmenter | null = null;
  private clock = makeClock();
  private input: HTMLCanvasElement | OffscreenCanvas = IN_WORKER ? new OffscreenCanvas(1, 1) : document.createElement("canvas");
  private ictx = this.input.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  private mask: Uint8Array<ArrayBuffer> | null = null;
  private maskW = 0;
  private maskH = 0;

  static async create(prefer: Delegate = "GPU"): Promise<Segmenter> {
    const { mp, fileset } = await loadFileset();
    const s = new Segmenter();
    s.segmenter = await withFallback(prefer, (delegate) =>
      mp.ImageSegmenter.createFromOptions(fileset as never, {
        baseOptions: { modelAssetPath: SEGMENT_MODEL, delegate },
        runningMode: "VIDEO",
        outputCategoryMask: false,
        outputConfidenceMasks: true,
      }),
    );
    return s;
  }

  /** Segment the raw camera frame (not cropped or mirrored). */
  track(video: TrackInput): PersonMask | null {
    if (!this.segmenter) return null;

    // Downscale first: the model runs at 256px anyway and the mask uploads stay tiny.
    const w = 256;
    const h = Math.max(1, Math.round((w * video.height) / Math.max(video.width, 1)));
    if (this.input.width !== w || this.input.height !== h) {
      this.input.width = w;
      this.input.height = h;
    }
    this.ictx.drawImage(video.image as CanvasImageSource, 0, 0, w, h);

    this.segmenter.segmentForVideo(this.input, this.clock(), (result) => {
      const masks = result.confidenceMasks;
      if (!masks?.length) return;
      // Two-class models list background first; single-mask models are person-only.
      const person = masks.length > 1 ? masks[1] : masks[0];
      const f = person.getAsFloat32Array();
      const n = person.width * person.height;
      if (!this.mask || this.mask.length !== n) {
        this.mask = new Uint8Array(n);
        this.maskW = person.width;
        this.maskH = person.height;
      }
      const m = this.mask;
      // Temporal smoothing hides frame-to-frame edge flicker.
      for (let i = 0; i < n; i++) m[i] = m[i] * 0.35 + f[i] * 255 * 0.65;
    });
    return this.mask ? { mask: this.mask.slice(), w: this.maskW, h: this.maskH } : null;
  }

  close() {
    this.segmenter?.close();
    this.segmenter = null;
  }
}
