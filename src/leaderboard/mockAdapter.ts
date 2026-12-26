import { decodeCompactJson, type CompactGhostJson } from '../ghost';
import type { LeaderboardEntry, SubmitRunParams, SubmitRunResponse } from './leaderboardService';

const MOCK_STORAGE_PREFIX = 'fire_finger:mock_leaderboard:';

interface StoredMockEntry {
  userId: string;
  displayName: string;
  stageKey: string;
  bestTimeMs: number;
  peakHeat: number;
  nearMissCount: number;
  compactGhost: CompactGhostJson | null;
  updatedAt: string;
  isSelf: boolean;
}

/**
 * Explicit opt-in gate for offline zero-secret sandbox leaderboards.
 * Never activates automatically in production.
 */
export function isMockLeaderboardEnabled(
  envOverride?: Record<string, string | undefined>
): boolean {
  const env =
    envOverride ?? (import.meta as { env?: Record<string, string | undefined> }).env;
  return env?.VITE_USE_MOCK_LEADERBOARD === 'true';
}

function getStorage(): Storage | null {
  try {
    if (
      typeof localStorage !== 'undefined' &&
      localStorage !== null &&
      typeof localStorage.getItem === 'function' &&
      typeof localStorage.setItem === 'function'
    ) {
      return localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function readRaw(stageKey: string): StoredMockEntry[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(`${MOCK_STORAGE_PREFIX}${stageKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredMockEntry[]) : [];
  } catch {
    return [];
  }
}

function writeRaw(stageKey: string, entries: StoredMockEntry[]): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(`${MOCK_STORAGE_PREFIX}${stageKey}`, JSON.stringify(entries));
  } catch {
    // Ignore storage quota errors in sandbox mode.
  }
}

/**
 * Local-only offline sandbox adapter for contributors testing leaderboards &
 * rival ghost selection without Supabase credentials.
 */
export const mockLeaderboardAdapter = {
  getLeaderboard(stageKey: string, limit = 25): LeaderboardEntry[] {
    const entries = readRaw(stageKey)
      .slice()
      .sort((a, b) => a.bestTimeMs - b.bestTimeMs || a.updatedAt.localeCompare(b.updatedAt))
      .slice(0, limit);

    return entries.map((entry, idx) => ({
      rank: idx + 1,
      userId: entry.userId,
      displayName: entry.displayName,
      stageKey: entry.stageKey,
      bestTimeMs: entry.bestTimeMs,
      peakHeat: entry.peakHeat,
      nearMissCount: entry.nearMissCount,
      ghostPayload: entry.compactGhost ? decodeCompactJson(entry.compactGhost) : null,
      updatedAt: entry.updatedAt,
      isSelf: entry.isSelf,
    }));
  },

  submitRun(
    params: SubmitRunParams,
    compactGhost: CompactGhostJson,
    peakHeat: number
  ): SubmitRunResponse {
    const entries = readRaw(params.stageKey);
    const existingIdx = entries.findIndex((e) => e.isSelf);
    let improved = false;
    const roundedTime = Math.round(params.timeMs);

    if (existingIdx === -1) {
      improved = true;
      entries.push({
        userId: 'sandbox-local-player',
        displayName: 'You (Sandbox)',
        stageKey: params.stageKey,
        bestTimeMs: roundedTime,
        peakHeat,
        nearMissCount: Math.max(0, Math.round(params.nearMissCount)),
        compactGhost,
        updatedAt: new Date().toISOString(),
        isSelf: true,
      });
    } else if (roundedTime < entries[existingIdx].bestTimeMs) {
      improved = true;
      entries[existingIdx] = {
        ...entries[existingIdx],
        bestTimeMs: roundedTime,
        peakHeat,
        nearMissCount: Math.max(0, Math.round(params.nearMissCount)),
        compactGhost,
        updatedAt: new Date().toISOString(),
      };
    }

    writeRaw(params.stageKey, entries);
    const sorted = entries.slice().sort((a, b) => a.bestTimeMs - b.bestTimeMs);
    const rank = sorted.findIndex((e) => e.isSelf) + 1;
    const best = sorted.find((e) => e.isSelf)?.bestTimeMs ?? roundedTime;

    return {
      success: true,
      improved,
      bestTimeMs: best,
      rank: Math.max(1, rank),
      totalPlayers: sorted.length,
    };
  },

  clear(stageKey?: string): void {
    const storage = getStorage();
    if (!storage) return;
    if (stageKey) {
      storage.removeItem(`${MOCK_STORAGE_PREFIX}${stageKey}`);
    }
  },
};
