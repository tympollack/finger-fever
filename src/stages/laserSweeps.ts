import type { FingerTrajectoryTracker } from '../engine/TouchController';
import type { Vec2 } from '../engine/types';
import {
  getActiveStageSegments,
  getHeatZoneAt,
  getLaserTransitionTimesInInterval,
} from './stages';
import type { StageDefinition } from './types';

/**
 * Applies a pointer move to the tracker, splitting the sweep at every pulsing
 * laser open/close transition inside the move interval so each sub-sweep is
 * evaluated against the gate state that was actually active at that time.
 * Prevents crossings completed while a laser was open from being judged as
 * breaches (and vice versa) when the transition happens mid-move.
 */
export function moveTouchWithLaserSplits(
  tracker: FingerTrajectoryTracker,
  stage: StageDefinition,
  from: Vec2,
  to: Vec2,
  prevElapsedMs: number,
  runElapsedMs: number,
  runStartMs: number
): void {
  const transitions =
    runElapsedMs > prevElapsedMs
      ? getLaserTransitionTimesInInterval(stage.lasers, prevElapsedMs, runElapsedMs)
      : [];

  if (transitions.length === 0) {
    const segments = getActiveStageSegments(stage, runElapsedMs);
    const zone = getHeatZoneAt(stage, to);
    tracker.moveTouch(to.x, to.y, runStartMs + runElapsedMs, segments, zone);
    return;
  }

  const span = runElapsedMs - prevElapsedMs;
  let subStart = prevElapsedMs;
  for (let i = 0; i <= transitions.length; i++) {
    const subEnd = i < transitions.length ? transitions[i] : runElapsedMs;
    const alpha = (subEnd - prevElapsedMs) / span;
    const subPt: Vec2 =
      i < transitions.length
        ? {
            x: from.x + (to.x - from.x) * alpha,
            y: from.y + (to.y - from.y) * alpha,
          }
        : to;
    const midElapsed = (subStart + subEnd) * 0.5;
    const subSegments = getActiveStageSegments(stage, midElapsed);
    const subZone = getHeatZoneAt(stage, subPt);
    tracker.moveTouch(
      subPt.x,
      subPt.y,
      runStartMs + subEnd,
      subSegments,
      subZone
    );
    subStart = subEnd;
  }
}
