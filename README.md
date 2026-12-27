# Finger Fever

Precision twitch-action maze runner and high-tempo tap-target arcade by SunShade Entertainment. Built with React 18, TypeScript, Vite, Tailwind CSS v4, and the `@digitalcanopy/*` ecosystem packages.

## Game Modes

- **Fire Finger Maze (`src/components/FireFingerStage.tsx`)**: Sub-tick swept CCD touch dragging through 15 campaign tracks plus a deterministic daily procedural maze. Features a thermal heat gauge with overheat hysteresis, near-miss cooling & haptics, pulsing lasers with warning previews, moving oscillators, thermal trail VFX, collision sparks/screen shake, 25 Hz ghost racing, live checkpoint splits, and time-trial leaderboards.
- **Rhythm Rush (`src/components/ArcadeStage.tsx`)**: High-tempo tap-target reaction arcade powered by Kenney UI & Input Prompt sprites via `@digitalcanopy/assets`, combo multiplier gauges, and shockwave particle bursts.

## Quick Start (Zero-Secret Local Sandbox)

```bash
npm ci
cp .env.example .env.local
npm run dev
```

No credentials are required for local play. Optional environment variables are documented in [`.env.example`](./.env.example).

To generate an offline mock leaderboard fixture for sandbox experiments:

```bash
node scripts/seed-mock.mjs
```

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start local Vite dev server |
| `npm run typecheck` | Run TypeScript compiler check (`tsc --noEmit`) |
| `npm test` | Run Vitest unit & integration test suite |
| `npm run build` | Typecheck, bundle, emit health/version JSON, audit CSP & secrets |

## Docs

- [ARCHITECTURE.md](./ARCHITECTURE.md) — module boundaries, database contract, and deployment pipeline
- [CONTRIBUTING.md](./CONTRIBUTING.md) — DCO, branching, verification checklist, and bounty rules

## Deployment

Deployed via GitHub Actions (`.github/workflows/deploy.yml`) to **Cloudflare Pages**:
- `staging` → `fingerfever-stag.sunshade.icu`
- `main` → `fingerfever.sunshade.icu`
