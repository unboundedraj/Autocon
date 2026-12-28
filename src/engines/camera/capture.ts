// Photo and video capture from the composed canvas.

export type Capture = {
  id: string;
  kind: "photo" | "video";
  blob: Blob;
  url: string;
  createdAt: Date;
};

const VIDEO_TYPES = [
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];

export function pickVideoType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  return VIDEO_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
}

export const canRecordVideo = () =>
  typeof MediaRecorder !== "undefined" && typeof HTMLCanvasElement.prototype.captureStream === "function";

export function makeCapture(kind: Capture["kind"], blob: Blob): Capture {
  return { id: crypto.randomUUID(), kind, blob, url: URL.createObjectURL(blob), createdAt: new Date() };
}

export function takePhoto(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not encode the photo."))), "image/jpeg", 0.92),
  );
}

export class ClipRecorder {
  private rec: MediaRecorder | null = null;
  private done: Promise<Blob> | null = null;

  get recording() {
    return this.rec?.state === "recording";
  }

  start(canvas: HTMLCanvasElement, audio?: MediaStream | null) {
    const stream = canvas.captureStream(30);
    audio?.getAudioTracks().forEach((t) => stream.addTrack(t));
    const mimeType = pickVideoType();
    const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6_000_000 });
    const chunks: Blob[] = [];
    this.rec = rec;
    this.done = new Promise((resolve, reject) => {
      rec.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      rec.onstop = () => {
        // Stop only the canvas track; the shared mic stream stays open for the next clip.
        stream.getVideoTracks().forEach((t) => t.stop());
        const type = rec.mimeType || mimeType || "video/webm";
        if (chunks.length) resolve(new Blob(chunks, { type }));
        else reject(new Error("No video was recorded."));
      };
      rec.onerror = () => reject(new Error("Recording failed."));
    });
    rec.start(250);
  }

  stop(): Promise<Blob> {
    if (!this.rec || !this.done) return Promise.reject(new Error("Not recording."));
    if (this.rec.state !== "inactive") this.rec.stop();
    const done = this.done;
    this.rec = null;
    this.done = null;
    return done;
  }
}

export function fileNameFor(c: Capture) {
  const d = c.createdAt;
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  const ext = c.kind === "photo" ? "jpg" : c.blob.type.includes("mp4") ? "mp4" : "webm";
  return `mysticcam-${stamp}.${ext}`;
}

export function canShareFile(c: Capture) {
  if (!navigator.canShare) return false;
  try {
    return navigator.canShare({ files: [new File([c.blob], fileNameFor(c), { type: c.blob.type })] });
  } catch {
    return false;
  }
}

export async function shareCapture(c: Capture) {
  const file = new File([c.blob], fileNameFor(c), { type: c.blob.type });
  await navigator.share({ files: [file], title: "Made with Mystic Cam" });
}
