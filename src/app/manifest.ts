import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Unbounded Raj",
    short_name: "Unbounded",
    description: "Content automation: posts, carousels, tweets and Lens Cam.",
    theme_color: "#111827",
    background_color: "#fff8ec",
    display: "standalone",
    start_url: "/",
    scope: "/",
    icons: [
      { src: "/pwa-192x192.png", sizes: "192x192", type: "image/png" },
      { src: "/pwa-512x512.png", sizes: "512x512", type: "image/png" },
      { src: "/maskable-512x512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Lens Cam", url: "/engines/lens-cam", icons: [{ src: "/pwa-192x192.png", sizes: "192x192" }] },
      { name: "Tweet generator", url: "/tweet", icons: [{ src: "/pwa-192x192.png", sizes: "192x192" }] },
    ],
  };
}
