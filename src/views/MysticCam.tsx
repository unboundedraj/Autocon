"use client";
/* eslint-disable @next/next/no-img-element -- captures are local blob: URLs; next/image has nothing to optimise */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  Flashlight,
  Gauge,
  type LucideIcon,
  FlashlightOff,
  Grid3x3,
  Hand,
  ImagePlus,
  Images,
  Loader2,
  Palette,
  PictureInPicture2,
  RefreshCw,
  RotateCcw,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  SwitchCamera,
  Timer,
  Trash2,
  Type,
  VenetianMask,
  Video,
  Wallpaper,
  X,
} from "lucide-react";
import { MysticCamRenderer, QUALITIES, type RendererStatus, type Selection } from "@/engines/camera/renderer";
import { CUSTOM_PATTERNS, DEFAULT_CUSTOM, DEFAULT_LENS, LENSES, LENSES_BY_ID, type CustomPattern } from "@/engines/camera/lenses";
import { FILTERS, FILTERS_BY_ID } from "@/engines/camera/filters";
import { BACKGROUNDS, BACKGROUNDS_BY_ID } from "@/engines/camera/backgrounds";
import { FX_TITLE, GESTURE_GUIDE } from "@/engines/camera/effects";
import {
  canRecordVideo,
  canShareFile,
  ClipRecorder,
  fileNameFor,
  makeCapture,
  shareCapture,
  takePhoto,
  type Capture,
} from "@/engines/camera/capture";

type CamState = "idle" | "starting" | "live" | "denied" | "unsupported" | "error";
type Tab = "lenses" | "filters" | "backgrounds";

/** Document Picture-in-Picture (Chrome/Edge 116+): a small always-on-top window we can fill with our own UI. */
type DocPiP = { requestWindow: (o: { width: number; height: number }) => Promise<Window> };
const docPiP = (): DocPiP | null =>
  typeof window !== "undefined" && "documentPictureInPicture" in window ? (window as unknown as { documentPictureInPicture: DocPiP }).documentPictureInPicture : null;
const pipSupported = () =>
  !!docPiP() || (typeof document !== "undefined" && (document.pictureInPictureEnabled || "webkitSetPresentationMode" in HTMLVideoElement.prototype));
const TAB_ORDER: Tab[] = ["lenses", "filters", "backgrounds"];
const START_SEL: Selection = {
  lens: DEFAULT_LENS, filter: "none", background: "none", intensity: 1, caption: "", captionY: 0.68, hood: false, gestures: true, custom: DEFAULT_CUSTOM, quality: "auto",
};
/** What the reset button returns to: like the start, but with no mask. */
const RESET_SEL: Selection = { ...START_SEL, lens: "none" };
type Item = { id: string; name: string; visual: { emoji?: string; swatch?: string } };

const MAX_CLIP_SECONDS = 60;
const LONG_PRESS_MS = 350;
const MAX_LONG_SIDE = 1280;

const hasWebGL2 = () => {
  try {
    return !!document.createElement("canvas").getContext("webgl2");
  } catch {
    return false;
  }
};
const NO_WEBGL = "Your browser or device doesn't support WebGL2, which Mystic Cam needs for live effects.";

const ITEMS: Record<Tab, Item[]> = {
  lenses: LENSES.map((l) => ({ id: l.id, name: l.name, visual: { emoji: l.emoji, swatch: l.swatch } })),
  filters: FILTERS.map((f) => ({ id: f.id, name: f.name, visual: { swatch: f.swatch } })),
  backgrounds: BACKGROUNDS.map((b) => ({ id: b.id, name: b.name, visual: { swatch: b.swatch } })),
};

const TAB_KEY: Record<Tab, keyof Pick<Selection, "lens" | "filter" | "background">> = {
  lenses: "lens",
  filters: "filter",
  backgrounds: "background",
};

export default function MysticCam() {
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const rendererRef = useRef<MysticCamRenderer | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef(new ClipRecorder());
  const fileRef = useRef<HTMLInputElement>(null);
  const reviewRef = useRef<HTMLDialogElement>(null);
  const rollRef = useRef<HTMLDialogElement>(null);
  const captionRef = useRef<HTMLDialogElement>(null);
  const pressTimer = useRef<number | null>(null);
  const suppressClick = useRef(false);
  const swipeStart = useRef<{ x: number; y: number } | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const fxLabelTimer = useRef<number | undefined>(undefined);
  // Picture-in-picture: the floating window (document PiP) or the hidden video (video PiP).
  const pipWinRef = useRef<Window | null>(null);
  const pipVideoRef = useRef<HTMLVideoElement>(null);
  const pipStreamRef = useRef<MediaStream | null>(null);
  const warmStreamRef = useRef<MediaStream | null>(null);
  const shutterRef = useRef<() => void>(() => {});

  const [cam, setCam] = useState<CamState>(() => (hasWebGL2() ? "idle" : "error"));
  const [camError, setCamError] = useState(() => (hasWebGL2() ? "" : NO_WEBGL));
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [hasMultipleCams, setHasMultipleCams] = useState(false);
  const [torch, setTorch] = useState<boolean | null>(null); // null = unsupported
  const [sel, setSel] = useState<Selection>(START_SEL);
  const [tab, setTab] = useState<Tab>("lenses");
  const [mode, setMode] = useState<"photo" | "video">("photo");
  const [timer, setTimer] = useState<0 | 3 | 10>(0);
  const [countdown, setCountdown] = useState(0);
  const [grid, setGrid] = useState(false);
  const [options, setOptions] = useState(true);
  const [dock, setDock] = useState(true); // the controls along the bottom
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [flash, setFlash] = useState(false);
  const [toast, setToast] = useState("");
  /** Name of the gesture effect that just fired; shown small at the bottom left. */
  const [fxLabel, setFxLabel] = useState<{ text: string; n: number } | null>(null);
  const [pip, setPip] = useState(false);
  const [canPip] = useState(pipSupported);
  const [pipVideoReady, setPipVideoReady] = useState(false);
  const [notice, setNotice] = useState("");
  const [status, setStatus] = useState<RendererStatus>({ face: "idle", segmentation: "idle", effects3d: "idle", hands: "idle", faces: 0, shielded: false });
  const [guide, setGuide] = useState(false);
  const [captures, setCaptures] = useState<Capture[]>([]);
  const [review, setReview] = useState<Capture | null>(null);
  const [captionDraft, setCaptionDraft] = useState("");
  const [hasBgImage, setHasBgImage] = useState(false);

  const videoSupported = useMemo(() => canRecordVideo(), []);

  // ---------------------------------------------------------------- camera

  const stopStream = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };

  const startCamera = useCallback(async (face: "user" | "environment") => {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setCam("unsupported");
      return;
    }
    if (!rendererRef.current) {
      setCamError(NO_WEBGL);
      setCam("error");
      return;
    }
    setCam("starting");
    stopStream();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: face, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      });
      streamRef.current = stream;
      const video = videoRef.current!;
      video.srcObject = stream;
      await video.play();

      const track = stream.getVideoTracks()[0];
      const caps = (track.getCapabilities?.() ?? {}) as MediaTrackCapabilities & { torch?: boolean };
      setTorch(caps.torch ? false : null);
      const settingsFacing = track.getSettings().facingMode;
      const mirrored = (settingsFacing ?? face) !== "environment";
      if (rendererRef.current) rendererRef.current.mirror = mirrored;

      const devices = await navigator.mediaDevices.enumerateDevices();
      setHasMultipleCams(devices.filter((d) => d.kind === "videoinput").length > 1);
      setCam("live");
    } catch (e) {
      const err = e as DOMException;
      if (err.name === "NotAllowedError" || err.name === "SecurityError") setCam("denied");
      else {
        setCamError(
          err.name === "NotFoundError" ? "No camera was found on this device." :
          err.name === "NotReadableError" ? "The camera is in use by another app. Close it and try again." :
          err.message || "The camera could not be started.",
        );
        setCam("error");
      }
    }
  }, []);

  // Renderer lifecycle
  useEffect(() => {
    const canvas = canvasRef.current!;
    let r: MysticCamRenderer;
    try {
      r = new MysticCamRenderer(canvas);
    } catch (e) {
      console.error(e); // surfaced when the user taps "Turn on camera"
      return;
    }
    r.onStatus = setStatus;
    r.fx.onTrigger = (kind) => {
      setFxLabel((prev) => ({ text: FX_TITLE[kind], n: (prev?.n ?? 0) + 1 }));
      window.clearTimeout(fxLabelTimer.current);
      fxLabelTimer.current = window.setTimeout(() => setFxLabel(null), 2200);
    };
    rendererRef.current = r;
    // Development-only handle for driving the camera from tests and the console.
    if (process.env.NODE_ENV !== "production") (window as unknown as { __mysticCam?: MysticCamRenderer }).__mysticCam = r;
    return () => {
      r.dispose();
      rendererRef.current = null;
      stopStream();
      audioRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // Revoke capture URLs on unmount.
  const capturesRef = useRef(captures);
  useEffect(() => {
    capturesRef.current = captures;
  }, [captures]);
  useEffect(() => () => capturesRef.current.forEach((c) => URL.revokeObjectURL(c.url)), []);

  // Canvas size follows the stage (device pixels, capped for performance).
  useEffect(() => {
    const stage = stageRef.current!;
    const ro = new ResizeObserver(() => {
      const r = rendererRef.current;
      if (!r) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      let w = stage.clientWidth * dpr, h = stage.clientHeight * dpr;
      const k = Math.min(1, MAX_LONG_SIDE / Math.max(w, h));
      w *= k;
      h *= k;
      r.resize(w, h);
    });
    ro.observe(stage);
    return () => ro.disconnect();
  }, []);

  // Render loop. While a picture-in-picture window is open the tab may be hidden, which pauses
  // its requestAnimationFrame, so frames are then driven by the PiP window (or a timer). Opening or
  // closing it restarts the loop, since a closed window never delivers the frame it was asked for.
  useEffect(() => {
    if (cam !== "live") return;
    let stopped = false;
    let cancel = () => {};
    const schedule = () => {
      const w = pipWinRef.current;
      if (w && !w.closed) {
        const id = w.requestAnimationFrame((now) => loop(now));
        cancel = () => { if (!w.closed) w.cancelAnimationFrame(id); };
      } else if (document.hidden && pipStreamRef.current) {
        const id = window.setTimeout(() => loop(performance.now()), 33);
        cancel = () => window.clearTimeout(id);
      } else {
        const id = requestAnimationFrame(loop);
        cancel = () => cancelAnimationFrame(id);
      }
    };
    const loop = (now: number) => {
      if (stopped) return;
      const r = rendererRef.current, v = videoRef.current;
      if (r && v) {
        try {
          r.render(v, now);
        } catch (e) {
          console.error(e);
        }
      }
      schedule();
    };
    schedule();
    return () => {
      stopped = true;
      cancel();
    };
  }, [cam, pip]);

  // Push selection into the renderer
  useEffect(() => {
    if (rendererRef.current) rendererRef.current.sel = sel;
  }, [sel]);

  // Pause the camera when the tab is hidden (unless it's floating in picture-in-picture); resume on return.
  useEffect(() => {
    const onVis = () => {
      if (document.hidden && cam === "live" && !recorderRef.current.recording && !pipStreamRef.current) {
        stopStream();
        setCam("idle");
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [cam]);

  // ---------------------------------------------------------------- picture-in-picture

  const closePip = useCallback(() => {
    const w = pipWinRef.current;
    pipWinRef.current = null;
    if (w && !w.closed) w.close();
    if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
    // The warmed-up video PiP stream stays attached for next time; only a document-PiP stream is stopped.
    if (pipStreamRef.current && pipStreamRef.current !== warmStreamRef.current) pipStreamRef.current.getTracks().forEach((t) => t.stop());
    pipStreamRef.current = null;
    setPip(false);
  }, []);

  // Video PiP must be requested inside the tap itself, and only once the video has frames, so
  // browsers without document PiP get the floating video prepared as soon as the camera is live.
  useEffect(() => {
    if (cam !== "live" || !canPip || docPiP()) return;
    const v = pipVideoRef.current, canvas = canvasRef.current;
    if (!v || !canvas) return;
    const stream = canvas.captureStream(30);
    warmStreamRef.current = stream;
    const ready = () => setPipVideoReady(true);
    v.addEventListener("loadedmetadata", ready, { once: true });
    v.srcObject = stream;
    v.play().catch(() => {});
    return () => {
      v.removeEventListener("loadedmetadata", ready);
      setPipVideoReady(false);
      stream.getTracks().forEach((t) => t.stop());
      warmStreamRef.current = null;
      if (v.srcObject === stream) v.srcObject = null;
    };
  }, [cam, canPip]);

  // Leaving the camera (or the page) closes the floating window too.
  useEffect(() => {
    if (cam !== "live" && pipStreamRef.current) closePip();
  }, [cam, closePip]);
  useEffect(() => closePip, [closePip]);

  const openPip = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dp = docPiP();
    const stream = dp ? canvas.captureStream(30) : warmStreamRef.current;
    if (!stream) return;
    pipStreamRef.current = stream;
    const ratio = canvas.height / Math.max(1, canvas.width);
    try {
      if (dp) {
        // A live mini window with the camera and a shutter button, like a video call's floating tile.
        const w = await dp.requestWindow({ width: 300, height: Math.round(300 * ratio) });
        const d = w.document;
        d.title = "Mystic Cam";
        const style = d.createElement("style");
        style.textContent = `
          html,body{margin:0;height:100%;background:#000;overflow:hidden}
          video{width:100%;height:100%;object-fit:cover;display:block}
          .bar{position:fixed;left:0;right:0;bottom:10px;display:flex;justify-content:center;gap:10px}
          button{all:unset;cursor:pointer;display:grid;place-items:center;border-radius:999px}
          .shutter{width:46px;height:46px;border:4px solid #fff;box-sizing:border-box;background:rgba(255,255,255,.25)}
          .shutter:active{transform:scale(.92)}
          .back{position:fixed;top:8px;right:8px;width:30px;height:30px;background:rgba(17,24,39,.65);color:#fff;font:600 14px system-ui}
          button:focus-visible{outline:3px solid #fbbf24;outline-offset:2px}
          /* Video only until the pointer is over the window (or a control has keyboard focus / was tapped) */
          .bar,.back{opacity:0;pointer-events:none;transition:opacity .18s ease}
          body:hover .bar,body:hover .back,body:focus-within .bar,body:focus-within .back,body.touch .bar,body.touch .back{opacity:1;pointer-events:auto}`;
        d.head.append(style);
        const v = d.createElement("video");
        v.muted = true;
        v.playsInline = true;
        v.autoplay = true;
        v.srcObject = stream;
        const bar = d.createElement("div");
        bar.className = "bar";
        const shutter = d.createElement("button");
        shutter.className = "shutter";
        shutter.title = "Take photo";
        shutter.setAttribute("aria-label", "Take photo");
        shutter.onclick = () => shutterRef.current();
        bar.append(shutter);
        const back = d.createElement("button");
        back.className = "back";
        back.textContent = "⤢";
        back.title = "Back to tab";
        back.setAttribute("aria-label", "Back to tab");
        back.onclick = () => { window.focus(); closePip(); };
        d.body.append(v, bar, back);
        // Touch screens have no hover: a tap reveals the controls for a few seconds.
        let touchTimer = 0;
        d.addEventListener("touchstart", () => {
          d.body.classList.add("touch");
          w.clearTimeout(touchTimer);
          touchTimer = w.setTimeout(() => d.body.classList.remove("touch"), 3000);
        }, { passive: true });
        w.addEventListener("pagehide", () => { if (pipWinRef.current === w) closePip(); });
        pipWinRef.current = w;
      } else {
        // Standard video picture-in-picture: the warmed-up floating video of the filtered camera.
        const v = pipVideoRef.current!;
        if (v.requestPictureInPicture) await v.requestPictureInPicture();
        else (v as unknown as { webkitSetPresentationMode: (m: string) => void }).webkitSetPresentationMode("picture-in-picture");
        v.addEventListener("leavepictureinpicture", () => closePip(), { once: true });
      }
      setPip(true);
    } catch (e) {
      pipStreamRef.current = null;
      if (dp) stream.getTracks().forEach((t) => t.stop());
      setNotice(`Picture-in-picture isn't available here: ${(e as Error).message}`);
    }
  };

  const flip = () => {
    const next = facing === "user" ? "environment" : "user";
    setFacing(next);
    startCamera(next);
  };

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || torch === null) return;
    try {
      await track.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] });
      setTorch(!torch);
    } catch {
      setTorch(null);
    }
  };

  // ---------------------------------------------------------------- selection

  const showToast = (text: string) => {
    setToast(text);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), 1200);
  };

  // Show the gesture guide once hand tracking is ready (and whenever gestures are switched on).
  const guideTimer = useRef(0);
  const openGuide = useCallback(() => {
    setGuide(true);
    window.clearTimeout(guideTimer.current);
    guideTimer.current = window.setTimeout(() => setGuide(false), 6000);
  }, []);
  const guidedOnce = useRef(false);
  useEffect(() => {
    if (status.hands === "ready" && !guidedOnce.current) {
      guidedOnce.current = true;
      openGuide();
    }
  }, [status.hands, openGuide]);
  const toggleGestures = () => {
    setSel((s) => ({ ...s, gestures: !s.gestures }));
    if (!sel.gestures) openGuide();
    else setGuide(false);
  };

  const choose = (t: Tab, id: string) => {
    if (t === "backgrounds" && id === "custom" && !hasBgImage) {
      fileRef.current?.click();
      return;
    }
    setSel((s) => ({ ...s, [TAB_KEY[t]]: id }));
    const name = ITEMS[t].find((i) => i.id === id)?.name ?? "";
    if (id !== "none") showToast(name);
  };

  const isDefault =
    (Object.keys(RESET_SEL) as (keyof Selection)[]).every((k) => sel[k] === RESET_SEL[k]) && timer === 0 && !grid;

  const resetAll = () => {
    setSel(RESET_SEL);
    setTimer(0);
    setGrid(false);
    setTab("lenses");
    showToast("Reset to defaults");
  };

  const cycle = (t: Tab, step: number) => {
    const list = ITEMS[t];
    const idx = list.findIndex((i) => i.id === sel[TAB_KEY[t]]);
    let next = (idx + step + list.length) % list.length;
    if (t === "backgrounds" && list[next].id === "custom" && !hasBgImage) next = (next + step + list.length) % list.length;
    choose(t, list[next].id);
  };

  const onBgFile = async (file: File | undefined) => {
    if (!file || !rendererRef.current) return;
    try {
      const bmp = await createImageBitmap(file);
      rendererRef.current.setBackgroundImage(bmp);
      setHasBgImage(true);
      setSel((s) => ({ ...s, background: "custom" }));
      showToast("Your Photo");
    } catch {
      setNotice("That image couldn't be opened. Try a JPG or PNG.");
    }
  };

  // ---------------------------------------------------------------- capture

  const addCapture = (c: Capture) => {
    setCaptures((cs) => [c, ...cs]);
    setReview(c);
  };

  const shoot = async () => {
    const canvas = canvasRef.current;
    if (!canvas || cam !== "live") return;
    setFlash(true);
    window.setTimeout(() => setFlash(false), 180);
    try {
      addCapture(makeCapture("photo", await takePhoto(canvas)));
    } catch (e) {
      setNotice((e as Error).message);
    }
  };

  const startRecording = async () => {
    const canvas = canvasRef.current;
    if (!canvas || cam !== "live" || recorderRef.current.recording) return;
    if (!audioRef.current) {
      try {
        audioRef.current = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch {
        setNotice("Microphone unavailable: recording without sound.");
      }
    }
    try {
      recorderRef.current.start(canvas, audioRef.current);
      setRecording(true);
      setElapsed(0);
    } catch (e) {
      setNotice(`Recording isn't supported here: ${(e as Error).message}`);
    }
  };

  const stopRecording = useCallback(async () => {
    if (!recorderRef.current.recording) return;
    setRecording(false);
    try {
      addCapture(makeCapture("video", await recorderRef.current.stop()));
    } catch (e) {
      setNotice((e as Error).message);
    }
  }, []);

  // Recording clock + auto-stop
  useEffect(() => {
    if (!recording) return;
    const start = performance.now();
    const id = window.setInterval(() => {
      const s = (performance.now() - start) / 1000;
      setElapsed(s);
      if (s >= MAX_CLIP_SECONDS) stopRecording();
    }, 100);
    return () => window.clearInterval(id);
  }, [recording, stopRecording]);

  const withTimer = (action: () => void) => {
    if (!timer) return action();
    let n = timer;
    setCountdown(n);
    const id = window.setInterval(() => {
      n -= 1;
      if (n <= 0) {
        window.clearInterval(id);
        setCountdown(0);
        action();
      } else setCountdown(n);
    }, 1000);
  };

  const onShutterClick = () => {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    if (countdown) return;
    if (mode === "video") {
      if (recording) stopRecording();
      else withTimer(startRecording);
    } else withTimer(shoot);
  };

  // The picture-in-picture window's shutter calls the latest handler.
  useEffect(() => {
    shutterRef.current = onShutterClick;
  });

  const onShutterDown = () => {
    if (mode !== "photo" || !videoSupported || recording) return;
    pressTimer.current = window.setTimeout(() => {
      suppressClick.current = true;
      startRecording();
    }, LONG_PRESS_MS);
  };

  const onShutterUp = () => {
    if (pressTimer.current) window.clearTimeout(pressTimer.current);
    pressTimer.current = null;
    if (mode === "photo" && suppressClick.current && recording) stopRecording();
  };

  // ---------------------------------------------------------------- dialogs

  useEffect(() => {
    const d = reviewRef.current;
    if (!d) return;
    if (review && !d.open) d.showModal();
    if (!review && d.open) d.close();
  }, [review]);

  const removeCapture = (c: Capture) => {
    URL.revokeObjectURL(c.url);
    setCaptures((cs) => cs.filter((x) => x.id !== c.id));
    setReview(null);
  };

  const share = async (c: Capture) => {
    try {
      await shareCapture(c);
    } catch (e) {
      if ((e as Error).name !== "AbortError") setNotice("Sharing failed. Use Save instead.");
    }
  };

  // ---------------------------------------------------------------- keyboard + swipe

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, select, dialog")) return;
      if (e.key === "ArrowRight") { e.preventDefault(); cycle(tab, 1); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); cycle(tab, -1); }
      else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        const i = TAB_ORDER.indexOf(tab);
        setTab(TAB_ORDER[(i + (e.key === "ArrowDown" ? 1 : -1) + TAB_ORDER.length) % TAB_ORDER.length]);
      } else if (["1", "2", "3"].includes(e.key)) setTab(TAB_ORDER[Number(e.key) - 1]);
      else if ((e.key === "h" || e.key === "H") && !e.ctrlKey && !e.metaKey && !e.altKey) setDock((d) => !d);
      else if ((e.key === "r" || e.key === "R") && !e.ctrlKey && !e.metaKey && !e.altKey) resetAll();
      else if ((e.key === " " || e.key === "Enter") && el === document.body) { e.preventDefault(); onShutterClick(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const onStagePointerDown = (e: React.PointerEvent) => {
    swipeStart.current = { x: e.clientX, y: e.clientY };
  };
  const onStagePointerUp = (e: React.PointerEvent) => {
    const s = swipeStart.current;
    swipeStart.current = null;
    if (!s || cam !== "live") return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) cycle(tab, dx < 0 ? 1 : -1);
  };

  // ---------------------------------------------------------------- derived UI state

  const lens = LENSES_BY_ID.get(sel.lens)!;
  const filter = FILTERS_BY_ID.get(sel.filter)!;
  const bg = BACKGROUNDS_BY_ID.get(sel.background)!;
  const chips: { text: string; tone: "info" | "warn" | "error"; retry?: boolean }[] = [];
  if (cam === "live") {
    if (lens.needsFace && status.face === "loading") chips.push({ text: "Loading face tracking…", tone: "info" });
    if (lens.fx && status.effects3d === "loading") chips.push({ text: "Loading masks…", tone: "info" });
    if (bg.mode !== 0 && status.segmentation === "loading") chips.push({ text: "Loading background effects…", tone: "info" });
    if (sel.gestures && status.hands === "loading") chips.push({ text: "Loading hand gestures…", tone: "info" });
    if (status.error) chips.push({ text: status.error, tone: "error", retry: true });
  }

  const tabs: { id: Tab; label: string; icon: LucideIcon }[] = [
    { id: "lenses", label: "Masks", icon: VenetianMask },
    { id: "filters", label: "Filters", icon: Palette },
    { id: "backgrounds", label: "Backgrounds", icon: Wallpaper },
  ];
  const current = tabs.find((t) => t.id === tab)!;
  const stepTab = (d: number) => setTab(TAB_ORDER[(TAB_ORDER.indexOf(tab) + d + TAB_ORDER.length) % TAB_ORDER.length]);
  /** The chosen item has settings of its own, shown in a small strip above the bar. */
  const hasOptions = tab === "backgrounds" || (tab === "lenses" && sel.lens === "custom") || (tab === "filters" && filter.adjustable && filter.id !== "none");

  const clipPct = Math.min(1, elapsed / MAX_CLIP_SECONDS);

  return (
    <div className="theme-creative force-light relative h-[100dvh] overflow-hidden bg-black text-surface">
      <h1 className="sr-only">Mystic Cam: privacy camera with full-face masks, filters and backgrounds</h1>

      {/* ------------------------------------------------ stage: fills the whole screen */}
      <div
        ref={stageRef}
        className="absolute inset-0 touch-pan-y select-none overflow-hidden bg-black"
        onPointerDown={onStagePointerDown}
        onPointerUp={onStagePointerUp}
      >
        {/* Source for standard video picture-in-picture (kept in the DOM, invisible). */}
        <video ref={pipVideoRef} muted playsInline aria-hidden className="pointer-events-none absolute left-0 top-0 size-px opacity-0" />
        <canvas
          ref={canvasRef}
          className="absolute inset-0 h-full w-full"
          role="img"
          aria-label={`Camera preview. Mask: ${lens.name}. Filter: ${filter.name}. Background: ${bg.name}.`}
        />
        <video ref={videoRef} className="pointer-events-none absolute size-px opacity-0" playsInline muted autoPlay />

        {grid && cam === "live" && (
          <div aria-hidden className="pointer-events-none absolute inset-0">
            <div className="absolute inset-y-0 left-1/3 w-px bg-white/40" />
            <div className="absolute inset-y-0 left-2/3 w-px bg-white/40" />
            <div className="absolute inset-x-0 top-1/3 h-px bg-white/40" />
            <div className="absolute inset-x-0 top-2/3 h-px bg-white/40" />
          </div>
        )}

        {flash && <div aria-hidden className="pointer-events-none absolute inset-0 bg-white/80" />}

        {/* top bar */}
        <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-2.5 pt-[max(10px,env(safe-area-inset-top))]">
          <Link href="/#tools" aria-label="Back to tools" className="cam-btn">
            <ArrowLeft className="size-4" strokeWidth={2.5} />
          </Link>
          <div className="flex flex-col gap-1.5">
            {canPip && (
              <button
                type="button"
                className="cam-btn"
                onClick={() => (pip ? closePip() : openPip())}
                disabled={cam !== "live" || (!docPiP() && !pipVideoReady)}
                aria-pressed={pip}
                aria-label={pip ? "Close picture-in-picture" : "Picture-in-picture"}
                title={pip ? "Close picture-in-picture" : "Picture-in-picture: float the camera over other apps"}
              >
                <PictureInPicture2 className="size-4" strokeWidth={2.5} />
              </button>
            )}
            {lens.fx && !lens.helmet && (
              <button
                type="button"
                className="cam-btn"
                onClick={() => setSel((s) => ({ ...s, hood: !s.hood }))}
                aria-pressed={sel.hood}
                aria-label="Hood: also cover hair and ears"
                title="Hood: also cover hair and ears"
              >
                <ShieldCheck className="size-4" strokeWidth={2.5} />
              </button>
            )}
            {hasMultipleCams && (
              <button type="button" className="cam-btn" onClick={flip} aria-label="Flip camera" disabled={recording}>
                <SwitchCamera className="size-4" strokeWidth={2.5} />
              </button>
            )}
            {torch !== null && (
              <button type="button" className="cam-btn" onClick={toggleTorch} aria-pressed={torch} aria-label="Flashlight">
                {torch ? <Flashlight className="size-4" strokeWidth={2.5} /> : <FlashlightOff className="size-4" strokeWidth={2.5} />}
              </button>
            )}
            <button
              type="button"
              className="cam-btn relative"
              onClick={() => setTimer((t) => (t === 0 ? 3 : t === 3 ? 10 : 0))}
              aria-label={`Self-timer: ${timer ? `${timer} seconds` : "off"}`}
            >
              <Timer className="size-4" strokeWidth={2.5} />
              {timer > 0 && (
                <span className="absolute -bottom-1 -right-1 rounded-full border-2 border-ink bg-warning px-1 text-[10px] font-bold text-ink">
                  {timer}s
                </span>
              )}
            </button>
            <button
              type="button"
              className="cam-btn"
              onClick={toggleGestures}
              aria-pressed={sel.gestures}
              aria-label={`Hand gesture effects: ${sel.gestures ? "on" : "off"}`}
              title="Hand gesture effects"
            >
              <Hand className="size-4" strokeWidth={2.5} />
              {!sel.gestures && <span aria-hidden className="absolute h-0.5 w-6 rotate-45 rounded bg-ink" />}
            </button>
            <button type="button" className="cam-btn" onClick={() => setGrid((g) => !g)} aria-pressed={grid} aria-label="Grid lines">
              <Grid3x3 className="size-4" strokeWidth={2.5} />
            </button>
            <button
              type="button"
              className="cam-btn"
              onClick={() => {
                const quality = QUALITIES[(QUALITIES.indexOf(sel.quality) + 1) % QUALITIES.length];
                setSel((s) => ({ ...s, quality }));
                showToast(`Quality: ${quality}`);
              }}
              aria-label={`Mask quality: ${sel.quality}`}
              title={`Mask quality: ${sel.quality} (auto, high, low)`}
            >
              <Gauge className="size-4" strokeWidth={2.5} />
              {sel.quality !== "auto" && <span aria-hidden className="absolute -bottom-1 rounded bg-ink px-1 text-[8px] font-bold uppercase text-surface">{sel.quality}</span>}
            </button>
            <button
              type="button"
              className="cam-btn"
              onClick={() => { setCaptionDraft(sel.caption); captionRef.current?.showModal(); }}
              aria-label="Add caption"
              aria-pressed={!!sel.caption}
            >
              <Type className="size-4" strokeWidth={2.5} />
            </button>
            <button
              type="button"
              className="cam-btn disabled:opacity-40"
              onClick={resetAll}
              disabled={isDefault}
              aria-label="Reset all effects to default (R)"
              title="Reset all (R)"
            >
              <RotateCcw className="size-4" strokeWidth={2.5} />
            </button>
          </div>
        </div>

        {/* status chips */}
        <div aria-live="polite" className="pointer-events-none absolute inset-x-14 top-3 flex flex-col items-center gap-1.5">
          {chips.map((c) => (
            <p
              key={c.text}
              className={`pointer-events-auto flex items-center gap-1.5 rounded-full border-2 border-ink px-2.5 py-0.5 text-[11px] font-bold text-ink shadow-pop-sm ${
                c.tone === "error" ? "bg-danger text-surface" : c.tone === "warn" ? "bg-warning" : "bg-surface"
              }`}
            >
              {c.tone === "info" && c.text.startsWith("Loading") && <Loader2 aria-hidden className="size-3.5 animate-spin" />}
              {c.text}
              {c.retry && (
                <button type="button" onClick={() => rendererRef.current?.retry()} className="underline">
                  Retry
                </button>
              )}
            </p>
          ))}
        </div>

        {cam === "live" && status.shielded && (
          <div role="status" className="pointer-events-none absolute inset-x-0 top-[38%] flex justify-center px-6">
            <p className="flex max-w-xs items-center gap-2 rounded-xl border-[3px] border-ink bg-surface px-3 py-2 text-xs font-bold text-ink shadow-pop">
              <ShieldCheck aria-hidden className="size-5 shrink-0 text-success" />
              {status.face !== "ready" || status.effects3d === "loading"
                ? "Privacy shield on while the mask loads"
                : "No face found: view hidden until your mask is back on"}
            </p>
          </div>
        )}

        {/* selection toast */}
        {guide && cam === "live" && (
          <div className={`absolute ${dock ? "bottom-14" : "bottom-10"} right-2 z-10 w-60 animate-pop-in rounded-lg border border-ink bg-surface/95 px-2 py-1.5 text-ink shadow-pop-sm`}>
            <div className="flex items-center justify-between">
              <p className="text-[10px] font-bold uppercase tracking-wider">Try a gesture</p>
              <button type="button" onClick={() => setGuide(false)} aria-label="Close gesture guide" className="grid size-5 place-items-center rounded-full hover:bg-ink/10">
                <X className="size-3" />
              </button>
            </div>
            <div className="no-scrollbar max-h-[38vh] overflow-y-auto">
              {([["One hand", GESTURE_GUIDE.filter((g) => g.hands !== 2)], ["Two hands", GESTURE_GUIDE.filter((g) => g.hands === 2)]] as const).map(([title, list]) => (
                <section key={title} className="mt-0.5">
                  <h3 className="text-[8px] font-bold uppercase tracking-wider text-muted">{title}</h3>
                  <ul className="mt-0.5 grid grid-cols-2 gap-x-2 gap-y-0.5 text-[8px] leading-[1.2]">
                    {list.map((g) => (
                      <li key={g.kind} className="flex items-center gap-1">
                        <span aria-hidden className="shrink-0 text-[11px]">{g.emoji}</span>
                        <span><span className="font-bold">{g.gesture}</span><br />{g.effect}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          </div>
        )}

        {fxLabel && (
          <p
            key={fxLabel.n}
            aria-live="polite"
            className={`pointer-events-none absolute ${dock ? "bottom-16" : "bottom-6"} left-3 animate-pop-in font-display text-[clamp(22px,5vw,32px)] uppercase leading-none text-surface [text-shadow:2px_2px_0_#111827]`}
          >
            {fxLabel.text}
          </p>
        )}

        {toast && (
          <p
            aria-live="polite"
            className="pointer-events-none absolute inset-x-0 top-1/3 text-center font-display text-[clamp(40px,9vw,72px)] uppercase text-surface [text-shadow:3px_3px_0_#111827] animate-pop-in"
          >
            {toast}
          </p>
        )}

        {countdown > 0 && (
          <p aria-live="assertive" className="pointer-events-none absolute inset-0 grid place-items-center font-display text-[160px] text-surface [text-shadow:6px_6px_0_#111827]">
            {countdown}
          </p>
        )}

        {recording && (
          <p className="absolute left-1/2 top-16 flex -translate-x-1/2 items-center gap-2 rounded-full border-[3px] border-ink bg-danger px-3 py-1 text-sm font-bold text-surface shadow-pop-sm">
            <span aria-hidden className="size-2.5 animate-pulse rounded-full bg-surface" />
            REC {Math.floor(elapsed)}s / {MAX_CLIP_SECONDS}s
          </p>
        )}

        {notice && (
          <div role="alert" className="absolute inset-x-4 top-16 mx-auto flex max-w-md items-start gap-3 rounded-xl border-[3px] border-ink bg-surface p-3 text-sm text-ink shadow-pop">
            <p className="flex-1">{notice}</p>
            <button type="button" onClick={() => setNotice("")} aria-label="Dismiss" className="shrink-0">
              <X className="size-4" />
            </button>
          </div>
        )}

        {/* camera states */}
        {cam !== "live" && (
          <div className="absolute inset-0 grid place-items-center bg-ink/95 p-6">
            <div className="max-w-sm rounded-2xl border-[3px] border-ink bg-surface p-6 text-center text-ink shadow-pop-lg">
              {cam === "idle" || cam === "starting" ? (
                <>
                  <span className="mx-auto grid size-16 place-items-center rounded-2xl border-[3px] border-ink bg-primary">
                    <Camera aria-hidden className="size-8" />
                  </span>
                  <h2 className="mt-4 text-t32 uppercase">Mystic Cam</h2>
                  <p className="mt-2 text-sm leading-relaxed text-muted">
                    {LENSES.filter((l) => l.cover).length} full-face masks that never show your face: if tracking drops,
                    the whole view is hidden. Everything runs on your device; nothing is uploaded.
                  </p>
                  <button
                    type="button"
                    autoFocus
                    onClick={() => startCamera(facing)}
                    disabled={cam === "starting"}
                    className="btn-pop mt-6 w-full justify-center bg-warning"
                  >
                    {cam === "starting" ? <Loader2 aria-hidden className="size-5 animate-spin" /> : <Camera aria-hidden className="size-5" />}
                    {cam === "starting" ? "Starting…" : "Turn on camera"}
                  </button>
                </>
              ) : cam === "denied" ? (
                <>
                  <h2 className="text-t32 uppercase">Camera blocked</h2>
                  <p className="mt-2 text-sm leading-relaxed text-muted">
                    Allow camera access for this site in your browser&rsquo;s address bar or site settings, then try again.
                  </p>
                  <button type="button" onClick={() => startCamera(facing)} className="btn-pop mt-6 w-full justify-center bg-warning">
                    <RefreshCw aria-hidden className="size-5" /> Try again
                  </button>
                </>
              ) : cam === "unsupported" ? (
                <>
                  <h2 className="text-t32 uppercase">No camera access</h2>
                  <p className="mt-2 text-sm leading-relaxed text-muted">
                    {window.isSecureContext
                      ? "This browser doesn't support camera access. Try a recent Chrome, Edge, Safari or Firefox."
                      : "Browsers only allow the camera on secure pages. Open this site over https (or on localhost)."}
                  </p>
                </>
              ) : (
                <>
                  <h2 className="text-t32 uppercase">Camera error</h2>
                  <p className="mt-2 text-sm leading-relaxed text-muted">{camError}</p>
                  <button type="button" onClick={() => startCamera(facing)} className="btn-pop mt-6 w-full justify-center bg-warning">
                    <RefreshCw aria-hidden className="size-5" /> Try again
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ------------------------------------------------ controls: one slim bar, like a taskbar */}
      {!dock && (
        <button
          type="button"
          onClick={() => setDock(true)}
          aria-expanded={false}
          aria-controls="camera-dock"
          aria-label="Show bottom controls (H)"
          title="Show controls (H)"
          className="absolute bottom-[max(6px,env(safe-area-inset-bottom))] right-2 z-10 grid h-6 w-10 place-items-center rounded-full border border-surface/50 bg-black/55 text-surface hover:bg-black/75"
        >
          <ChevronUp className="size-4" strokeWidth={2.5} />
        </button>
      )}
      <div id="camera-dock" hidden={!dock} className="absolute inset-x-0 bottom-0 z-10 border-t border-surface/15 bg-black/75 pb-[env(safe-area-inset-bottom)] text-surface backdrop-blur-md">
        {hasOptions && options && (
          <div className="absolute bottom-full left-1/2 mb-1.5 flex w-max max-w-[calc(100%-1rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-2xl border border-surface/20 bg-black/75 px-3 py-1.5 text-[10px] font-semibold text-surface/85 backdrop-blur-md">
            {tab === "lenses" && (
              <>
              <label className="flex items-center gap-1.5">
                Mask
                <input
                  type="color"
                  value={sel.custom.base}
                  onChange={(e) => setSel((s) => ({ ...s, custom: { ...s.custom, base: e.target.value } }))}
                  aria-label="Mask colour"
                  className="size-6 cursor-pointer rounded border-2 border-surface bg-transparent p-0"
                />
              </label>
              <label className="flex items-center gap-1.5">
                Pattern
                <select
                  value={sel.custom.pattern}
                  onChange={(e) => setSel((s) => ({ ...s, custom: { ...s.custom, pattern: e.target.value as CustomPattern } }))}
                  className="rounded border-2 border-surface bg-ink px-1 py-0.5 text-[10px] text-surface"
                >
                  {CUSTOM_PATTERNS.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-1.5">
                Colour
                <input
                  type="color"
                  value={sel.custom.ink}
                  disabled={sel.custom.pattern === "solid"}
                  onChange={(e) => setSel((s) => ({ ...s, custom: { ...s.custom, ink: e.target.value } }))}
                  aria-label="Pattern colour"
                  className="size-6 cursor-pointer rounded border-2 border-surface bg-transparent p-0 disabled:opacity-40"
                />
              </label>
              </>
            )}
            {tab === "filters" && (
              <label className="flex items-center gap-2">
                Strength
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(sel.intensity * 100)}
                  onChange={(e) => setSel((s) => ({ ...s, intensity: Number(e.target.value) / 100 }))}
                  className="w-36 accent-warning"
                />
              </label>
            )}
            {tab === "backgrounds" && (
              <button type="button" onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-1 underline-offset-4 hover:underline">
                <ImagePlus aria-hidden className="size-3.5" /> {hasBgImage ? "Change your photo" : "Use your own photo"}
              </button>
            )}
          </div>
        )}
        <div className="flex h-12 items-center gap-1.5 px-2 sm:gap-2.5 sm:px-3">
          <button
            type="button"
            onClick={() => rollRef.current?.showModal()}
            disabled={!captures.length}
            aria-label={`Camera roll, ${captures.length} ${captures.length === 1 ? "capture" : "captures"}`}
            title="Camera roll"
            className="relative grid size-8 shrink-0 overflow-hidden rounded-md border border-surface/60 bg-surface/10 disabled:opacity-40"
          >
            {captures[0] ? (
                captures[0].kind === "photo" ? (
                  <img src={captures[0].url} alt="" className="size-full object-cover" />
                ) : (
                  <video src={captures[0].url} muted className="size-full object-cover" />
                )
              ) : (
                <Images aria-hidden className="m-auto size-4" />
              )}
          </button>

          {/* Narrow screens: one button that steps through the three kinds. */}
          <button type="button" onClick={() => stepTab(1)} aria-label={`Showing ${current.label}. Switch kind`} title={`${current.label}: tap to switch`} className="grid size-8 shrink-0 place-items-center rounded-md bg-surface/15 sm:hidden">
            <current.icon aria-hidden className="size-4" />
          </button>
          <div role="tablist" aria-label="Effect type" className="hidden shrink-0 gap-0.5 sm:flex">
            {tabs.map((t) => (
              <button
                key={t.id}
                role="tab"
                type="button"
                id={`tab-${t.id}`}
                aria-selected={tab === t.id}
                aria-controls="effect-panel"
                title={t.label}
                onClick={() => setTab(t.id)}
                className={`flex h-8 items-center gap-1.5 rounded-md px-2 text-[11px] font-semibold transition-colors ${tab === t.id ? "bg-surface/20 text-surface" : "text-surface/70 hover:bg-surface/10"}`}
              >
                <t.icon aria-hidden className="size-4" />
                <span className="hidden md:inline">{t.label}</span>
              </button>
            ))}
          </div>

          <div id="effect-panel" role="tabpanel" aria-label={current.label} className="min-w-0 flex-1">
            <Picker
              items={ITEMS[tab]}
              selected={sel[TAB_KEY[tab]]}
              onSelect={(id) => choose(tab, id)}
              onStep={(d) => cycle(tab, d)}
              label={current.label}
            />
          </div>

          {/* Keeps its place when there is nothing to adjust, so the bar never shifts. */}
          <button type="button" disabled={!hasOptions} onClick={() => setOptions((o) => !o)} aria-expanded={hasOptions && options} aria-label={`${current.label} options`} title={hasOptions ? "Options" : "No options for this one"} className={`grid size-8 shrink-0 place-items-center rounded-md disabled:opacity-30 ${hasOptions && options ? "bg-surface/20" : "enabled:hover:bg-surface/10"}`}>
            <SlidersHorizontal aria-hidden className="size-4" />
          </button>
          <button
            type="button"
            onClick={onShutterClick}
            onPointerDown={onShutterDown}
            onPointerUp={onShutterUp}
            onPointerLeave={onShutterUp}
            onContextMenu={(e) => e.preventDefault()}
            disabled={cam !== "live"}
            aria-label={
              mode === "video" ? (recording ? "Stop recording" : "Start recording") : "Take photo (hold to record video)"
            }
            className="relative grid size-10 shrink-0 touch-none place-items-center rounded-full disabled:opacity-50"
          >
            <svg aria-hidden viewBox="0 0 80 80" className="absolute inset-0 -rotate-90">
                <circle cx="40" cy="40" r="36" fill="none" stroke="#fff" strokeWidth="6" />
                {recording && (
                  <circle
                    cx="40" cy="40" r="36" fill="none" stroke="#dc2626" strokeWidth="6"
                    strokeDasharray={2 * Math.PI * 36}
                    strokeDashoffset={2 * Math.PI * 36 * (1 - clipPct)}
                  />
                )}
              </svg>
            <span
              aria-hidden
              className={`block transition-all ${
                recording ? "size-4 rounded bg-danger" : mode === "video" ? "size-7 rounded-full bg-danger" : "size-7 rounded-full bg-surface/90"
              }`}
            />
          </button>
          {videoSupported && (
            <button
              type="button"
              disabled={recording}
              onClick={() => setMode(mode === "photo" ? "video" : "photo")}
              aria-label={mode === "photo" ? "Photo mode. Switch to video" : "Video mode. Switch to photo"}
              title={mode === "photo" ? "Photo mode (tap for video)" : "Video mode (tap for photo)"}
              className="grid size-8 shrink-0 place-items-center rounded-md hover:bg-surface/10 disabled:opacity-40"
            >
              {mode === "photo" ? <Camera aria-hidden className="size-4" /> : <Video aria-hidden className="size-4" />}
            </button>
          )}
          <button
            type="button"
            onClick={() => setDock(false)}
            aria-expanded
            aria-controls="camera-dock"
            aria-label="Hide bottom controls (H)"
            title="Hide controls (H)"
            className="grid h-8 w-6 shrink-0 place-items-center rounded-md text-surface/70 hover:bg-surface/10"
          >
            <ChevronDown aria-hidden className="size-4" strokeWidth={2.5} />
          </button>
        </div>
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => { onBgFile(e.target.files?.[0]); e.target.value = ""; }}
      />

      {/* ------------------------------------------------ review */}
      <dialog
        ref={reviewRef}
        onClose={() => setReview(null)}
        className="m-auto w-[min(92vw,480px)] rounded-2xl border-[3px] border-ink bg-surface p-0 text-ink shadow-pop-lg backdrop:bg-ink/80"
        aria-label="Review capture"
      >
        {review && (
          <div className="p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-t24 uppercase">{review.kind === "photo" ? "Snap!" : "Clip!"}</h2>
              <button type="button" autoFocus onClick={() => setReview(null)} aria-label="Close" className="cam-btn-light">
                <X className="size-5" />
              </button>
            </div>
            <div className="mt-3 overflow-hidden rounded-xl border-[3px] border-ink bg-black">
              {review.kind === "photo" ? (
                <img src={review.url} alt="Captured photo" className="max-h-[60vh] w-full object-contain" />
              ) : (
                <video src={review.url} controls autoPlay loop playsInline className="max-h-[60vh] w-full" />
              )}
            </div>
            <div className="mt-4 flex flex-wrap gap-3">
              <a href={review.url} download={fileNameFor(review)} className="btn-pop flex-1 justify-center bg-warning text-t20">
                <Download aria-hidden className="size-5" /> Save
              </a>
              {canShareFile(review) && (
                <button type="button" onClick={() => share(review)} className="btn-pop flex-1 justify-center bg-primary text-t20">
                  <Share2 aria-hidden className="size-5" /> Share
                </button>
              )}
              <button type="button" onClick={() => removeCapture(review)} className="btn-pop justify-center bg-surface text-t20" aria-label="Delete capture">
                <Trash2 aria-hidden className="size-5" />
              </button>
            </div>
          </div>
        )}
      </dialog>

      {/* ------------------------------------------------ roll */}
      <dialog
        ref={rollRef}
        className="m-auto w-[min(92vw,640px)] rounded-2xl border-[3px] border-ink bg-surface p-0 text-ink shadow-pop-lg backdrop:bg-ink/80"
        aria-label="Camera roll"
      >
        <div className="p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-t24 uppercase">This session</h2>
            <button type="button" onClick={() => rollRef.current?.close()} aria-label="Close" className="cam-btn-light">
              <X className="size-5" />
            </button>
          </div>
          <p className="mt-1 text-xs text-muted">Captures live only in this tab. Save the ones you want to keep.</p>
          <ul className="mt-3 grid max-h-[60vh] grid-cols-3 gap-2 overflow-y-auto">
            {captures.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => { rollRef.current?.close(); setReview(c); }}
                  className="relative block aspect-square w-full overflow-hidden rounded-lg border-[3px] border-ink"
                  aria-label={`Open ${c.kind} from ${c.createdAt.toLocaleTimeString()}`}
                >
                  {c.kind === "photo" ? (
                    <img src={c.url} alt="" className="size-full object-cover" />
                  ) : (
                    <>
                      <video src={c.url} muted className="size-full object-cover" />
                      <Video aria-hidden className="absolute bottom-1 right-1 size-4 text-surface drop-shadow" />
                    </>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </dialog>

      {/* ------------------------------------------------ caption */}
      <dialog
        ref={captionRef}
        className="m-auto w-[min(92vw,420px)] rounded-2xl border-[3px] border-ink bg-surface p-0 text-ink shadow-pop-lg backdrop:bg-ink/80"
        aria-label="Caption"
      >
        <form
          method="dialog"
          className="p-4"
          onSubmit={() => setSel((s) => ({ ...s, caption: captionDraft.slice(0, 80) }))}
        >
          <h2 className="text-t24 uppercase">Caption</h2>
          <label htmlFor="caption-text" className="mt-3 block text-xs font-bold uppercase tracking-wider text-muted">Text</label>
          <input
            id="caption-text"
            autoFocus
            maxLength={80}
            value={captionDraft}
            onChange={(e) => setCaptionDraft(e.target.value)}
            placeholder="Say something…"
            className="mt-1 w-full rounded-xl border-[3px] border-ink bg-paper px-3 py-2 text-base focus:outline-none"
          />
          <label htmlFor="caption-pos" className="mt-4 block text-xs font-bold uppercase tracking-wider text-muted">Position</label>
          <input
            id="caption-pos"
            type="range"
            min={10}
            max={90}
            value={Math.round(sel.captionY * 100)}
            onChange={(e) => setSel((s) => ({ ...s, captionY: Number(e.target.value) / 100 }))}
            className="mt-1 w-full accent-primary"
          />
          <div className="mt-4 flex gap-3">
            <button type="submit" className="btn-pop flex-1 justify-center bg-warning text-t20">Done</button>
            <button
              type="button"
              className="btn-pop justify-center bg-surface text-t20"
              onClick={() => { setCaptionDraft(""); setSel((s) => ({ ...s, caption: "" })); captionRef.current?.close(); }}
            >
              Clear
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}

/** Compact picker: ‹ prev ×3 · current · next ×3 ›, wrapping around the list. */
function Picker({
  items, selected, onSelect, onStep, label,
}: { items: Item[]; selected: string; onSelect: (id: string) => void; onStep: (dir: 1 | -1) => void; label: string }) {
  const n = items.length;
  const idx = Math.max(0, items.findIndex((i) => i.id === selected));
  const side = Math.min(3, Math.floor((n - 1) / 2));
  const offsets = Array.from({ length: side * 2 + 1 }, (_, k) => k - side);
  const current = items[idx];

  return (
    <div className="flex items-center justify-center gap-2">
      <div className="flex items-center justify-center gap-1">
        <button
          type="button"
          onClick={() => onStep(-1)}
          aria-label={`Previous ${label.toLowerCase()} (Left arrow)`}
          title="Previous (←)"
          className="grid h-8 w-6 shrink-0 place-items-center rounded-md text-surface/80 hover:bg-surface/10"
        >
          <ChevronLeft aria-hidden className="size-4" strokeWidth={2.5} />
        </button>
        <ul aria-label={label} className="flex items-center gap-1">
          {offsets.map((o) => {
            const it = items[(idx + o + n) % n];
            const active = o === 0;
            const away = Math.abs(o);
            return (
              <li key={`${o}-${it.id}`} className={away === 3 ? "hidden lg:block" : away === 2 ? "hidden md:block" : ""}>
                <button
                  type="button"
                  aria-pressed={active}
                  aria-label={it.name}
                  title={it.name}
                  onClick={() => (active ? undefined : onSelect(it.id))}
                  className={`grid place-items-center rounded-full border-2 transition-all ${
                    active
                      ? "size-8 border-warning text-base"
                      : `size-6 border-surface/50 text-xs hover:border-surface ${away > 1 ? "opacity-60" : "opacity-85"}`
                  }`}
                  style={it.visual.swatch ? { background: it.visual.swatch } : { background: "rgba(255,255,255,0.1)" }}
                >
                  {it.visual.emoji && <span aria-hidden>{it.visual.emoji}</span>}
                </button>
              </li>
            );
          })}
        </ul>
        <button
          type="button"
          onClick={() => onStep(1)}
          aria-label={`Next ${label.toLowerCase()} (Right arrow)`}
          title="Next (→)"
          className="grid h-8 w-6 shrink-0 place-items-center rounded-md text-surface/80 hover:bg-surface/10"
        >
          <ChevronRight aria-hidden className="size-4" strokeWidth={2.5} />
        </button>
      </div>
      <p aria-live="polite" title={`${idx + 1} of ${n}`} className="w-24 truncate text-left text-[10px] font-bold leading-tight text-warning max-sm:sr-only">
        {current?.name} <span className="font-semibold normal-case tracking-normal text-surface/60"><br />{idx + 1}/{n}</span>
      </p>
    </div>
  );
}
