import type { NextConfig } from "next";

// The app keeps its original VITE_* variable names. Next only exposes NEXT_PUBLIC_*
// to the browser automatically, so pass these through explicitly (inlined at build
// time, exactly as Vite did).
const nextConfig: NextConfig = {
  // The repo root has its own package-lock.json; build from this folder.
  turbopack: { root: __dirname },
  // The post editors were merged into Square Post; keep old links working.
  async redirects() {
    return [
      ...["/post1", "/post2", "/post3"].map((source) => ({ source, destination: "/square-post", permanent: true })),
      // Lens Cam was renamed Mystic Cam and moved from the engines section to the toolbox.
      { source: "/engines/lens-cam", destination: "/mystic-cam", permanent: true },
    ];
  },
  env: {
    VITE_GROQ_API_KEY: process.env.VITE_GROQ_API_KEY ?? "",
    VITE_GROQ_MODEL: process.env.VITE_GROQ_MODEL ?? "",
  },
};

export default nextConfig;
