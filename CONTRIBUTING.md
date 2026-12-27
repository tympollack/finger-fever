# Contributing to Finger Fever

Thank you for contributing to Finger Fever!

## Local Setup (Zero-Secret Sandbox)

```bash
npm ci
cp .env.example .env.local
npm run dev
```

You do **not** need Supabase credentials to run or test the game locally. To experiment with leaderboards offline, set `VITE_USE_MOCK_LEADERBOARD=true` in `.env.local` (production builds never seed fake data).

## Branching & Commit Convention

1. Branch off `staging`: `feat/<REF-ID>` or `fix/<REF-ID>`.
2. Target pull requests to `staging` (never commit directly to `main` or `staging`).
3. Sign off commits with DCO (`git commit -s`):
   ```
   feat(finger-fever): [TASK-REF-ID] concise summary
   ```

## Pre-Flight Verification Checklist

Before opening a PR or claiming a bounty, all three checks must pass with zero errors:

```bash
npm run typecheck
npm test
npm run build
```

## Bounty & Review Rules

- Keep engine modules (`src/engine/`, `src/ghost/`, `src/stages/`) pure TypeScript with zero React or DOM imports.
- Do not commit secrets, hardcoded absolute paths, or fake production data.
- All database migrations belong in `sunshade-db-platform/supabase/migrations/` (never in this repo).
- Address all automated review comments and CI failures before marking a PR ready for merge.
