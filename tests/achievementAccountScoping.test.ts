import { describe, it, expect, beforeEach, vi } from 'vitest';
import { BatchHttpSyncAdapter } from '@digitalcanopy/achievements';
import {
  hasHubAuthSession,
  resolveHubSessionUserId,
} from '../src/achievements/hubProfileSync';
import {
  ACHIEVEMENT_STORAGE_KEY_PREFIX,
  FireFingerGameController,
  resolveAchievementStorageKey,
} from '../src/controllers/game_controller';

function makeSyncSpy() {
  const calls: string[] = [];
  const adapter = new BatchHttpSyncAdapter({
    transport: async (batch) => {
      for (const unlock of batch) {
        calls.push(unlock.achievementId);
      }
      return { syncedIds: batch.map((u) => u.achievementId), failedIds: [] };
    },
    maxRetries: 0,
    baseDelayMs: 0,
    sleep: () => Promise.resolve(),
  });
  return { adapter, calls };
}

function clearStageOne(controller: FireFingerGameController) {
  controller.recordStageClear({
    stageId: 1,
    clearTimeMs: 13_000,
    scrapeCount: 0,
    overheatTrips: 0,
    ghostDeltaMs: -200,
    timestampMs: 1000,
  });
}

describe('achievement account scoping', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('derives distinct storage keys for anonymous and signed-in players', () => {
    expect(resolveAchievementStorageKey(null)).toBe(`${ACHIEVEMENT_STORAGE_KEY_PREFIX}:anon`);
    expect(resolveAchievementStorageKey(undefined)).toBe(`${ACHIEVEMENT_STORAGE_KEY_PREFIX}:anon`);
    expect(resolveAchievementStorageKey('')).toBe(`${ACHIEVEMENT_STORAGE_KEY_PREFIX}:anon`);
    expect(resolveAchievementStorageKey('user-1')).toBe(
      `${ACHIEVEMENT_STORAGE_KEY_PREFIX}:user:user-1`
    );
    expect(resolveAchievementStorageKey('user-2')).not.toBe(resolveAchievementStorageKey('user-1'));
  });

  it('anonymous default storage never syncs to the Hub even when a sync adapter is present', async () => {
    const { adapter, calls } = makeSyncSpy();
    const controller = new FireFingerGameController({ sync: adapter, autoFlush: false });
    await controller.init();

    clearStageOne(controller);
    await controller.achievementTracker.persistState();

    expect(controller.achievementTracker.getPendingSyncCount()).toBeGreaterThan(0);
    const flush = await controller.achievementTracker.flushSync();
    expect(flush.synced).toBe(0);
    expect(calls).toHaveLength(0);

    const anonRaw = localStorage.getItem(`${ACHIEVEMENT_STORAGE_KEY_PREFIX}:anon`);
    expect(anonRaw).not.toBeNull();
    const parsed = JSON.parse(anonRaw!);
    expect(parsed.pendingUnlocks.length).toBeGreaterThan(0);
    controller.dispose();
  });

  it('a signed-in account does not hydrate or sync anonymous pending unlocks', async () => {
    // Seed the anonymous bucket with an offline unlock
    const anonController = new FireFingerGameController({});
    await anonController.init();
    clearStageOne(anonController);
    await anonController.achievementTracker.persistState();
    expect(anonController.achievementTracker.getPendingSyncCount()).toBeGreaterThan(0);
    anonController.dispose();

    // A different Hub account signs in on the same browser
    const { adapter, calls } = makeSyncSpy();
    const userController = new FireFingerGameController({
      sync: adapter,
      autoFlush: false,
      userId: 'user-1',
    });
    await userController.init();

    expect(userController.achievementTracker.getPendingSyncCount()).toBe(0);
    const flush = await userController.achievementTracker.flushSync();
    expect(flush.synced).toBe(0);
    expect(calls).toHaveLength(0);
    userController.dispose();
  });

  it('signed-in players still sync their own unlocks to the Hub', async () => {
    const { adapter, calls } = makeSyncSpy();
    const controller = new FireFingerGameController({
      sync: adapter,
      autoFlush: false,
      userId: 'user-1',
    });
    await controller.init();

    clearStageOne(controller);
    const flush = await controller.achievementTracker.flushSync();
    expect(flush.synced).toBeGreaterThan(0);
    expect(calls.length).toBeGreaterThan(0);
    controller.dispose();
  });

  it('two different Hub accounts keep separate pending queues', async () => {
    const userA = new FireFingerGameController({ userId: 'user-a' });
    await userA.init();
    clearStageOne(userA);
    await userA.achievementTracker.persistState();
    userA.dispose();

    const userB = new FireFingerGameController({ userId: 'user-b' });
    await userB.init();
    expect(userB.achievementTracker.getPendingSyncCount()).toBe(0);
    expect(userB.achievementTracker.isUnlocked('fire_finger:first_burn')).toBe(false);
    userB.dispose();

    expect(localStorage.getItem(`${ACHIEVEMENT_STORAGE_KEY_PREFIX}:user:user-a`)).not.toBeNull();
    expect(localStorage.getItem(`${ACHIEVEMENT_STORAGE_KEY_PREFIX}:user:user-b`)).toBeNull();
  });
});

describe('hub auth session helpers', () => {
  it('detects auth-capable clients', () => {
    expect(hasHubAuthSession(null)).toBe(false);
    expect(hasHubAuthSession({ rpc: vi.fn() } as never)).toBe(false);
    expect(
      hasHubAuthSession({ rpc: vi.fn(), auth: { getSession: vi.fn() } } as never)
    ).toBe(true);
  });

  it('resolves the signed-in user id from the session', async () => {
    const client = {
      rpc: vi.fn(),
      auth: {
        getSession: async () => ({ data: { session: { user: { id: 'user-42' } } } }),
      },
    };
    expect(await resolveHubSessionUserId(client as never)).toBe('user-42');
    expect(await resolveHubSessionUserId(null)).toBeNull();
    expect(await resolveHubSessionUserId({ rpc: vi.fn() } as never)).toBeNull();
  });

  it('returns null for signed-out sessions', async () => {
    const client = {
      rpc: vi.fn(),
      auth: {
        getSession: async () => ({ data: { session: null } }),
      },
    };
    expect(await resolveHubSessionUserId(client as never)).toBeNull();
  });
});
