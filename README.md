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
| `GROQ_API_KEY` | Tweet generator and Engine 1 |
| `GROQ_MODEL` | Optional Groq model override (default `openai/gpt-oss-120b`) |
| `ENGINE_PASSCODE` | Sign-in for the private tools (at least 16 characters) |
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

- `src/app/` — routes (`/`, `/square-post`, `/tweet`, `/mystic-cam`, `/sign-in`), root layout, PWA manifest
- `src/views/` — the screens each route renders. Camera and editor screens load client-only.
- `src/engines/camera/` — Mystic Cam: WebGL pipeline, filters, backgrounds, MediaPipe tracking, three.js masks
- `src/server/` — server-only code: settings, sign-in, Groq
- `src/app/api/` — route handlers; every one that calls Groq checks the session itself
- `public/sw.js` — offline service worker (registered in production builds only); skips private pages and `/api`
