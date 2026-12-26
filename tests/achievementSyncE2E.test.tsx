import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import {
  LocalStorageAdapter,
  MemoryStorageAdapter,
  type StorageLike,
  type SupabaseUnlockClient,
} from '@digitalcanopy/achievements';
import { FIRE_FINGER_ACHIEVEMENTS } from '../src/achievements/fireFingerAchievements';
import {
  attachOnlineFlushListener,
  createFireFingerSyncAdapter,
  fetchHubProfileBadges,
  type HubProfileBadge,
} from '../src/achievements/hubProfileSync';
import { HubProfileBadges } from '../src/components/HubProfileBadges';
import { FireFingerStage } from '../src/components/FireFingerStage';
import { FireFingerGameController } from '../src/controllers/game_controller';
import { FIRE_FINGER_STAGES } from '../src/stages';

function createFakeStorage(): StorageLike {
  const store = new Map<string, string>();
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };
}

function createMockSupabasePlatform(initialOnline: boolean) {
  let online = initialOnline;
  const catalog = new Map(FIRE_FINGER_ACHIEVEMENTS.map((def) => [def.id, def]));
  const unlocksByUser = new Map<string, Map<string, { context: Record<string, unknown>; unlockedAt: string }>>();
  const rpcLog: Array<{ schema: string; fn: string; args?: Record<string, unknown> }> = [];
  const activeUserId = 'user-e2e-001';

  const makeCaller = (schemaName: string) => ({
    rpc: async (fn: string, args?: Record<string, unknown>) => {
      rpcLog.push({ schema: schemaName, fn, args });
      if (!online) {
        return { data: null, error: new Error('Network offline') };
      }

      if (schemaName === 'hub' && fn === 'unlock_achievement') {
        const key = String(args?.p_achievement_id ?? '');
        const ctx = (args?.p_context as Record<string, unknown>) ?? {};
        const def = catalog.get(key);
        if (!def) {
          return { data: null, error: { code: '22023', message: `Unknown achievement: ${key}` } };
        }
        let userMap = unlocksByUser.get(activeUserId);
        if (!userMap) {
          userMap = new Map();
          unlocksByUser.set(activeUserId, userMap);
        }
        const newlyUnlocked = !userMap.has(key);
        if (newlyUnlocked) {
          userMap.set(key, { context: ctx, unlockedAt: '2026-12-25T17:00:00.000Z' });
        }
        return {
          data: {
            success: true,
            newly_unlocked: newlyUnlocked,
            achievement: {
              achievement_key: def.id,
              app_id: def.appId,
              name: def.name,
              description: def.description,
              points: def.points,
              icon: def.iconAsset ?? null,
              metadata: def.metadata ?? {},
            },
          },
          error: null,
        };
      }

      if (schemaName === 'public' && fn === 'get_public_featured_achievements') {
        const userId = String(args?.p_user_id ?? '');
        const requested = Array.isArray(args?.p_featured_ids)
          ? (args.p_featured_ids as string[])
          : [];
        const userMap = unlocksByUser.get(userId);
        const rows: HubProfileBadge[] = [];
        for (const key of requested) {
          const def = catalog.get(key);
          const record = userMap?.get(key);
          if (def && record) {
            rows.push({
              key: def.id,
              name: def.name,
              description: def.description,
              appId: def.appId,
              points: def.points,
              icon: def.iconAsset ?? null,
              unlockedAt: record.unlockedAt,
              featured: true,
            });
          }
        }
        return { data: rows, error: null };
      }

      return { data: null, error: new Error(`Unexpected RPC ${schemaName}.${fn}`) };
    },
  });

  const client: SupabaseUnlockClient = {
    schema: (name: string) => makeCaller(name),
    rpc: (fn, args) => makeCaller('public').rpc(fn, args),
  };

  return {
    client,
    rpcLog,
    activeUserId,
    setOnline: (value: boolean) => {
      online = value;
    },
    getUnlockedCount: (userId: string) => unlocksByUser.get(userId)?.size ?? 0,
  };
}

describe('End-to-End Unlock Sync & Hub Profile Surface', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('queues unlocks offline, persists across reload, flushes to hub.unlock_achievement, and renders Hub Profile badges', async () => {
    const fakeStorage = createFakeStorage();
    const platform = createMockSupabasePlatform(false);

    const makeController = () =>
      new FireFingerGameController({
        storage: new LocalStorageAdapter({
          storage: fakeStorage,
          storageKey: 'ff:e2e:achievements',
        }),
        sync: createFireFingerSyncAdapter(platform.client, {
          maxRetries: 1,
          baseDelayMs: 0,
        }),
      });

    // 1. Offline session: earn Stage 1 (First Burn: 50) + Stage 3 flawless/speed/ghost (150 + 100 + 150)
    const offlineController = makeController();
    await offlineController.init();

    offlineController.recordStageClear({
      stageId: 1,
      clearTimeMs: 13_000,
      scrapeCount: 0,
      overheatTrips: 0,
      ghostDeltaMs: -200,
      timestampMs: 1000,
    });
    offlineController.recordStageClear({
      stageId: 3,
      clearTimeMs: 10_500,
      scrapeCount: 0,
      overheatTrips: 0,
      ghostDeltaMs: -1_500,
      timestampMs: 2000,
    });

    expect(offlineController.achievementTracker.getPendingSyncCount()).toBe(4);
    const offlineFlush = await offlineController.achievementTracker.flushSync();
    expect(offlineFlush.synced).toBe(0);
    expect(offlineFlush.remaining).toBe(4);
    expect(platform.getUnlockedCount(platform.activeUserId)).toBe(0);
    offlineController.dispose();

    // 2. Re-instantiate fresh controller from persisted localStorage and restore network
    const onlineController = makeController();
    await onlineController.init();
    expect(onlineController.achievementTracker.getPendingSyncCount()).toBe(4);

    const detachOnline = attachOnlineFlushListener(onlineController.achievementTracker);
    platform.setOnline(true);

    const flushResult = await onlineController.achievementTracker.flushSync();
    expect(flushResult.synced).toBe(4);
    expect(flushResult.remaining).toBe(0);
    expect(platform.getUnlockedCount(platform.activeUserId)).toBe(4);

    // Verify exact hub.unlock_achievement RPC calls (2 offline attempts + 1 online sync per ID)
    const unlockCalls = platform.rpcLog.filter(
      (call) => call.schema === 'hub' && call.fn === 'unlock_achievement'
    );
    expect(unlockCalls).toHaveLength(12);
    const uniqueUnlockIds = Array.from(
      new Set(unlockCalls.map((c) => c.args?.p_achievement_id))
    ).sort();
    expect(uniqueUnlockIds).toEqual([
      'fire_finger:first_burn',
      'fire_finger:flawless_touch',
      'fire_finger:ghost_buster',
      'fire_finger:speed_demon',
    ]);

    // Idempotency check: replaying already-unlocked ID succeeds with newly_unlocked: false
    const replay = await platform.client.schema!('hub').rpc('unlock_achievement', {
      p_achievement_id: 'fire_finger:first_burn',
      p_context: { stageId: 1 },
    });
    expect(replay.error).toBeNull();
    expect((replay.data as { newly_unlocked: boolean }).newly_unlocked).toBe(false);

    // 3. Query Hub Profile endpoint and render badges with metadata and summed points
    const profile = await fetchHubProfileBadges(platform.client, platform.activeUserId);
    expect(profile.badges).toHaveLength(4);
    expect(profile.totalPoints).toBe(450);

    render(<HubProfileBadges badges={profile.badges} totalPoints={profile.totalPoints} />);
    expect(screen.getByTestId('hub-profile-total-points')).toHaveTextContent('450 pts');
    for (const key of [
      'fire_finger:first_burn',
      'fire_finger:speed_demon',
      'fire_finger:flawless_touch',
      'fire_finger:ghost_buster',
    ]) {
      const badgeEl = screen.getByTestId(`hub-badge-${key}`);
      expect(badgeEl).toHaveAttribute('data-app-id', 'fire_finger');
    }
    expect(screen.getByText('First Burn')).toBeInTheDocument();
    expect(screen.getByText('Speed Demon')).toBeInTheDocument();
    expect(screen.getByText('Flawless Touch')).toBeInTheDocument();
    expect(screen.getByText('Ghost Buster')).toBeInTheDocument();

    detachOnline();
    onlineController.dispose();
  });

  it('renders an honest empty state when no achievements are unlocked', () => {
    render(<HubProfileBadges badges={[]} />);
    expect(screen.getByTestId('hub-profile-total-points')).toHaveTextContent('0 pts');
    expect(screen.getByTestId('hub-profile-empty')).toBeInTheDocument();
  });

  it('wires FireFingerStage directly to Hub sync and flushes queued unlocks on browser online event', async () => {
    const platform = createMockSupabasePlatform(false);
    const storage = new MemoryStorageAdapter();

    render(
      <FireFingerStage
        supabaseClient={platform.client}
        achievementStorage={storage}
      />
    );
    const svg = screen.getByTestId('fire-finger-svg') as unknown as SVGSVGElement;
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 1000,
      bottom: 1000,
      width: 1000,
      height: 1000,
      toJSON: () => {},
    });

    const path = FIRE_FINGER_STAGES[0].verifiedPath;
    fireEvent.pointerDown(svg, { pointerId: 1, clientX: path[0].x, clientY: path[0].y });
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i];
      const b = path[i + 1];
      for (let s = 1; s <= 6; s++) {
        const alpha = s / 6;
        fireEvent.pointerMove(svg, {
          pointerId: 1,
          clientX: a.x + (b.x - a.x) * alpha,
          clientY: a.y + (b.y - a.y) * alpha,
        });
      }
    }

    // Wait briefly to confirm offline clear does not sync remotely yet
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(platform.getUnlockedCount(platform.activeUserId)).toBe(0);

    // Browser reconnect event automatically flushes queued unlocks to Hub RPC
    platform.setOnline(true);
    window.dispatchEvent(new Event('online'));

    await waitFor(() => {
      expect(platform.getUnlockedCount(platform.activeUserId)).toBeGreaterThanOrEqual(2);
    });
  });
});
