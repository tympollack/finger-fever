import { describe, it, expect } from 'vitest';
import { FingerTrajectoryTracker } from '../src/engine';
import {
  FIRE_FINGER_STAGES,
  getActiveStageSegments,
  getHeatZoneAt,
  getOscillatorSegment,
  isLaserOpen,
  isPointInCircle,
  buildBaselineGhostFromStage,
} from '../src/stages';

describe('Fire Finger Stages 1-5 & Dynamic Hazards', () => {
  it('defines 5 normalized tracks with verified collision-free completion paths under 30s', () => {
    expect(FIRE_FINGER_STAGES).toHaveLength(5);

    for (const stage of FIRE_FINGER_STAGES) {
      const tracker = new FingerTrajectoryTracker({ fingerRadius: 6 });
      const waypoints = stage.verifiedPath;
      expect(waypoints.length).toBeGreaterThanOrEqual(2);

      const totalTimeMs = waypoints[waypoints.length - 1].tMs;
      expect(totalTimeMs).toBeLessThan(30_000);

      // Start inside start zone
      expect(isPointInCircle(waypoints[0], stage.start)).toBe(true);
      // Finish inside finish zone
      expect(isPointInCircle(waypoints[waypoints.length - 1], stage.finish)).toBe(true);

      tracker.beginTouch(waypoints[0].x, waypoints[0].y, 0);
      const hitCheckpoints = new Set<number>();

      // Simulate sub-tick movement at 20ms steps
      for (let i = 0; i < waypoints.length - 1; i++) {
        const a = waypoints[i];
        const b = waypoints[i + 1];
        const duration = b.tMs - a.tMs;
        const steps = Math.max(1, Math.ceil(duration / 20));

        for (let s = 1; s <= steps; s++) {
          const alpha = s / steps;
          const t = a.tMs + duration * alpha;
          const x = a.x + (b.x - a.x) * alpha;
          const y = a.y + (b.y - a.y) * alpha;

          const segments = getActiveStageSegments(stage, t);
          const zone = getHeatZoneAt(stage, { x, y });
          const collision = tracker.moveTouch(x, y, t, segments, zone);

          expect(
            collision,
            `Stage ${stage.id} collided with ${collision?.segment.id} at t=${t} (${x.toFixed(1)}, ${y.toFixed(1)})`
          ).toBeNull();

          stage.checkpoints.forEach((cp, idx) => {
            if (isPointInCircle({ x, y }, cp)) {
              hitCheckpoints.add(idx);
            }
          });
        }
      }

      expect(hitCheckpoints.size).toBe(stage.checkpoints.length);
      expect(tracker.getScrapeCount()).toBe(0);

      // Stage 4 verified path must decelerate and stay below overheat
      if (stage.id === 4) {
        expect(tracker.getOverheatTripCount()).toBe(0);
        expect(tracker.getHeat()).toBeLessThan(1);
      }

      // Baseline ghost trims to exact first entry into the finish circle
      const ghost = buildBaselineGhostFromStage(stage);
      expect(ghost.samples.length).toBeGreaterThan(20);
      expect(ghost.totalTimeMs).toBeLessThan(totalTimeMs);
      const lastSample = ghost.samples[ghost.samples.length - 1];
      expect(Math.hypot(lastSample.x - stage.finish.x, lastSample.y - stage.finish.y)).toBeLessThanOrEqual(
        stage.finish.radius + 0.5
      );
    }
  });

  it('cycles pulsing laser open/closed keyframes accurately', () => {
    const stage2 = FIRE_FINGER_STAGES[1];
    const laser = stage2.lasers[0];
    expect(isLaserOpen(laser, 500)).toBe(false);
    expect(isLaserOpen(laser, 2500)).toBe(true);
    expect(isLaserOpen(laser, 4500)).toBe(false);
    expect(isLaserOpen(laser, 6500)).toBe(true);
  });

  it('moves oscillator walls smoothly over time', () => {
    const stage3 = FIRE_FINGER_STAGES[2];
    const osc = stage3.oscillators[0];
    const segA = getOscillatorSegment(osc, 0);
    const segB = getOscillatorSegment(osc, 2000);
    expect(segB.y1).not.toBeCloseTo(segA.y1);
    expect(Math.abs(segB.y1 - segA.y1)).toBeCloseTo(240, 1);
  });
});
