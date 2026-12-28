import type { NextConfig } from "next";

// The app keeps its original VITE_* variable names. Next only exposes NEXT_PUBLIC_*
// to the browser automatically, so pass these through explicitly (inlined at build
// time, exactly as Vite did).
const nextConfig: NextConfig = {
  // The repo root has its own package-lock.json; build from this folder.
  turbopack: { root: __dirname },
  env: {
    VITE_GROQ_API_KEY: process.env.VITE_GROQ_API_KEY ?? "",
    VITE_GROQ_MODEL: process.env.VITE_GROQ_MODEL ?? "",
    VITE_GEMINI_API_KEY: process.env.VITE_GEMINI_API_KEY ?? "",
  },
};

export default nextConfig;
