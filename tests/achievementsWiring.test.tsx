import { describe, it, expect, vi } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { MemoryStorageAdapter, type AchievementUnlockEvent } from '@digitalcanopy/achievements';
import { FireFingerGameController } from '../src/controllers/game_controller';
import { AchievementToast } from '../src/components/AchievementToast';

describe('Fire Finger Achievement Wiring', () => {
  it('unlocks fire_finger:first_burn on Stage 1 clear, shows toast, and deduplicates repeat clears', async () => {
    const unlocks: AchievementUnlockEvent[] = [];
    const controller = new FireFingerGameController({
      storage: new MemoryStorageAdapter(),
      onUnlock: (unlock) => unlocks.push(unlock),
    });
    await controller.init();

    const first = controller.recordStageClear({
      stageId: 1,
      clearTimeMs: 14_500,
      scrapeCount: 1,
      overheatTrips: 0,
      ghostDeltaMs: 500,
      timestampMs: 1000,
    });
    expect(first.map((u) => u.achievementId)).toEqual(['fire_finger:first_burn']);
    expect(unlocks).toHaveLength(1);

    render(<AchievementToast unlock={unlocks[0]} />);
    expect(screen.getByTestId('achievement-toast')).toHaveAttribute(
      'data-achievement-id',
      'fire_finger:first_burn'
    );
    expect(screen.getByText('First Burn')).toBeInTheDocument();

    // Duplicate Stage 1 clear must NOT re-trigger unlock banner
    const duplicate = controller.recordStageClear({
      stageId: 1,
      clearTimeMs: 14_200,
      scrapeCount: 0,
      overheatTrips: 0,
      ghostDeltaMs: 200,
      timestampMs: 2000,
    });
    expect(duplicate).toHaveLength(0);
    expect(unlocks).toHaveLength(1);
    controller.dispose();
  });

  it('evaluates exact boundaries for speed_demon, flawless_touch, ghost_buster, and ice_veins', async () => {
    const controller = new FireFingerGameController({
      storage: new MemoryStorageAdapter(),
    });
    await controller.init();

    // Negative boundary checks
    expect(
      controller.recordStageClear({
        stageId: 2,
        clearTimeMs: 12_000, // exactly 12s -> NOT under 12s
        scrapeCount: 0,
        overheatTrips: 0,
        ghostDeltaMs: -1000, // exactly 1.0s -> NOT > 1.0s
        timestampMs: 1000,
      })
    ).toHaveLength(0);

    expect(
      controller.recordStageClear({
        stageId: 3,
        clearTimeMs: 15_000,
        scrapeCount: 1, // scrape prevents flawless_touch
        overheatTrips: 0,
        ghostDeltaMs: 0,
        timestampMs: 2000,
      })
    ).toHaveLength(0);

    expect(
      controller.recordStageClear({
        stageId: 4,
        clearTimeMs: 15_000,
        scrapeCount: 0,
        overheatTrips: 1, // overheat prevents ice_veins
        ghostDeltaMs: 0,
        timestampMs: 3000,
      })
    ).toHaveLength(0);

    // Positive triggers
    const s3 = controller.recordStageClear({
      stageId: 3,
      clearTimeMs: 11_999,
      scrapeCount: 0,
      overheatTrips: 0,
      ghostDeltaMs: -1001,
      timestampMs: 4000,
    });
    expect(s3.map((u) => u.achievementId).sort()).toEqual([
      'fire_finger:flawless_touch',
      'fire_finger:ghost_buster',
      'fire_finger:speed_demon',
    ]);

    const s4 = controller.recordStageClear({
      stageId: 4,
      clearTimeMs: 14_800,
      scrapeCount: 0,
      overheatTrips: 0,
      ghostDeltaMs: -200,
      timestampMs: 5000,
    });
    expect(s4.map((u) => u.achievementId)).toEqual(['fire_finger:ice_veins']);

    // Dismiss handler smoke test
    const onDismiss = vi.fn();
    render(<AchievementToast unlock={s4[0]} onDismiss={onDismiss} />);
    await act(async () => {
      screen.getByRole('button', { name: /dismiss/i }).click();
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);

    controller.dispose();
  });
});
