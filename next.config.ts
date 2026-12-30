import type { NextConfig } from "next";

// Secrets are read on the server only (src/server/env.ts). Never add them to an `env` block
// here: everything in it is written into the browser bundle.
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
  // Private pages and answers must not be kept by the browser or anything in between.
  async headers() {
    return ["/engines/:path*", "/sign-in", "/api/:path*"].map((source) => ({ source, headers: [{ key: "Cache-Control", value: "no-store" }] }));
  },
};

export default nextConfig;
