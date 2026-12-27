import type { HeatZoneModifier, Segment2D, Vec2 } from '../engine/types';
import type { GhostRunPayload, GhostSample, CheckpointSplit } from '../ghost/types';
import { CAMPAIGN_STAGES_6_TO_15 } from './campaignStages';
import rawStages from './stages_1_to_5.json';
import type {
  OscillatorWallHazard,
  PulsingLaserHazard,
  StageDefinition,
  ZoneCircle,
} from './types';

export const FIRE_FINGER_STAGES: readonly StageDefinition[] =
  rawStages as unknown as StageDefinition[];

export const CAMPAIGN_STAGES: readonly StageDefinition[] = [
  ...FIRE_FINGER_STAGES,
  ...CAMPAIGN_STAGES_6_TO_15,
];

export function getStageById(stageId: number): StageDefinition {
  return (
    CAMPAIGN_STAGES.find((stage) => stage.id === stageId) ??
    FIRE_FINGER_STAGES[0]
  );
}

/**
 * Returns `true` when the pulsing laser is OPEN (safe to cross).
 */
export function isLaserOpen(laser: PulsingLaserHazard, elapsedMs: number): boolean {
  const shifted = elapsedMs - laser.startTimeMs + laser.phaseOffsetMs;
  const cyclePos =
    ((shifted % laser.cycleDurationMs) + laser.cycleDurationMs) %
    laser.cycleDurationMs;
  return cyclePos < laser.openDurationMs;
}

/**
 * Returns sorted, deduplicated elapsed timestamps strictly inside `(startMs, endMs)`
 * where any pulsing laser transitions between open and closed states.
 */
export function getLaserTransitionTimesInInterval(
  lasers: readonly PulsingLaserHazard[],
  startMs: number,
  endMs: number
): number[] {
  if (endMs <= startMs || lasers.length === 0) {
    return [];
  }

  const transitions: number[] = [];
  const EPS = 1e-6;

  for (let i = 0; i < lasers.length; i++) {
    const laser = lasers[i];
    const cycle = laser.cycleDurationMs;
    const open = laser.openDurationMs;
    if (cycle <= 0 || open <= 0 || open >= cycle) {
      continue;
    }

    const offset = laser.phaseOffsetMs - laser.startTimeMs;
    const shiftedStart = startMs + offset;
    const shiftedEnd = endMs + offset;

    const minK = Math.floor(shiftedStart / cycle) - 1;
    const maxK = Math.ceil(shiftedEnd / cycle) + 1;
    if (maxK - minK > 64) {
      continue;
    }

    for (let k = minK; k <= maxK; k++) {
      const tOpen = k * cycle - offset;
      if (tOpen > startMs + EPS && tOpen < endMs - EPS) {
        transitions.push(tOpen);
      }
      const tClose = k * cycle + open - offset;
      if (tClose > startMs + EPS && tClose < endMs - EPS) {
        transitions.push(tClose);
      }
    }
  }

  if (transitions.length <= 1) {
    return transitions;
  }

  transitions.sort((a, b) => a - b);
  const deduped: number[] = [transitions[0]];
  for (let i = 1; i < transitions.length; i++) {
    if (transitions[i] - deduped[deduped.length - 1] > EPS) {
      deduped.push(transitions[i]);
    }
  }
  return deduped;
}

/**
 * Evaluates the current segment endpoints for a moving oscillator wall.
 */
export function getOscillatorSegment(
  osc: OscillatorWallHazard,
  elapsedMs: number
): Segment2D {
  const offset = Math.sin(
    (elapsedMs / Math.max(1, osc.periodMs)) * Math.PI * 2 + osc.phaseRad
  );
  const dx = osc.ampX * offset;
  const dy = osc.ampY * offset;
  return {
    ...osc.baseSegment,
    x1: osc.baseSegment.x1 + dx,
    y1: osc.baseSegment.y1 + dy,
    x2: osc.baseSegment.x2 + dx,
    y2: osc.baseSegment.y2 + dy,
  };
}

/**
 * Returns all currently active collidable segments (walls + closed lasers + oscillators).
 */
export function getActiveStageSegments(
  stage: StageDefinition,
  elapsedMs: number
): Segment2D[] {
  const segments: Segment2D[] = stage.walls.slice();

  for (let i = 0; i < stage.lasers.length; i++) {
    const laser = stage.lasers[i];
    if (!isLaserOpen(laser, elapsedMs)) {
      segments.push(laser.segment);
    }
  }

  for (let i = 0; i < stage.oscillators.length; i++) {
    segments.push(getOscillatorSegment(stage.oscillators[i], elapsedMs));
  }

  return segments;
}

/**
 * Returns the active overheat modifier if `pos` is inside any overheat corridor.
 */
export function getHeatZoneAt(
  stage: StageDefinition,
  pos: Vec2
): HeatZoneModifier | undefined {
  for (let i = 0; i < stage.overheatCorridors.length; i++) {
    const zone = stage.overheatCorridors[i];
    if (
      pos.x >= zone.x &&
      pos.x <= zone.x + zone.width &&
      pos.y >= zone.y &&
      pos.y <= zone.y + zone.height
    ) {
      return zone.modifier;
    }
  }
  return undefined;
}

export function isPointInCircle(p: Vec2, zone: ZoneCircle): boolean {
  return Math.hypot(p.x - zone.x, p.y - zone.y) <= zone.radius;
}

/**
 * Finds the exact first parametric entry `t in [0, 1]` where segment `a -> b`
 * enters circle `zone`, or `null` if it does not enter.
 */
function segmentCircleFirstEntry(
  a: Vec2,
  b: Vec2,
  zone: ZoneCircle
): { t: number; point: Vec2 } | null {
  const startDist = Math.hypot(a.x - zone.x, a.y - zone.y);
  if (startDist <= zone.radius) {
    return { t: 0, point: { x: a.x, y: a.y } };
  }
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const fx = a.x - zone.x;
  const fy = a.y - zone.y;
  const A = dx * dx + dy * dy;
  if (A <= 1e-9) {
    return null;
  }
  const B = 2 * (fx * dx + fy * dy);
  const C = fx * fx + fy * fy - zone.radius * zone.radius;
  const disc = B * B - 4 * A * C;
  if (disc < 0) {
    return null;
  }
  const sqrtDisc = Math.sqrt(disc);
  const t1 = (-B - sqrtDisc) / (2 * A);
  const t2 = (-B + sqrtDisc) / (2 * A);
  const t = t1 >= 0 && t1 <= 1 ? t1 : t2 >= 0 && t2 <= 1 ? t2 : -1;
  if (t < 0) {
    return null;
  }
  return { t, point: { x: a.x + dx * t, y: a.y + dy * t } };
}

/**
 * Generates a baseline rival ghost run from the stage's verified completion path,
 * trimmed to its exact first entry into the finish zone circle so matching the
 * baseline ties it fairly.
 */
export function buildBaselineGhostFromStage(stage: StageDefinition): GhostRunPayload {
  const waypoints = stage.verifiedPath;
  const fallbackTotal = waypoints[waypoints.length - 1]?.tMs ?? stage.parTimeMs;

  let finishEntryMs = fallbackTotal;
  let finishPoint: Vec2 | null =
    waypoints.length > 0
      ? { x: waypoints[waypoints.length - 1].x, y: waypoints[waypoints.length - 1].y }
      : null;

  for (let i = 0; i < waypoints.length - 1; i++) {
    const a = waypoints[i];
    const b = waypoints[i + 1];
    const entry = segmentCircleFirstEntry(a, b, stage.finish);
    if (entry !== null) {
      finishEntryMs = a.tMs + (b.tMs - a.tMs) * entry.t;
      finishPoint = entry.point;
      break;
    }
  }

  const totalTimeMs = Math.round(finishEntryMs);
  const samples: GhostSample[] = [];
  const stepMs = 40; // 25Hz

  for (let t = 0; t < totalTimeMs; t += stepMs) {
    let segIdx = 0;
    while (segIdx + 1 < waypoints.length - 1 && waypoints[segIdx + 1].tMs < t) {
      segIdx += 1;
    }
    const a = waypoints[segIdx];
    const b = waypoints[Math.min(segIdx + 1, waypoints.length - 1)];
    const span = Math.max(1, b.tMs - a.tMs);
    const alpha = Math.min(1, Math.max(0, (t - a.tMs) / span));
    samples.push({
      x: a.x + (b.x - a.x) * alpha,
      y: a.y + (b.y - a.y) * alpha,
      tMs: t,
    });
  }

  if (finishPoint !== null) {
    samples.push({
      x: finishPoint.x,
      y: finishPoint.y,
      tMs: totalTimeMs,
    });
  }

  const checkpoints: CheckpointSplit[] = [];
  const seen = new Set<number>();
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    for (let c = 0; c < stage.checkpoints.length; c++) {
      if (!seen.has(c) && isPointInCircle(s, stage.checkpoints[c])) {
        seen.add(c);
        checkpoints.push({ checkpointIndex: c, elapsedMs: s.tMs });
      }
    }
  }

  return {
    stageId: stage.id,
    version: 1,
    sampleRateHz: 25,
    totalTimeMs,
    checkpoints,
    samples,
  };
}
