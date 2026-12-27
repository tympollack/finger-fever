import {
  BatchHttpSyncAdapter,
  createSupabaseUnlockTransport,
  type AchievementTracker,
  type SupabaseUnlockClient,
} from '@digitalcanopy/achievements';
import { createBrowserClient } from '@digitalcanopy/supabase/browser';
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

/**
 * Creates a canonical `@digitalcanopy/supabase/browser` client from Vite env vars
 * (`VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`). Returns `null` when unconfigured.
 */
export function createDefaultHubClientFromEnv(
  envOverride?: Record<string, string | undefined>
): SupabaseUnlockClient | null {
  const env =
    envOverride ?? (import.meta as { env?: Record<string, string | undefined> }).env;
  const baseUrl = env?.VITE_SUPABASE_URL?.trim();
  const anonKey = env?.VITE_SUPABASE_ANON_KEY?.trim();
  if (!baseUrl || !anonKey) {
    return null;
  }

  try {
    const client = createBrowserClient(baseUrl, anonKey);
    return client as unknown as SupabaseUnlockClient;
  } catch {
    return null;
  }
}

/**
 * Queries the Universal Hub Profile achievement surface via
 * `public.get_public_profile_achievements(p_user_id, p_featured_ids)`.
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

  const { data, error } = await caller.rpc('get_public_profile_achievements', {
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

interface SupabaseAuthLike {
  getSession?: () => Promise<{ data?: { session?: { user?: { id?: string } | null } | null } }>;
  getUser?: () => Promise<{ data?: { user?: { id?: string } | null } }>;
  onAuthStateChange?: (
    callback: (
      event: string,
      session: { user?: { id?: string } | null } | null
    ) => void
  ) => { data?: { subscription?: { unsubscribe?: () => void } } } | null;
}

export function hasHubAuthSession(client: SupabaseUnlockClient | null): boolean {
  const auth = (client as unknown as { auth?: SupabaseAuthLike } | null)?.auth;
  return Boolean(
    auth && (typeof auth.getSession === 'function' || typeof auth.getUser === 'function')
  );
}

export async function resolveHubSessionUserId(
  client: SupabaseUnlockClient | null
): Promise<string | null> {
  const auth = (client as unknown as { auth?: SupabaseAuthLike } | null)?.auth;
  if (!auth) {
    return null;
  }
  try {
    if (typeof auth.getSession === 'function') {
      const result = await auth.getSession();
      const id = result?.data?.session?.user?.id?.trim();
      return id || null;
    }
    if (typeof auth.getUser === 'function') {
      const result = await auth.getUser();
      const id = result?.data?.user?.id?.trim();
      return id || null;
    }
  } catch {
    return null;
  }
  return null;
}

export function subscribeHubAuthUserId(
  client: SupabaseUnlockClient | null,
  onChange: (userId: string | null) => void
): () => void {
  const auth = (client as unknown as { auth?: SupabaseAuthLike } | null)?.auth;
  if (!auth || typeof auth.onAuthStateChange !== 'function') {
    return () => {};
  }
  const res = auth.onAuthStateChange((_event, session) => {
    const id = session?.user?.id?.trim();
    onChange(id || null);
  });
  return () => {
    res?.data?.subscription?.unsubscribe?.();
  };
}
