"use client";

// Uses browser-only APIs (camera / canvas / DOM export), so it renders on the client only.
import dynamic from "next/dynamic";

const View = dynamic(() => import("@/views/Story3"), { ssr: false });

export default function Page() {
  return <View />;
}
