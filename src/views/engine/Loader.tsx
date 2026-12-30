"use client";

import dynamic from "next/dynamic";

// The run lives in this browser's storage, so the page is drawn in the browser only.
export default dynamic(() => import("./Engine"), { ssr: false, loading: () => <div className="theme-creative min-h-screen" /> });
