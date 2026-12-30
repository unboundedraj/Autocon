# Autocon
This is a Content Automation web application that helps  generate ai powered content that can be used for creating posts on social media

Next.js 16 (App Router) + React 19 + Tailwind CSS 4. Installable as a PWA.

## Setup

```bash
npm install
cp .env.example .env   # then fill in the keys
npm run dev            # http://localhost:3000
```

All of these are read on the server only. None of them may be added to `next.config.ts`,
which would write them into the browser bundle.

| Variable | Used by |
| --- | --- |
| `XAI_API_KEY` | Grok (xAI), used first by the tweet generator and Engine 1. `GROK_API_KEY` works too |
| `GROK_MODEL` | Optional Grok model override (default `grok-4.7`) |
| `GROQ_API_KEY` | Groq, used when Grok is missing or fails |
| `GROQ_MODEL` | Optional Groq model override (default `openai/gpt-oss-120b`) |
| `ENGINE_PASSCODE` | Sign-in for the private tools (at least 6 characters) |
| `ENGINE_SESSION_SECRET` | Signs the session cookie (at least 32 random characters) |
| `INFO_PAGE_NAME`, `INFO_PAGE_HANDLE`, `INFO_PAGE_X_HANDLE` | The page Engine 1 writes for |

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server |
| `npm run dev:https` | Dev server over self-signed https on your LAN, so phones allow the camera |
| `npm run build` / `npm start` | Production build / serve it |
| `npm run lint` | ESLint (`eslint-config-next`) |

## Layout

- `src/app/` — routes (`/`, `/square-post`, `/tweet`, `/mystic-cam`, `/sign-in`, `/engines/1`), root layout, PWA manifest
- `src/views/` — the screens each route renders. Camera and editor screens load client-only.
- `src/engines/camera/` — Mystic Cam: WebGL pipeline, filters, backgrounds, MediaPipe tracking, three.js masks
- `src/server/` — server-only code: settings, sign-in, Grok and Groq
- `src/app/api/` — route handlers; every one that calls the AI checks the session itself
- `src/engines/posts/` — Engine 1's shared rules: post types, palettes, the fixed prompts, saved runs
- `src/server/engine/` — Engine 1 on the server. Grok (or Groq, when Grok fails) only searches; the server opens the pages itself, keeps the
  passages that matter, and signs a topic only when a page really states it. Free Groq accounts have about 200k tokens
  a day per model, so searching uses the light model and writing the main one, and each covers for the other.
- `public/sw.js` — offline service worker (registered in production builds only); skips private pages and `/api`
