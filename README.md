# Autocon
This is a Content Automation web application that helps  generate ai powered content that can be used for creating posts on social media

Next.js 16 (App Router) + React 19 + Tailwind CSS 4. Installable as a PWA.

## Setup

```bash
npm install
cp .env.example .env   # then fill in the keys
npm run dev            # http://localhost:3000
```

Environment variables keep their original `VITE_*` names; `next.config.ts` passes them
through to the browser at build time:

| Variable | Used by |
| --- | --- |
| `VITE_GROQ_API_KEY` | Tweet generator |
| `VITE_GROQ_MODEL` | Optional Groq model override (default `openai/gpt-oss-120b`) |
| `VITE_GEMINI_API_KEY` | Story 1 word meanings |

These values end up in the client bundle. Move the API calls into a route handler
before deploying publicly.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server |
| `npm run dev:https` | Dev server over self-signed https on your LAN, so phones allow the camera |
| `npm run build` / `npm start` | Production build / serve it |
| `npm run lint` | ESLint (`eslint-config-next`) |

## Layout

- `src/app/` — routes (`/`, `/post1–3`, `/story1–3`, `/tweet`, `/engines/lens-cam`), root layout, PWA manifest
- `src/views/` — the screens each route renders. Camera and editor screens load client-only.
- `src/engines/camera/` — Lens Cam: WebGL pipeline, filters, backgrounds, MediaPipe tracking, three.js masks
- `public/sw.js` — offline service worker (registered in production builds only)
