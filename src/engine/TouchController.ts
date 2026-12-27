import {
  findEarliestCollision,
  pointSegmentSide,
  pointToSegmentDistance,
  segmentSegmentIntersection,
  segmentToSegmentClosest,
  sweptCircleVsSegment,
} from './ccd';
import type {
  CollisionEvent,
  HeatZoneModifier,
  NearMissEvent,
  Segment2D,
  TouchControllerConfig,
  TrajectorySample,
  Vec2,
  VelocityTickEvent,
} from './types';

export type CollisionListener = (event: CollisionEvent) => void;
export type VelocityTickListener = (event: VelocityTickEvent) => void;
export type NearMissListener = (event: NearMissEvent) => void;

const DEFAULT_CONFIG: Required<TouchControllerConfig> = {
  fingerRadius: 6,
  safeVelocityPxPerSec: 350,
  heatGainRate: 0.9,
  heatCoolRate: 0.55,
  maxHistory: 256,
  overheatRecoverThreshold: 0.35,
  nearMissDistance: 24,
  nearMissHeatRefund: 0.06,
  nearMissCooldownMs: 250,
};

/**
 * Decoupled sub-tick touch drag tracker, continuous collision detector (CCD),
 * velocity calculator, and normalized thermal heat gauge (0.0 -> 1.0).
 * Has zero React or DOM dependencies so physics runs independently of render framerate.
 */
export class FingerTrajectoryTracker {
  private readonly config: Required<TouchControllerConfig>;
  private readonly collisionListeners = new Set<CollisionListener>();
  private readonly velocityListeners = new Set<VelocityTickListener>();
  private readonly nearMissListeners = new Set<NearMissListener>();

  private active = false;
  private lastPos: Vec2 | null = null;
  private lastMoveTimestampMs: number | null = null;
  private lastThermalTimestampMs: number | null = null;
  private heat = 0;
  private peakHeat = 0;
  private isOverheated = false;
  private currentSpeed = 0;
  private history: TrajectorySample[] = [];
  private scrapeCount = 0;
  private overheatTripCount = 0;
  private nearMissCount = 0;
  private lastNearMissBySegment = new Map<string, number>();
  private overlappingSegmentIds = new Set<string>();
  private lastNonZeroSideBySegment = new Map<string, -1 | 1>();

  constructor(config: TouchControllerConfig = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  onCollision(listener: CollisionListener): () => void {
    this.collisionListeners.add(listener);
    return () => {
      this.collisionListeners.delete(listener);
    };
  }

  onVelocityTick(listener: VelocityTickListener): () => void {
    this.velocityListeners.add(listener);
    return () => {
      this.velocityListeners.delete(listener);
    };
  }

  onNearMiss(listener: NearMissListener): () => void {
    this.nearMissListeners.add(listener);
    return () => {
      this.nearMissListeners.delete(listener);
    };
  }

  beginTouch(x: number, y: number, timestampMs: number): void {
    this.active = true;
    this.lastPos = { x, y };
    this.lastMoveTimestampMs = timestampMs;
    this.lastThermalTimestampMs = timestampMs;
    this.currentSpeed = 0;
    this.lastNonZeroSideBySegment.clear();
    this.pushSample({
      x,
      y,
      timestampMs,
      vx: 0,
      vy: 0,
      speedPxPerSec: 0,
      heat: this.heat,
    });
  }

  moveTouch(
    x: number,
    y: number,
    timestampMs: number,
    segments: readonly Segment2D[],
    heatZone?: HeatZoneModifier
  ): CollisionEvent | null {
    if (!this.active || this.lastPos === null || this.lastMoveTimestampMs === null) {
      this.beginTouch(x, y, timestampMs);
      return null;
    }

    const from = this.lastPos;
    const to: Vec2 = { x, y };
    const dtMs = Math.max(0.001, timestampMs - this.lastMoveTimestampMs);
    const dtSec = dtMs / 1000;
    const thermalDtMs = Math.max(
      0,
      timestampMs - (this.lastThermalTimestampMs ?? this.lastMoveTimestampMs)
    );
    const thermalDtSec = thermalDtMs / 1000;

    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const vx = dx / dtSec;
    const vy = dy / dtSec;
    const speedPxPerSec = Math.hypot(vx, vy);
    this.currentSpeed = speedPxPerSec;

    // 1. Update normalized heat gauge (0.0 to 1.0)
    const safeVel =
      heatZone?.safeVelocityPxPerSec ?? this.config.safeVelocityPxPerSec;
    const heatMult = heatZone?.heatMultiplier ?? 1;
    const ambient = heatZone?.ambientHeatPerSec ?? 0;

    let heatDelta = ambient * thermalDtSec;
    if (speedPxPerSec > safeVel) {
      const excessRatio = (speedPxPerSec - safeVel) / Math.max(1, safeVel);
      heatDelta += excessRatio * this.config.heatGainRate * heatMult * thermalDtSec;
    } else {
      heatDelta -= this.config.heatCoolRate * thermalDtSec;
    }

    const prevOverheated = this.isOverheated;
    this.heat = Math.min(1, Math.max(0, this.heat + heatDelta));
    if (this.heat > this.peakHeat) {
      this.peakHeat = this.heat;
    }

    let overheatTripped = false;
    if (!prevOverheated && this.heat >= 1) {
      this.isOverheated = true;
      this.overheatTripCount += 1;
      overheatTripped = true;
    } else if (prevOverheated && this.heat <= this.config.overheatRecoverThreshold) {
      this.isOverheated = false;
    }

    // 2. Continuous collision detection against all active track segments
    const hit = findEarliestCollision(
      from,
      to,
      this.config.fingerRadius,
      segments
    );

    const nextOverlap = new Set<string>();
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      const eff = this.config.fingerRadius + Math.max(0, (seg.thickness ?? 2) * 0.5);
      if (pointToSegmentDistance(to, seg).distance <= eff) {
        nextOverlap.add(seg.id);
      }
    }

    let crossed = hit?.crossed ?? false;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      const q0: Vec2 = { x: seg.x1, y: seg.y1 };
      const q1: Vec2 = { x: seg.x2, y: seg.y2 };
      const touchedCenterline = segmentSegmentIntersection(from, to, q0, q1) !== null;
      const fromSide = pointSegmentSide(from, seg);
      const toSide = pointSegmentSide(to, seg);

      if (touchedCenterline) {
        if (fromSide !== 0 && toSide !== 0 && fromSide !== toSide) {
          crossed = true;
          this.lastNonZeroSideBySegment.delete(seg.id);
        } else if (fromSide !== 0 && toSide === 0) {
          this.lastNonZeroSideBySegment.set(seg.id, fromSide);
        } else if (fromSide === 0 && toSide !== 0) {
          const prevSide = this.lastNonZeroSideBySegment.get(seg.id);
          // With no recorded approach side, the finger materialized on the
          // centerline (e.g. a laser closing on it). The finger radius straddles
          // both sides of the wall, so exiting in either direction is a breach.
          if (prevSide === undefined || prevSide !== toSide) {
            crossed = true;
          }
          this.lastNonZeroSideBySegment.delete(seg.id);
        }
      } else if (toSide !== 0) {
        this.lastNonZeroSideBySegment.delete(seg.id);
      }
    }

    let collisionEvent: CollisionEvent | null = null;
    if (hit !== null) {
      this.scrapeCount += 1;
      nextOverlap.add(hit.segment.id);
      collisionEvent = {
        segment: hit.segment,
        hitPoint: hit.point,
        normal: hit.normal,
        t: hit.t,
        from,
        to,
        speedPxPerSec,
        timestampMs,
        kind: hit.segment.kind ?? 'wall',
        crossed,
      };
      this.collisionListeners.forEach((listener) => listener(collisionEvent!));
    } else if (speedPxPerSec > 40 && this.config.nearMissDistance > 0) {
      // Near-miss cooling: measure minimum swept clearance along from -> to
      for (let i = 0; i < segments.length; i++) {
        const seg = segments[i];
        const eff = this.config.fingerRadius + Math.max(0, (seg.thickness ?? 2) * 0.5);
        const closest = segmentToSegmentClosest(
          from,
          to,
          { x: seg.x1, y: seg.y1 },
          { x: seg.x2, y: seg.y2 },
          seg
        );
        const clearance = closest.distance - eff;
        if (clearance > 0 && clearance <= this.config.nearMissDistance) {
          const prevNearMissMs = this.lastNearMissBySegment.get(seg.id) ?? -Infinity;
          if (timestampMs - prevNearMissMs >= this.config.nearMissCooldownMs) {
            this.lastNearMissBySegment.set(seg.id, timestampMs);
            this.nearMissCount += 1;
            const prevHeat = this.heat;
            this.heat = Math.max(0, this.heat - this.config.nearMissHeatRefund);
            if (this.isOverheated && this.heat <= this.config.overheatRecoverThreshold) {
              this.isOverheated = false;
            }
            const nearEvent: NearMissEvent = {
              segment: seg,
              point: closest.point,
              clearance,
              heatRefunded: prevHeat - this.heat,
              timestampMs,
              kind: seg.kind ?? 'wall',
            };
            this.nearMissListeners.forEach((listener) => listener(nearEvent));
            break;
          }
        }
      }
    }
    this.overlappingSegmentIds = nextOverlap;

    // 3. Emit velocity tick
    const tick: VelocityTickEvent = {
      position: to,
      vx,
      vy,
      speedPxPerSec,
      heat: this.heat,
      safeVelocityPxPerSec: safeVel,
      isOverheated: this.isOverheated,
      overheatTripped,
      timestampMs,
      dtMs,
    };
    this.velocityListeners.forEach((listener) => listener(tick));

    this.lastPos = to;
    this.lastMoveTimestampMs = timestampMs;
    this.lastThermalTimestampMs = Math.max(
      this.lastThermalTimestampMs ?? timestampMs,
      timestampMs
    );
    this.pushSample({
      x,
      y,
      timestampMs,
      vx,
      vy,
      speedPxPerSec,
      heat: this.heat,
    });

    return collisionEvent;
  }

  stepCooling(timestampMs: number, heatZone?: HeatZoneModifier): void {
    if (this.lastThermalTimestampMs === null || this.lastPos === null) {
      return;
    }
    const dtMs = Math.max(0, timestampMs - this.lastThermalTimestampMs);
    if (dtMs === 0) {
      return;
    }
    const dtSec = dtMs / 1000;
    const ambient = heatZone?.ambientHeatPerSec ?? 0;
    const delta = (ambient - this.config.heatCoolRate) * dtSec;
    this.heat = Math.min(1, Math.max(0, this.heat + delta));
    if (this.isOverheated && this.heat <= this.config.overheatRecoverThreshold) {
      this.isOverheated = false;
    }
    this.currentSpeed = 0;
    this.lastThermalTimestampMs = timestampMs;

    const tick: VelocityTickEvent = {
      position: this.lastPos,
      vx: 0,
      vy: 0,
      speedPxPerSec: 0,
      heat: this.heat,
      safeVelocityPxPerSec:
        heatZone?.safeVelocityPxPerSec ?? this.config.safeVelocityPxPerSec,
      isOverheated: this.isOverheated,
      overheatTripped: false,
      timestampMs,
      dtMs,
    };
    this.velocityListeners.forEach((listener) => listener(tick));
  }

  endTouch(timestampMs: number): void {
    this.stepCooling(timestampMs);
    this.active = false;
  }

  /**
   * Checks moving/dynamic hazards against a stationary finger during simulation
   * ticks, detecting swept crossings even when a wall jumps across the finger
   * between frames. Counts one scrape per contact entry.
   */
  checkDynamicHazards(
    timestampMs: number,
    currentSegments: readonly Segment2D[],
    previousSegments?: readonly Segment2D[],
    heatZone?: HeatZoneModifier
  ): CollisionEvent | null {
    if (!this.active || this.lastPos === null) {
      return null;
    }

    const pos = this.lastPos;
    const prevById = new Map<string, Segment2D>();
    if (previousSegments) {
      for (let i = 0; i < previousSegments.length; i++) {
        prevById.set(previousSegments[i].id, previousSegments[i]);
      }
    }

    const currentlyContacting = new Set<string>();
    let firstNewEvent: CollisionEvent | null = null;

    for (let i = 0; i < currentSegments.length; i++) {
      const seg = currentSegments[i];
      const eff = this.config.fingerRadius + Math.max(0, (seg.thickness ?? 2) * 0.5);
      const distInfo = pointToSegmentDistance(pos, seg);
      let isContact = distInfo.distance <= eff;
      let hitPoint = distInfo.closest;
      let normal = { x: 0, y: -1 };
      let crossed = false;
      let sweptHit = false;

      const prev = prevById.get(seg.id);
      if (prev) {
        const dx = seg.x1 - prev.x1;
        const dy = seg.y1 - prev.y1;
        if (Math.hypot(dx, dy) > 1e-6) {
          const relHit = sweptCircleVsSegment(
            pos,
            { x: pos.x - dx, y: pos.y - dy },
            this.config.fingerRadius,
            prev
          );
          if (relHit !== null) {
            isContact = true;
            sweptHit = true;
            hitPoint = { x: relHit.point.x + dx * relHit.t, y: relHit.point.y + dy * relHit.t };
            normal = relHit.normal;
            crossed = relHit.crossed;
          }
        }
      }

      if (isContact) {
        currentlyContacting.add(seg.id);
        if (!this.overlappingSegmentIds.has(seg.id) && firstNewEvent === null) {
          this.scrapeCount += 1;
          firstNewEvent = {
            segment: seg,
            hitPoint,
            normal,
            t: sweptHit ? 0.5 : 0,
            from: pos,
            to: pos,
            speedPxPerSec: 0,
            timestampMs,
            kind: seg.kind ?? 'wall',
            crossed,
          };
          this.collisionListeners.forEach((listener) => listener(firstNewEvent!));
        }
      }
    }

    this.overlappingSegmentIds = currentlyContacting;
    this.stepCooling(timestampMs, heatZone);
    return firstNewEvent;
  }

  reset(): void {
    this.active = false;
    this.lastPos = null;
    this.lastMoveTimestampMs = null;
    this.lastThermalTimestampMs = null;
    this.heat = 0;
    this.peakHeat = 0;
    this.isOverheated = false;
    this.currentSpeed = 0;
    this.history = [];
    this.scrapeCount = 0;
    this.overheatTripCount = 0;
    this.nearMissCount = 0;
    this.lastNearMissBySegment.clear();
    this.overlappingSegmentIds.clear();
    this.lastNonZeroSideBySegment.clear();
  }

  getHeat(): number {
    return this.heat;
  }

  getPeakHeat(): number {
    return this.peakHeat;
  }

  getNearMissCount(): number {
    return this.nearMissCount;
  }

  getSpeed(): number {
    return this.currentSpeed;
  }

  getIsOverheated(): boolean {
    return this.isOverheated;
  }

  getScrapeCount(): number {
    return this.scrapeCount;
  }

  getOverheatTripCount(): number {
    return this.overheatTripCount;
  }

  getHistory(): readonly TrajectorySample[] {
    return this.history;
  }

  getLastPosition(): Vec2 | null {
    return this.lastPos;
  }

  isActive(): boolean {
    return this.active;
  }

  private pushSample(sample: TrajectorySample): void {
    this.history.push(sample);
    if (this.history.length > this.config.maxHistory) {
      this.history.shift();
    }
  }
}
