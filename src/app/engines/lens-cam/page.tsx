"use client";

// Uses browser-only APIs (camera / canvas / DOM export), so it renders on the client only.
import dynamic from "next/dynamic";

const View = dynamic(() => import("@/views/engines/LensCam"), { ssr: false,
  loading: () => <div className="grid h-[100dvh] place-items-center bg-ink font-display text-2xl text-white">Loading Lens Cam…</div> });

export default function Page() {
  return <View />;
}
