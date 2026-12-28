// Lazy-loaded MediaPipe face tracking, body pose tracking and person segmentation.
// The WASM version must match the installed @mediapipe/tasks-vision (pinned in package.json).
import type { FaceLandmarker, FaceLandmarkerResult, ImageSegmenter, PoseLandmarker } from "@mediapipe/tasks-vision";

const MP_VERSION = "1.5.0";
const WASM_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/wasm`;
const FACE_MODEL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
const POSE_MODEL =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task";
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

let filesetPromise: Promise<{ mp: typeof import("@mediapipe/tasks-vision"); fileset: unknown }> | null = null;

function loadFileset() {
  quietMediaPipeLogs();
  filesetPromise ??= (async () => {
    const mp = await import("@mediapipe/tasks-vision");
    const fileset = await mp.FilesetResolver.forVisionTasks(WASM_BASE);
    return { mp, fileset };
  })().catch((e) => {
    filesetPromise = null; // allow a retry after a network failure
    throw e;
  });
  return filesetPromise;
}

async function withGpuFallback<T>(create: (delegate: "GPU" | "CPU") => Promise<T>): Promise<T> {
  try {
    return await create("GPU");
  } catch {
    return await create("CPU");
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

export type Pt = { x: number; y: number };

/** Maps normalised camera-frame points onto the visible canvas (y-down px). */
export type Viewport = {
  w: number;
  h: number;
  crop: { x: number; y: number; w: number; h: number };
  mirror: boolean;
};

export type Face = {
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
};

// Face-oval contour from the MediaPipe face mesh topology.
const FACE_OVAL = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136,
  172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
];

const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
export const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** MediaPipe doesn't document the packing; the face sits ~30-60 cm down -z, so find that translation. */
function columnMajor(data: number[]): Float32Array {
  const m = new Float32Array(16);
  const isColumnMajor = Math.abs(data[14]) >= Math.abs(data[11]);
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 4; c++) m[c * 4 + r] = isColumnMajor ? data[c * 4 + r] : data[r * 4 + c];
  return m;
}

function toFace(
  landmarks: { x: number; y: number; z: number }[],
  blend: Map<string, number> | null,
  vp: Viewport,
  matrix: number[] | null,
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
  };
}

// ---------------------------------------------------------------------------
// Face tracking

export class FaceTracker {
  private landmarker: FaceLandmarker | null = null;
  private clock = makeClock();
  private lastVideoTime = -1;
  private last: FaceLandmarkerResult | null = null;

  static async create(maxFaces = 2): Promise<FaceTracker> {
    const { mp, fileset } = await loadFileset();
    const t = new FaceTracker();
    t.landmarker = await withGpuFallback((delegate) =>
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

  /** Detect once per new camera frame; returns faces in canvas space. */
  detect(video: HTMLVideoElement, vp: Viewport): Face[] {
    if (!this.landmarker || video.readyState < 2) return [];
    if (video.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = video.currentTime;
      this.last = this.landmarker.detectForVideo(video, this.clock());
    }
    const r = this.last;
    if (!r?.faceLandmarks?.length) return [];
    return r.faceLandmarks.map((lm, i) => {
      const cats = r.faceBlendshapes?.[i]?.categories;
      const blend = cats ? new Map(cats.map((c) => [c.categoryName, c.score])) : null;
      return toFace(lm, blend, vp, r.facialTransformationMatrixes?.[i]?.data ?? null);
    });
  }

  close() {
    this.landmarker?.close();
    this.landmarker = null;
  }
}

// ---------------------------------------------------------------------------
// Body pose (for costumes)

/**
 * A tracked point on the visible canvas, with depth `z` in canvas pixels (smaller = closer to the
 * camera, relative to the hips) and how sure the model is that it's in view (`v`, 0..1).
 */
export type BodyPt = Pt & { z: number; v: number };

/** Upper-body landmarks in canvas space, already mirrored and sorted into screen left/right. */
export type Body = {
  nose: BodyPt;
  mouth: BodyPt;
  shoulderL: BodyPt;
  shoulderR: BodyPt;
  elbowL: BodyPt;
  elbowR: BodyPt;
  wristL: BodyPt;
  wristR: BodyPt;
  hipL: BodyPt;
  hipR: BodyPt;
};

export class PoseTracker {
  private landmarker: PoseLandmarker | null = null;
  private clock = makeClock();
  private lastVideoTime = -1;
  private last: { x: number; y: number; z: number; visibility?: number }[][] = [];

  static async create(): Promise<PoseTracker> {
    const { mp, fileset } = await loadFileset();
    const t = new PoseTracker();
    t.landmarker = await withGpuFallback((delegate) =>
      mp.PoseLandmarker.createFromOptions(fileset as never, {
        baseOptions: { modelAssetPath: POSE_MODEL, delegate },
        runningMode: "VIDEO",
        numPoses: 2,
        minPoseDetectionConfidence: 0.5,
        minPosePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      }),
    );
    return t;
  }

  detect(video: HTMLVideoElement, vp: Viewport): Body[] {
    if (!this.landmarker || video.readyState < 2) return [];
    if (video.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = video.currentTime;
      this.last = this.landmarker.detectForVideo(video, this.clock()).landmarks ?? [];
    }
    const { crop, w, h, mirror } = vp;
    return this.last.map((lm) => {
      const p = (i: number): BodyPt => {
        const l = lm[i];
        const fx = mirror ? 1 - l.x : l.x;
        return { x: ((fx - crop.x) / crop.w) * w, y: ((l.y - crop.y) / crop.h) * h, z: (l.z / crop.w) * w, v: l.visibility ?? 1 };
      };
      // MediaPipe pose: 11/12 shoulders, 13/14 elbows, 15/16 wrists, 23/24 hips (subject's left/right).
      const pair = (a: number, b: number): [BodyPt, BodyPt] => {
        const A = p(a), B = p(b);
        return A.x <= B.x ? [A, B] : [B, A];
      };
      const [shoulderL, shoulderR] = pair(11, 12);
      const swap = p(11).x > p(12).x; // keep arms on the same side as their shoulders
      const [elbowL, elbowR] = swap ? [p(14), p(13)] : [p(13), p(14)];
      const [wristL, wristR] = swap ? [p(16), p(15)] : [p(15), p(16)];
      const [hipL, hipR] = swap ? [p(24), p(23)] : [p(23), p(24)];
      const m9 = p(9), m10 = p(10);
      return {
        nose: p(0),
        mouth: { x: (m9.x + m10.x) / 2, y: (m9.y + m10.y) / 2, z: (m9.z + m10.z) / 2, v: Math.min(m9.v, m10.v) },
        shoulderL, shoulderR, elbowL, elbowR, wristL, wristR, hipL, hipR,
      };
    });
  }

  close() {
    this.landmarker?.close();
    this.landmarker = null;
  }
}

// ---------------------------------------------------------------------------
// Person segmentation

export class Segmenter {
  private segmenter: ImageSegmenter | null = null;
  private clock = makeClock();
  private input: HTMLCanvasElement = document.createElement("canvas");
  private ictx = this.input.getContext("2d", { willReadFrequently: false })!;
  private lastVideoTime = -1;
  mask: Uint8Array | null = null;
  maskW = 0;
  maskH = 0;

  static async create(): Promise<Segmenter> {
    const { mp, fileset } = await loadFileset();
    const s = new Segmenter();
    s.segmenter = await withGpuFallback((delegate) =>
      mp.ImageSegmenter.createFromOptions(fileset as never, {
        baseOptions: { modelAssetPath: SEGMENT_MODEL, delegate },
        runningMode: "VIDEO",
        outputCategoryMask: false,
        outputConfidenceMasks: true,
      }),
    );
    return s;
  }

  /** Segment the raw camera frame (not cropped or mirrored). Returns true when the mask changed. */
  update(video: HTMLVideoElement): boolean {
    if (!this.segmenter || video.readyState < 2 || video.currentTime === this.lastVideoTime) return false;
    this.lastVideoTime = video.currentTime;

    // Downscale first: the model runs at 256px anyway and the mask uploads stay tiny.
    const w = 256;
    const h = Math.max(1, Math.round((w * video.videoHeight) / Math.max(video.videoWidth, 1)));
    if (this.input.width !== w || this.input.height !== h) {
      this.input.width = w;
      this.input.height = h;
    }
    this.ictx.drawImage(video, 0, 0, w, h);

    let changed = false;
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
      changed = true;
    });
    return changed;
  }

  close() {
    this.segmenter?.close();
    this.segmenter = null;
  }
}
