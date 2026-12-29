// One tracker (face, hands or person) off the main thread, so drawing never waits for it.
import { IN_WORKER, FaceTracker, HandTracker, Segmenter, type Delegate, type TrackInput } from "./vision";

export type TrackerKind = "face" | "hands" | "person";
export type ToWorker = { init: TrackerKind; prefer: Delegate } | { id: number; image: VideoFrame | ImageBitmap; width: number; height: number; time: number };
export type FromWorker = { ready: true } | { failed: string } | { id: number; ms: number; result: unknown } | { id: number; error: string };

export const makeTracker = (kind: TrackerKind, prefer: Delegate): Promise<{ track(f: TrackInput): unknown; close(): void }> =>
  kind === "face" ? FaceTracker.create(prefer) : kind === "hands" ? HandTracker.create(prefer) : Segmenter.create(prefer);

// Imported on the main thread for makeTracker only; listen just when running as a worker.
if (IN_WORKER) {
  const post = (m: FromWorker) => (self as unknown as { postMessage(m: unknown): void }).postMessage(m);
  let tracker: { track(f: TrackInput): unknown } | null = null;
  self.onmessage = async (e: MessageEvent<ToWorker>) => {
    const m = e.data;
    if ("init" in m) {
      try {
        tracker = await makeTracker(m.init, m.prefer);
        post({ ready: true });
      } catch (err) {
        post({ failed: String((err as Error)?.message ?? err) });
      }
      return;
    }
    const t = performance.now();
    try {
      post({ id: m.id, result: tracker!.track(m), ms: performance.now() - t });
    } catch (err) {
      post({ id: m.id, error: String((err as Error)?.message ?? err) });
    } finally {
      m.image.close();
    }
  };
}
