# Architecture — Finger Fever

Finger Fever is a **React 18 + TypeScript + Vite** arcade application deployed as a static bundle to **Cloudflare Pages**.

## Layer Boundaries

| Layer | Path | Dependencies | Purpose |
|---|---|---|---|
| **Physics Engine** | `src/engine/` | Pure TypeScript only (zero React/DOM) | Sub-tick touch tracking, 2D swept CCD collision detection, thermal heat gauge, overheat hysteresis, near-miss cooling |
| **Ghost Telemetry** | `src/ghost/` | Pure TypeScript | 25 Hz recorder, compact JSON & binary base64 codecs, linear/Catmull-Rom interpolation, checkpoint splits, `localStorage` PB store |
| **Stages & Generator** | `src/stages/` | `src/engine`, `src/ghost` | 5 handcrafted baseline tracks (`stages_1_to_5.json`), campaign tracks 6–15 (`campaignStages.ts`), deterministic UTC daily generator (`dailyGenerator.ts`) |
| **Leaderboard Service** | `src/leaderboard/` | `@digitalcanopy/achievements`, `src/ghost` | Typed RPC client for `public.finger_fever_*` + opt-in local mock adapter (`VITE_USE_MOCK_LEADERBOARD=true`) |
| **Ecosystem Adapters** | `src/achievements/`, `src/analytics/`, `src/audio/`, `src/links/`, `src/theme/` | `@digitalcanopy/*` packages | Achievements sync, cookieless analytics, procedural SFX + haptics, sanitized share links, canonical design tokens |
| **UI Components** | `src/components/`, `src/App.tsx` | React, Tailwind CSS v4 | `FireFingerStage`, `ArcadeStage` (Rhythm Rush), `StageSelectGrid`, `LeaderboardPanel`, `AchievementToast`, `HubProfileBadges` |

## Database Contract (`sunshade-db-platform`)

All database schema changes live exclusively in `sunshade-db-platform/supabase/migrations/`.

- `finger_fever.stage_records` — per-user best time (`>= 1500ms`), `peak_heat`, `near_miss_count`, compact `ghost_frames` JSONB (`<= 64KB`), unique `(user_id, stage_key)`.
- `finger_fever.daily_runs` — per-user best daily run keyed by `(user_id, challenge_date)`.
- Writes are blocked directly via RLS and occur strictly through SECURITY DEFINER RPCs:
  - `public.finger_fever_submit_run(...)`
  - `public.finger_fever_submit_daily_run(...)`
- Reads are exposed via:
  - `public.finger_fever_get_stage_leaderboard(p_stage_key, p_limit)`
  - `public.finger_fever_get_daily_leaderboard(p_challenge_date, p_limit)`
- Achievements sync through `hub.unlock_achievement` and `public.get_public_profile_achievements`.

## Security & Deployment

- Build pipeline (`npm run build`): `tsc` → `vite build` → `health:emit` (`dist/api/health`, `dist/version.json`) → `scripts/security-postbuild.mjs` (public `VITE_*` env audit, `dist/_headers` CSP generation, bundle secret scan).
- Hosting: Cloudflare Pages (`staging` → `fingerfever-stag.sunshade.icu`, `main` → `fingerfever.sunshade.icu`).
