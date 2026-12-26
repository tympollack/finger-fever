import {
  BatchHttpSyncAdapter,
  createSupabaseUnlockTransport,
  type AchievementTracker,
  type SupabaseUnlockClient,
} from '@digitalcanopy/achievements';
import { FIRE_FINGER_ACHIEVEMENTS } from './fireFingerAchievements';

export interface HubProfileBadge {
  key: string;
  name: string;
  description: string;
  appId: string;
  points: number;
  icon: string | null;
  unlockedAt: string;
  featured: boolean;
}

export interface HubProfileBadgesResult {
  badges: HubProfileBadge[];
  totalPoints: number;
}

export interface CreateFireFingerSyncOptions {
  maxBatchSize?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Builds an offline-first batched sync adapter targeting the Supabase RPC
 * `hub.unlock_achievement(p_achievement_id, p_context)`.
 */
export function createFireFingerSyncAdapter(
  supabaseClient: SupabaseUnlockClient,
  options: CreateFireFingerSyncOptions = {}
): BatchHttpSyncAdapter {
  return new BatchHttpSyncAdapter({
    transport: createSupabaseUnlockTransport(supabaseClient, {
      schema: 'hub',
      rpcName: 'unlock_achievement',
    }),
    maxBatchSize: options.maxBatchSize ?? 25,
    maxRetries: options.maxRetries ?? 2,
    baseDelayMs: options.baseDelayMs ?? 100,
    sleep: options.sleep,
  });
}

function resolveAccessToken(anonKey: string): string {
  try {
    if (typeof localStorage === 'undefined' || typeof localStorage.getItem !== 'function') {
      return anonKey;
    }
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && /^sb-.*-auth-token$/.test(key)) {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw) as { access_token?: string };
        if (typeof parsed.access_token === 'string' && parsed.access_token.length > 0) {
          return parsed.access_token;
        }
      }
    }
  } catch {
    // Fall back to anon key if storage is restricted or unparsable.
  }
  return anonKey;
}

/**
 * Builds a minimal authenticated PostgREST RPC client from Vite env vars
 * (`VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`) without adding an extra
 * runtime SDK dependency. Returns `null` when unconfigured.
 */
export function createDefaultHubClientFromEnv(): SupabaseUnlockClient | null {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  const baseUrl = env?.VITE_SUPABASE_URL?.trim();
  const anonKey = env?.VITE_SUPABASE_ANON_KEY?.trim();
  if (!baseUrl || !anonKey || typeof fetch !== 'function') {
    return null;
  }

  const normalizedUrl = baseUrl.replace(/\/+$/, '');

  const makeCaller = (schemaName: string) => ({
    rpc: async (fn: string, args?: Record<string, unknown>) => {
      try {
        const token = resolveAccessToken(anonKey);
        const res = await fetch(`${normalizedUrl}/rest/v1/rpc/${fn}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: anonKey,
            Authorization: `Bearer ${token}`,
            'Accept-Profile': schemaName,
            'Content-Profile': schemaName,
          },
          body: JSON.stringify(args ?? {}),
        });
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          return {
            data: null,
            error: new Error(`Hub RPC ${schemaName}.${fn} failed (${res.status}): ${text}`),
          };
        }
        const data: unknown = await res.json().catch(() => null);
        return { data, error: null };
      } catch (err) {
        return { data: null, error: err };
      }
    },
  });

  return {
    schema: (name: string) => makeCaller(name),
    rpc: (fn, args) => makeCaller('public').rpc(fn, args),
  };
}

/**
 * Queries the Universal Hub Profile achievement surface via
 * `public.get_public_featured_achievements(p_user_id, p_featured_ids)`.
 */
export async function fetchHubProfileBadges(
  supabaseClient: SupabaseUnlockClient,
  userId: string,
  achievementKeys: readonly string[] = FIRE_FINGER_ACHIEVEMENTS.map((a) => a.id)
): Promise<HubProfileBadgesResult> {
  const caller =
    typeof supabaseClient.schema === 'function'
      ? supabaseClient.schema('public')
      : supabaseClient;

  const { data, error } = await caller.rpc('get_public_featured_achievements', {
    p_user_id: userId,
    p_featured_ids: achievementKeys.slice(),
  });

  if (error) {
    throw error;
  }

  const badges = Array.isArray(data) ? (data as HubProfileBadge[]) : [];
  const totalPoints = badges.reduce(
    (sum, badge) => sum + (Number.isFinite(badge.points) ? badge.points : 0),
    0
  );

  return { badges, totalPoints };
}

/**
 * Subscribes to browser `online` events to automatically flush queued offline unlocks.
 */
export function attachOnlineFlushListener(tracker: AchievementTracker): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => {};
  }
  const onOnline = () => {
    void tracker.flushSync();
  };
  window.addEventListener('online', onOnline);
  return () => {
    window.removeEventListener('online', onOnline);
  };
}
