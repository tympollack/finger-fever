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
  recordId?: string | null;
  bestTimeMs: number;
  rank: number;
  totalPlayers: number;
  verificationStatus?: 'verified' | 'flagged' | 'blocked';
  flagReason?: string | null;
  appliedThresholdMs?: number | null;
  enforcementMode?: string | null;
}

export interface FingerFeverPublicConfig {
  enforcement_mode: 'block' | 'flag' | 'disabled';
  stage_min_time_ms: Record<string, number>;
  max_velocity_px_per_sec: number;
  tutorial_version: number;
}

export interface FalseFlagReportPayload {
  app_id: 'finger_fever';
  run_id: string | null;
  stage_id: string;
  clear_time_ms: number;
  applied_threshold_ms: number | null;
  flag_reason: string | null;
  peak_heat: number;
  user_id: string | null;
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
  if (params.timeMs <= 0) {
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
    const errObj = error as { message?: string; details?: string };
    const message = String(errObj.message ?? '');
    if (message.includes('BELOW_STAGE_MIN_TIME')) {
      let appliedThresholdMs: number | null = null;
      if (errObj.details) {
        try {
          const parsed = JSON.parse(errObj.details) as { applied_threshold_ms?: number };
          if (typeof parsed.applied_threshold_ms === 'number') {
            appliedThresholdMs = parsed.applied_threshold_ms;
          }
        } catch {
          // Ignore malformed detail payload.
        }
      }
      return {
        success: false,
        improved: false,
        recordId: null,
        bestTimeMs: Math.round(params.timeMs),
        rank: 0,
        totalPlayers: 0,
        verificationStatus: 'blocked',
        flagReason: 'BELOW_STAGE_MIN_TIME',
        appliedThresholdMs,
        enforcementMode: 'block',
      };
    }
    throw error;
  }

  const payload = data as Partial<{
    success: boolean;
    improved: boolean;
    record_id: string | null;
    attempt_id: string | null;
    best_time_ms: number;
    rank: number | null;
    total_players: number;
    verification_status: 'verified' | 'flagged';
    flag_reason: string | null;
    applied_threshold_ms: number | null;
    enforcement_mode: string | null;
  }> | null;

  if (!payload || payload.success !== true) {
    return null;
  }

  return {
    success: true,
    improved: Boolean(payload.improved),
    recordId: payload.attempt_id ?? payload.record_id ?? null,
    bestTimeMs: Number(payload.best_time_ms ?? params.timeMs),
    rank: typeof payload.rank === 'number' ? payload.rank : 0,
    totalPlayers: Number(payload.total_players ?? 0),
    verificationStatus: payload.verification_status ?? 'verified',
    flagReason: payload.flag_reason ?? null,
    appliedThresholdMs:
      typeof payload.applied_threshold_ms === 'number' ? payload.applied_threshold_ms : null,
    enforcementMode: payload.enforcement_mode ?? null,
  };
}

/**
 * Fetches dynamic non-sensitive runtime config from `public.finger_fever_get_public_config()`.
 */
export async function fetchFingerFeverPublicConfig(
  supabaseClient: SupabaseUnlockClient | null
): Promise<FingerFeverPublicConfig | null> {
  if (!supabaseClient) return null;
  try {
    const caller =
      typeof supabaseClient.schema === 'function'
        ? supabaseClient.schema('public')
        : supabaseClient;
    const { data, error } = await caller.rpc('finger_fever_get_public_config', {});
    if (error || !data || typeof data !== 'object') {
      return null;
    }
    const raw = data as Partial<FingerFeverPublicConfig>;
    return {
      enforcement_mode:
        raw.enforcement_mode === 'block' ||
        raw.enforcement_mode === 'flag' ||
        raw.enforcement_mode === 'disabled'
          ? raw.enforcement_mode
          : 'flag',
      stage_min_time_ms:
        raw.stage_min_time_ms && typeof raw.stage_min_time_ms === 'object'
          ? raw.stage_min_time_ms
          : { S1: 1000, S2: 1500, DEFAULT: 1500 },
      max_velocity_px_per_sec: Number(raw.max_velocity_px_per_sec) || 4500,
      tutorial_version: Math.max(1, Number(raw.tutorial_version) || 1),
    };
  } catch {
    return null;
  }
}

/**
 * Dispatches a structured one-tap false-flag report to the review queue RPC
 * (`public.finger_fever_report_false_flag`) or optional configured bug-tracker endpoint.
 */
export async function reportFalseFlag(
  supabaseClient: SupabaseUnlockClient | null,
  payload: FalseFlagReportPayload
): Promise<{ success: boolean; reportId?: string }> {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  const endpoint = env?.VITE_BUG_TRACKER_ENDPOINT?.trim();

  if (endpoint) {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new Error(`False flag report failed (HTTP ${res.status})`);
    }
    const body = (await res.json().catch(() => ({}))) as { report_id?: string };
    return { success: true, reportId: body.report_id };
  }

  if (supabaseClient) {
    const caller =
      typeof supabaseClient.schema === 'function'
        ? supabaseClient.schema('public')
        : supabaseClient;
    const { data, error } = await caller.rpc('finger_fever_report_false_flag', {
      p_run_id: payload.run_id,
      p_stage_id: payload.stage_id,
      p_clear_time_ms: Math.round(payload.clear_time_ms),
      p_applied_threshold_ms: payload.applied_threshold_ms,
      p_flag_reason: payload.flag_reason,
      p_peak_heat: payload.peak_heat,
    });
    if (error) {
      throw error;
    }
    const resData = data as { report_id?: string } | null;
    return { success: true, reportId: resData?.report_id };
  }

  return { success: true };
}
