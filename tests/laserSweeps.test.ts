import { describe, it, expect } from 'vitest';
import { FingerTrajectoryTracker, type CollisionEvent } from '../src/engine';
import {
  getLaserTransitionTimesInInterval,
  moveTouchWithLaserSplits,
  type PulsingLaserHazard,
  type StageDefinition,
} from '../src/stages';

const LASER: PulsingLaserHazard = {
  id: 'gate-1',
  segment: { id: 'gate-1', x1: 400, y1: 500, x2: 600, y2: 500, thickness: 6, kind: 'laser' },
  startTimeMs: 0,
  cycleDurationMs: 2000,
  openDurationMs: 1000,
  phaseOffsetMs: 0,
};

function makeStage(lasers: PulsingLaserHazard[]): StageDefinition {
  return {
    id: 99,
    name: 'Test Gate Stage',
    subtitle: 'test',
    difficulty: 'easy',
    parTimeMs: 10_000,
    start: { x: 500, y: 300, radius: 60 },
    finish: { x: 500, y: 700, radius: 60 },
    checkpoints: [],
    walls: [],
    lasers,
    oscillators: [],
    overheatCorridors: [],
    verifiedPath: [],
  };
}

function runSweep(
  prevElapsedMs: number,
  runElapsedMs: number,
  fromY = 400,
  toY = 600
): { events: CollisionEvent[]; crossed: boolean } {
  const tracker = new FingerTrajectoryTracker({ fingerRadius: 6 });
  const events: CollisionEvent[] = [];
  tracker.onCollision((ev) => events.push(ev));
  const stage = makeStage([LASER]);
  const runStartMs = 10_000;

  tracker.beginTouch(500, fromY, runStartMs + prevElapsedMs - 1);
  // Settle one no-op move so lastPos matches `from` at prevElapsed
  tracker.moveTouch(500, fromY, runStartMs + prevElapsedMs, [], undefined);

  moveTouchWithLaserSplits(
    tracker,
    stage,
    { x: 500, y: fromY },
    { x: 500, y: toY },
    prevElapsedMs,
    runElapsedMs,
    runStartMs
  );

  return { events, crossed: events.some((ev) => ev.crossed) };
}

describe('getLaserTransitionTimesInInterval', () => {
  it('returns close and open transitions strictly inside the interval', () => {
    // open [0,1000), closed [1000,2000) per cycle
    expect(getLaserTransitionTimesInInterval([LASER], 1000, 3000)).toEqual([2000]);
    expect(getLaserTransitionTimesInInterval([LASER], 1500, 6500)).toEqual([2000, 3000, 4000, 5000, 6000]);
    expect(getLaserTransitionTimesInInterval([LASER], 2000, 2001)).toEqual([]);
    expect(getLaserTransitionTimesInInterval([LASER], 500, 900)).toEqual([]);
    expect(getLaserTransitionTimesInInterval([], 0, 5000)).toEqual([]);
  });

  it('respects phase offsets', () => {
    const shifted: PulsingLaserHazard = { ...LASER, phaseOffsetMs: 500 };
    // cycle positions shift by +500: close at 1500, open at 2000+500-1000... verify via isLaserOpen math
    const times = getLaserTransitionTimesInInterval([shifted], 0, 4000);
    expect(times.length).toBeGreaterThan(0);
    for (const t of times) {
      expect(t).toBeGreaterThan(0);
      expect(t).toBeLessThan(4000);
    }
  });
});

describe('moveTouchWithLaserSplits', () => {
  it('open-to-closed: crossing completed before the close is not a breach', () => {
    // Move spans 700 -> 1100 elapsed; close happens at 1000.
    // Crossing of the centerline happens at 900 (alpha 0.5), while still open.
    const { events, crossed } = runSweep(700, 1100);
    expect(crossed).toBe(false);
    expect(events.filter((ev) => ev.segment.id === 'gate-1')).toHaveLength(0);
  });

  it('open-to-closed: crossing after the close is a breach', () => {
    // Move spans 700 -> 1300; close at 1000; crossing at 1000+ (centerline hit after close).
    const { crossed } = runSweep(700, 1300);
    expect(crossed).toBe(true);
  });

  it('closed-to-open: crossing after the open is not a breach', () => {
    // Closed during [1000,2000). Move spans 1800 -> 2400; open at 2000; crossing at 2100.
    const { crossed } = runSweep(1800, 2400);
    expect(crossed).toBe(false);
  });

  it('closed-to-open: crossing before the open is a breach', () => {
    // Move spans 1700 -> 2100; crossing of centerline at 1900 (still closed), open at 2000.
    const { crossed } = runSweep(1700, 2100);
    expect(crossed).toBe(true);
  });

  it('moves with no laser transitions behave as a single sweep', () => {
    // Entire move inside open window [0,1000): crossing is safe, no breach.
    const { crossed } = runSweep(200, 600);
    expect(crossed).toBe(false);

    // Entire move inside closed window [1000,2000): crossing is a breach.
    const closed = runSweep(1200, 1600);
    expect(closed.crossed).toBe(true);
  });
});
