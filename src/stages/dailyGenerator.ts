import { buildCorridorStage } from './campaignStages';
import type { StageDefinition } from './types';

export const DAILY_STAGE_ID = 9001;

/**
 * Mulberry32 deterministic 32-bit PRNG.
 */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * FNV-1a 32-bit string hash for converting date seeds into PRNG seeds.
 */
function hashSeed(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Returns the canonical UTC date key (`YYYY-MM-DD`) used for daily mazes.
 */
export function getTodayChallengeDateKey(date: Date = new Date()): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Generates a deterministic, guaranteed-solvable Daily Challenge maze for a
 * given UTC date key (`YYYY-MM-DD`) or arbitrary seed string.
 */
export function generateDailyStage(
  dateKey: string = getTodayChallengeDateKey()
): StageDefinition {
  const cleanSeed = dateKey.trim() || getTodayChallengeDateKey();
  const rand = mulberry32(hashSeed(`finger_fever:daily:${cleanSeed}`));

  const bands: 3 | 4 = rand() < 0.5 ? 3 : 4;
  const gapWidth = 220 + Math.floor(rand() * 55); // 220..274
  const withLasers = rand() < 0.7;
  const withOscillators = rand() < 0.65;
  const withHeat = rand() < 0.75 || (!withLasers && !withOscillators);
  const heatSafeVel = 165 + Math.floor(rand() * 35); // 165..199
  const heatMult = Number((1.5 + rand() * 0.4).toFixed(2));
  const cycleMs = 3600 + Math.floor(rand() * 600);
  const openMs = Math.round(cycleMs * 0.62);
  const oscPeriodMs = 3600 + Math.floor(rand() * 800);

  const difficulty: StageDefinition['difficulty'] =
    withLasers && withOscillators && withHeat
      ? 'expert'
      : (withLasers && withHeat) || (withOscillators && withHeat)
        ? 'hard'
        : 'medium';

  const stage = buildCorridorStage({
    id: DAILY_STAGE_ID,
    name: `Daily Maze · ${cleanSeed}`,
    subtitle: `Seeded Challenge (${bands} lanes)`,
    difficulty,
    parTimeMs: bands === 4 ? 26000 : 22000,
    bands,
    gapWidth,
    withLasers,
    withOscillators,
    withHeat,
    heatSafeVel,
    heatMult,
    cycleMs,
    openMs,
    oscPeriodMs,
  });

  return {
    ...stage,
    stageKey: `daily:${cleanSeed}`,
    isDaily: true,
    seed: cleanSeed,
  };
}

/**
 * Resolves the canonical backend `stage_key` for any stage or daily maze.
 */
export function getStageKey(stage: StageDefinition): string {
  return stage.stageKey ?? `stage_${stage.id}`;
}
