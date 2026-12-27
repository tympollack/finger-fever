import type { SupabaseUnlockClient } from '@digitalcanopy/achievements';
import {
  decodeCompactJson,
  encodeCompactJson,
  type CompactGhostJson,
  type GhostRunPayload,
} from '../ghost';
import { isMockLeaderboardEnabled, mockLeaderboardAdapter } from './mockAdapter';

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  displayName: string;
  stageKey: string;
  bestTimeMs: number;
  peakHeat: number;
  nearMissCount: number;
  ghostPayload: GhostRunPayload | null;
  updatedAt: string;
  isSelf: boolean;
}

export interface SubmitRunParams {
  stageKey: string;
  isDaily?: boolean;
  challengeDate?: string;
  seed?: string;
  timeMs: number;
  peakHeat: number;
  nearMissCount: number;
  ghostPayload: GhostRunPayload;
}

export interface SubmitRunResponse {
  success: boolean;
  improved: boolean;
  bestTimeMs: number;
  rank: number;
  totalPlayers: number;
}

interface RawLeaderboardRow {
  rank: number;
  user_id: string;
  stage_key?: string;
  challenge_date?: string;
  seed?: string;
  best_time_ms: number;
  peak_heat: number;
  near_miss_count: number;
  ghost_frames: unknown;
  updated_at: string;
  is_self: boolean;
}

function parseGhostFrames(raw: unknown): GhostRunPayload | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const candidate = raw as Partial<CompactGhostJson>;
  if (candidate.v === 1 && Array.isArray(candidate.p)) {
    try {
      return decodeCompactJson(candidate as CompactGhostJson);
    } catch {
      return null;
    }
  }
  return null;
}

function toShortHandle(userId: string, isSelf: boolean): string {
  if (isSelf) return 'You';
  return `Runner ${userId.slice(0, 6).toUpperCase()}`;
}

function mapRow(row: RawLeaderboardRow, fallbackStageKey: string): LeaderboardEntry {
  const isSelf = Boolean(row.is_self);
  return {
    rank: Number(row.rank),
    userId: row.user_id,
    displayName: toShortHandle(row.user_id, isSelf),
    stageKey: row.stage_key ?? (row.challenge_date ? `daily:${row.challenge_date}` : fallbackStageKey),
    bestTimeMs: Number(row.best_time_ms),
    peakHeat: Number(row.peak_heat),
    nearMissCount: Number(row.near_miss_count ?? 0),
    ghostPayload: parseGhostFrames(row.ghost_frames),
    updatedAt: row.updated_at,
    isSelf,
  };
}

/**
 * Fetches leaderboard entries for a campaign stage or daily maze.
 * Zero fake data in production: returns `[]` when unconfigured unless
 * `VITE_USE_MOCK_LEADERBOARD=true` is explicitly enabled for offline sandboxes.
 */
export async function fetchStageLeaderboard(
  supabaseClient: SupabaseUnlockClient | null,
  stageKey: string,
  options: { isDaily?: boolean; challengeDate?: string; limit?: number } = {}
): Promise<LeaderboardEntry[]> {
  const limit = Math.min(100, Math.max(1, options.limit ?? 25));

  if (!supabaseClient) {
    if (isMockLeaderboardEnabled()) {
      return mockLeaderboardAdapter.getLeaderboard(stageKey, limit);
    }
    return [];
  }

  const caller =
    typeof supabaseClient.schema === 'function'
      ? supabaseClient.schema('public')
      : supabaseClient;

  const { data, error } = options.isDaily
    ? await caller.rpc('finger_fever_get_daily_leaderboard', {
        p_challenge_date: options.challengeDate ?? stageKey.replace(/^daily:/, ''),
        p_limit: limit,
      })
    : await caller.rpc('finger_fever_get_stage_leaderboard', {
        p_stage_key: stageKey,
        p_limit: limit,
      });

  if (error) {
    throw error;
  }

  if (!Array.isArray(data)) {
    return [];
  }

  return (data as RawLeaderboardRow[]).map((row) => mapRow(row, stageKey));
}

/**
 * Submits a completed run to the atomic best-run RPC (or explicit offline mock
 * adapter when enabled). Returns `null` when no backend is configured.
 */
export async function submitStageRunToBackend(
  supabaseClient: SupabaseUnlockClient | null,
  params: SubmitRunParams
): Promise<SubmitRunResponse | null> {
  if (params.timeMs < 1500) {
    return null;
  }

  const compactGhost = encodeCompactJson(params.ghostPayload);
  const clampedHeat = Math.min(1, Math.max(0, Number.isFinite(params.peakHeat) ? params.peakHeat : 0));

  if (!supabaseClient) {
    if (isMockLeaderboardEnabled()) {
      return mockLeaderboardAdapter.submitRun(params, compactGhost, clampedHeat);
    }
    return null;
  }

  const caller =
    typeof supabaseClient.schema === 'function'
      ? supabaseClient.schema('public')
      : supabaseClient;

  const { data, error } = params.isDaily
    ? await caller.rpc('finger_fever_submit_daily_run', {
        p_challenge_date: params.challengeDate ?? params.stageKey.replace(/^daily:/, ''),
        p_seed: params.seed ?? params.stageKey.replace(/^daily:/, ''),
        p_time_ms: Math.round(params.timeMs),
        p_peak_heat: clampedHeat,
        p_near_miss_count: Math.max(0, Math.round(params.nearMissCount)),
        p_ghost_frames: compactGhost,
      })
    : await caller.rpc('finger_fever_submit_run', {
        p_stage_key: params.stageKey,
        p_time_ms: Math.round(params.timeMs),
        p_peak_heat: clampedHeat,
        p_near_miss_count: Math.max(0, Math.round(params.nearMissCount)),
        p_ghost_frames: compactGhost,
      });

  if (error) {
    throw error;
  }

  const payload = data as Partial<{
    success: boolean;
    improved: boolean;
    best_time_ms: number;
    rank: number;
    total_players: number;
  }> | null;

  if (!payload || payload.success !== true) {
    return null;
  }

  return {
    success: true,
    improved: Boolean(payload.improved),
    bestTimeMs: Number(payload.best_time_ms ?? params.timeMs),
    rank: Number(payload.rank ?? 1),
    totalPlayers: Number(payload.total_players ?? 1),
  };
}
