#!/usr/bin/env node
/**
 * Generates a deterministic offline mock leaderboard JSON fixture for
 * contributor sandbox testing without Supabase credentials.
 *
 * Usage:
 *   node scripts/seed-mock.mjs [outPath]
 */
import fs from 'node:fs';
import path from 'node:path';

const outPath = path.resolve(
  process.cwd(),
  process.argv[2] ?? 'tmp/mock-leaderboard-seed.json'
);

const stages = ['stage_1', 'stage_2', 'stage_3', 'stage_4', 'stage_5'];
const seedData = {};

for (let i = 0; i < stages.length; i++) {
  const stageKey = stages[i];
  const baseMs = 9000 + i * 2200;
  seedData[stageKey] = [
    {
      rank: 1,
      userId: `seed-runner-${i + 1}-a`,
      displayName: 'Sandbox Ace',
      stageKey,
      bestTimeMs: baseMs,
      peakHeat: 0.62,
      nearMissCount: 4,
      updatedAt: '2026-12-26T00:00:00.000Z',
    },
    {
      rank: 2,
      userId: `seed-runner-${i + 1}-b`,
      displayName: 'Sandbox Pacer',
      stageKey,
      bestTimeMs: baseMs + 1450,
      peakHeat: 0.48,
      nearMissCount: 2,
      updatedAt: '2026-12-26T00:05:00.000Z',
    },
  ];
}

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, `${JSON.stringify(seedData, null, 2)}\n`, 'utf8');
console.log(`[seed-mock] Wrote ${outPath} (${stages.length} stages)`);
