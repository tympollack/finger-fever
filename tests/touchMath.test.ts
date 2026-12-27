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
    // Effective radius = finger radius (2) + half thickness (1) = 3 -> contact at x=197 -> t = 97/400 = 0.2425
    expect(hit?.t).toBeCloseTo(0.2425, 4);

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

  it('ranks laser first contact before adjacent wall graze on Stage 2 seam', () => {
    const divider: Segment2D = {
      id: 's2-div1',
      x1: 40,
      y1: 640,
      x2: 680,
      y2: 640,
      thickness: 4,
      kind: 'wall',
    };
    const laser: Segment2D = {
      id: 's2-laser1',
      x1: 680,
      y1: 640,
      x2: 960,
      y2: 640,
      thickness: 6,
      kind: 'laser',
    };

    const hitA = findEarliestCollision({ x: 682, y: 650 }, { x: 682, y: 630 }, 6, [
      divider,
      laser,
    ]);
    expect(hitA?.segment.id).toBe('s2-laser1');
    expect(hitA?.segment.kind).toBe('laser');
    expect(hitA?.crossed).toBe(true);

    const hitB = findEarliestCollision({ x: 685, y: 651 }, { x: 685, y: 634 }, 6, [
      divider,
      laser,
    ]);
    expect(hitB?.segment.id).toBe('s2-laser1');
    expect(hitB?.crossed).toBe(true);
  });

  it('detects moving oscillator hitting a stationary finger exactly once per contact', () => {
    const tracker = new FingerTrajectoryTracker({ fingerRadius: 6 });
    const hits: string[] = [];
    tracker.onCollision((ev) => hits.push(ev.segment.id));

    tracker.beginTouch(480, 820, 0);
    const beforeSeg: Segment2D[] = [
      { id: 'osc1', x1: 480, y1: 860, x2: 480, y2: 960, thickness: 8, kind: 'oscillator' },
    ];
    const overlappingSeg: Segment2D[] = [
      { id: 'osc1', x1: 480, y1: 770, x2: 480, y2: 870, thickness: 8, kind: 'oscillator' },
    ];
    const afterSeg: Segment2D[] = [
      { id: 'osc1', x1: 480, y1: 660, x2: 480, y2: 760, thickness: 8, kind: 'oscillator' },
    ];

    // Fast jump across stationary finger caught via relative swept check
    tracker.checkDynamicHazards(100, overlappingSeg, beforeSeg);
    expect(hits).toEqual(['osc1']);

    // Sustained overlap next frame must NOT double-count
    tracker.checkDynamicHazards(120, overlappingSeg, overlappingSeg);
    expect(hits).toEqual(['osc1']);

    // After separation (wall stays clear for a frame), a fresh contact counts again
    tracker.checkDynamicHazards(140, afterSeg, overlappingSeg);
    tracker.checkDynamicHazards(150, afterSeg, afterSeg);
    tracker.checkDynamicHazards(160, overlappingSeg, afterSeg);
    expect(hits).toEqual(['osc1', 'osc1']);
  });

  it('does not inflate velocity or falsely overheat when stepCooling runs between safe pointer moves', () => {
    const tracker = new FingerTrajectoryTracker({
      safeVelocityPxPerSec: 350,
      heatGainRate: 0.9,
      heatCoolRate: 0.55,
    });
    const corridor = {
      safeVelocityPxPerSec: 150,
      heatMultiplier: 2.0,
      ambientHeatPerSec: 0,
    };

    tracker.beginTouch(100, 500, 0);
    // 2.24 px every 16ms = 140 px/s (below 150 px/s corridor limit), with RAF checkDynamicHazards 1ms before each move
    let x = 100;
    for (let step = 1; step <= 60; step++) {
      const moveTs = step * 16;
      tracker.checkDynamicHazards(moveTs - 1, [], [], corridor);
      x += 2.24;
      tracker.moveTouch(x, 500, moveTs, [], corridor);
      expect(tracker.getSpeed()).toBeCloseTo(140, 1);
    }

    expect(tracker.getHeat()).toBe(0);
    expect(tracker.getIsOverheated()).toBe(false);
    expect(tracker.getOverheatTripCount()).toBe(0);
  });

  it('treats touching a wall centerline and retreating as a scrape, and continuing through as a crossing', () => {
    const divider: Segment2D = {
      id: 'div-1',
      x1: 500,
      y1: 100,
      x2: 500,
      y2: 900,
      thickness: 4,
      kind: 'wall',
    };

    // Direct sweptCircleVsSegment: ending on centerline is contact, not crossing
    const touchHit = sweptCircleVsSegment({ x: 480, y: 500 }, { x: 500, y: 500 }, 6, divider);
    expect(touchHit).not.toBeNull();
    expect(touchHit?.crossed).toBe(false);

    // Touch centerline then retreat to same side -> scrape only (never crossed)
    const tracker = new FingerTrajectoryTracker({ fingerRadius: 6 });
    tracker.beginTouch(480, 500, 0);
    const arrive = tracker.moveTouch(500, 500, 16, [divider]);
    expect(arrive).not.toBeNull();
    expect(arrive?.crossed).toBe(false);
    const retreat = tracker.moveTouch(480, 500, 32, [divider]);
    expect(retreat).not.toBeNull();
    expect(retreat?.crossed).toBe(false);

    // Touch centerline, slide along it, then exit on opposite side -> crossing detected
    tracker.reset();
    tracker.beginTouch(480, 500, 0);
    const arrive2 = tracker.moveTouch(500, 500, 16, [divider]);
    expect(arrive2?.crossed).toBe(false);
    const slide = tracker.moveTouch(500, 520, 32, [divider]);
    expect(slide?.crossed).toBe(false);
    const exitOpposite = tracker.moveTouch(520, 520, 48, [divider]);
    expect(exitOpposite).not.toBeNull();
    expect(exitOpposite?.crossed).toBe(true);
  });
});
