import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import { MemoryStorageAdapter, type AchievementUnlockEvent } from '@digitalcanopy/achievements';
import { FireFingerGameController } from '../src/controllers/game_controller';
import { AchievementToast } from '../src/components/AchievementToast';
import { FireFingerStage } from '../src/components/FireFingerStage';
import { FIRE_FINGER_STAGES } from '../src/stages';

function createMemoryLocalStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() { return store.size; },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => { store.delete(key); },
    setItem: (key: string, value: string) => { store.set(key, String(value)); },
  };
}

describe('Fire Finger Achievement Wiring', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryLocalStorage());
    vi.restoreAllMocks();
  });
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

  it('queues multiple unlocks from a single clear and displays each in order on dismiss', async () => {
    render(<FireFingerStage achievementStorage={new MemoryStorageAdapter()} />);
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

    // First toast shows First Burn with queued remaining unlocks
    const firstToast = await screen.findByTestId('achievement-toast');
    expect(firstToast).toHaveAttribute('data-achievement-id', 'fire_finger:first_burn');
    expect(screen.getByTestId('achievement-toast-queued')).toBeInTheDocument();

    // Dismissing advances to Speed Demon instead of dropping earlier badges
    fireEvent.click(screen.getByRole('button', { name: /dismiss/i }));
    expect(screen.getByTestId('achievement-toast')).toHaveAttribute(
      'data-achievement-id',
      'fire_finger:speed_demon'
    );
  });
});
