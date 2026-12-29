// Runs a tracker in a background worker, or on the main thread where workers can't do it.
import { makeTracker, type FromWorker, type ToWorker, type TrackerKind } from "./tracking.worker";
import type { CameraFrame, Delegate, TrackInput } from "./vision";

const canUseWorkers = () => typeof Worker !== "undefined" && typeof OffscreenCanvas !== "undefined" && (typeof VideoFrame !== "undefined" || typeof createImageBitmap !== "undefined");
/** Give up on a silent worker after this long; the first frames also compile shaders. */
const PATIENCE = 8000;

/** One tracker, wherever it runs. It handles a single frame at a time. */
export class Lane<T> {
  busy = false;
  /** Milliseconds the last frame took. */
  ms = 0;
  background = false;
  private worker: Worker | null = null;
  private local: { track(f: TrackInput): unknown; close(): void } | null = null;
  private wait: { id: number; done: (r: T | null) => void; timer: number } | null = null;
  private next = 1;
  /** Called when a running tracker breaks. */
  onBroken?: (message: string) => void;

  static async open<T>(kind: TrackerKind, prefer: Delegate): Promise<Lane<T>> {
    const lane = new Lane<T>();
    if (canUseWorkers()) {
      try {
        await lane.openWorker(kind, prefer);
        return lane;
      } catch (e) {
        console.warn(`Mystic Cam: ${kind} tracking can't run in the background here`, e);
        lane.close();
      }
    }
    lane.local = await makeTracker(kind, prefer);
    return lane;
  }

  private openWorker(kind: TrackerKind, prefer: Delegate) {
    return new Promise<void>((resolve, reject) => {
      const w = (this.worker = new Worker(new URL("./tracking.worker.ts", import.meta.url), { type: "module" }));
      w.onerror = (e) => { reject(new Error(e.message || "worker failed to start")); this.break(e.message || "worker crashed"); };
      w.onmessage = (e: MessageEvent<FromWorker>) => {
        const m = e.data;
        if ("ready" in m) { this.background = true; resolve(); }
        else if ("failed" in m) reject(new Error(m.failed));
        else if ("error" in m) this.settle(m.id, null);
        else { this.ms = m.ms; this.settle(m.id, m.result as T); }
      };
      w.postMessage({ init: kind, prefer } satisfies ToWorker);
    });
  }

  private settle(id: number, r: T | null) {
    if (this.wait?.id !== id) return;
    const { done, timer } = this.wait;
    window.clearTimeout(timer);
    this.wait = null;
    this.busy = false;
    done(r);
  }

  private break(message: string) {
    if (!this.background) return; // still starting: open() handles it
    if (this.wait) this.settle(this.wait.id, null);
    this.onBroken?.(message);
  }

  /** Track one frozen frame. The caller must leave `frame` untouched until this resolves. Null means it failed. */
  async run(frame: CameraFrame): Promise<T | null> {
    this.busy = true;
    if (this.local) {
      const t = performance.now();
      try {
        return this.local.track(frame) as T;
      } catch (e) {
        console.error(e);
        return null;
      } finally {
        this.ms = performance.now() - t;
        this.busy = false;
      }
    }
    const { width, height, time } = frame;
    const image = typeof VideoFrame !== "undefined" ? new VideoFrame(frame.image, { timestamp: Math.round(performance.now() * 1000) }) : await createImageBitmap(frame.image);
    if (!this.worker) { image.close(); this.busy = false; return null; }
    const id = this.next++;
    return new Promise<T | null>((done) => {
      this.wait = { id, done, timer: window.setTimeout(() => this.break("tracking stopped responding"), PATIENCE) };
      this.worker!.postMessage({ id, image, width, height, time } satisfies ToWorker, [image]);
    });
  }

  close() {
    this.background = false;
    if (this.wait) this.settle(this.wait.id, null);
    this.worker?.terminate();
    this.local?.close();
    this.worker = this.local = null;
  }
}
