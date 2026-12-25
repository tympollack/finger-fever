import { describe, it, expect, vi } from 'vitest';
import {
  FingerTrajectoryTracker,
  pointToSegmentDistance,
  segmentSegmentIntersection,
  sweptCircleVsSegment,
  findEarliestCollision,
  type Segment2D,
} from '../src/engine';

describe('2D CCD & FingerTrajectoryTracker', () => {
  it('computes point-to-segment distance and segment intersections accurately', () => {
    const seg: Segment2D = { id: 'w1', x1: 100, y1: 100, x2: 100, y2: 300, thickness: 2 };
    expect(pointToSegmentDistance({ x: 110, y: 200 }, seg).distance).toBeCloseTo(10);
    expect(pointToSegmentDistance({ x: 100, y: 50 }, seg).distance).toBeCloseTo(50);

    const hit = segmentSegmentIntersection(
      { x: 50, y: 200 },
      { x: 150, y: 200 },
      { x: 100, y: 100 },
      { x: 100, y: 300 }
    );
    expect(hit).not.toBeNull();
    expect(hit!.t).toBeCloseTo(0.5);
    expect(hit!.point.x).toBeCloseTo(100);
    expect(hit!.point.y).toBeCloseTo(200);
  });

  it('triggers collision 100% of the time across thin 2px walls at 1,000+ px/sec', () => {
    const thinWall: Segment2D = {
      id: 'thin-wall',
      x1: 500,
      y1: 100,
      x2: 500,
      y2: 900,
      thickness: 2,
      kind: 'wall',
    };

    const tracker = new FingerTrajectoryTracker({ fingerRadius: 4 });
    const onCollision = vi.fn();
    tracker.onCollision(onCollision);

    // 100 sweeps across varied angles, speeds (1,000 to 5,000 px/sec), and lag spikes
    for (let i = 0; i < 100; i++) {
      tracker.reset();
      const yStart = 200 + (i % 50) * 10;
      const yEnd = yStart + (i - 50) * 2;
      const dtMs = i % 2 === 0 ? 100 : 200; // 100ms - 200ms frame lag spike
      const distance = 200 + (i % 10) * 40;
      const xStart = 500 - distance * 0.5;
      const xEnd = 500 + distance * 0.5;

      tracker.beginTouch(xStart, yStart, 0);
      const hit = tracker.moveTouch(xEnd, yEnd, dtMs, [thinWall]);
      expect(hit).not.toBeNull();
      expect(hit?.segment.id).toBe('thin-wall');
      expect(hit?.hitPoint.x).toBeCloseTo(500, 1);
    }

    expect(onCollision).toHaveBeenCalledTimes(100);
  });

  it('detects earliest collision among multiple segments', () => {
    const wallNear: Segment2D = { id: 'near', x1: 200, y1: 0, x2: 200, y2: 500, thickness: 2 };
    const wallFar: Segment2D = { id: 'far', x1: 400, y1: 0, x2: 400, y2: 500, thickness: 2 };

    const hit = findEarliestCollision({ x: 100, y: 200 }, { x: 500, y: 200 }, 2, [
      wallFar,
      wallNear,
    ]);
    expect(hit).not.toBeNull();
    expect(hit?.segment.id).toBe('near');
    expect(hit?.t).toBeCloseTo(0.25);

    const grazed = sweptCircleVsSegment(
      { x: 194, y: 100 },
      { x: 194, y: 200 },
      6,
      wallNear
    );
    expect(grazed).not.toBeNull();
  });

  it('escalates heat above safe velocity, trips overheat at 1.0, and cools below threshold', () => {
    const tracker = new FingerTrajectoryTracker({
      safeVelocityPxPerSec: 300,
      heatGainRate: 1.0,
      heatCoolRate: 0.8,
      overheatRecoverThreshold: 0.4,
    });
    const ticks: number[] = [];
    const unsub = tracker.onVelocityTick((tick) => {
      ticks.push(tick.heat);
    });

    tracker.beginTouch(0, 0, 0);
    // High speed: 1,200 px/sec (4x safe velocity -> excess ratio 3.0)
    tracker.moveTouch(120, 0, 100, []);
    expect(tracker.getSpeed()).toBeCloseTo(1200);
    expect(tracker.getHeat()).toBeGreaterThan(0);

    // Keep blasting until overheat trips
    tracker.moveTouch(240, 0, 200, []);
    tracker.moveTouch(360, 0, 300, []);
    tracker.moveTouch(480, 0, 400, []);
    expect(tracker.getHeat()).toBe(1);
    expect(tracker.getIsOverheated()).toBe(true);
    expect(tracker.getOverheatTripCount()).toBe(1);

    // Cool down slowly below safe velocity
    tracker.stepCooling(1400);
    expect(tracker.getHeat()).toBeLessThan(0.4);
    expect(tracker.getIsOverheated()).toBe(false);

    const tickCountBeforeUnsub = ticks.length;
    unsub();
    tracker.moveTouch(500, 0, 1500, []);
    expect(ticks.length).toBe(tickCountBeforeUnsub);
  });

  it('applies heat zone modifiers in overheat corridors', () => {
    const tracker = new FingerTrajectoryTracker({
      safeVelocityPxPerSec: 400,
      heatGainRate: 1.0,
    });
    tracker.beginTouch(0, 0, 0);
    // Speed is 250 px/sec: normally safe, but corridor lowers safe speed to 150 px/sec
    tracker.moveTouch(100, 0, 400, [], {
      safeVelocityPxPerSec: 150,
      heatMultiplier: 2,
    });
    expect(tracker.getHeat()).toBeGreaterThan(0);
  });
});
