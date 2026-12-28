"use client";

import { useEffect } from "react";

/** Registers the offline service worker in production builds (it would cache stale dev assets). */
export default function ServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch((e) => console.warn("Service worker registration failed", e));
  }, []);
  return null;
}
