import { findEarliestCollision } from './ccd';
import type {
  CollisionEvent,
  HeatZoneModifier,
  Segment2D,
  TouchControllerConfig,
  TrajectorySample,
  Vec2,
  VelocityTickEvent,
} from './types';

export type CollisionListener = (event: CollisionEvent) => void;
export type VelocityTickListener = (event: VelocityTickEvent) => void;

const DEFAULT_CONFIG: Required<TouchControllerConfig> = {
  fingerRadius: 6,
  safeVelocityPxPerSec: 350,
  heatGainRate: 0.9,
  heatCoolRate: 0.55,
  maxHistory: 256,
  overheatRecoverThreshold: 0.35,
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

  private active = false;
  private lastPos: Vec2 | null = null;
  private lastTimestampMs: number | null = null;
  private heat = 0;
  private isOverheated = false;
  private currentSpeed = 0;
  private history: TrajectorySample[] = [];
  private scrapeCount = 0;
  private overheatTripCount = 0;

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

  beginTouch(x: number, y: number, timestampMs: number): void {
    this.active = true;
    this.lastPos = { x, y };
    this.lastTimestampMs = timestampMs;
    this.currentSpeed = 0;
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
    if (!this.active || this.lastPos === null || this.lastTimestampMs === null) {
      this.beginTouch(x, y, timestampMs);
      return null;
    }

    const from = this.lastPos;
    const to: Vec2 = { x, y };
    const dtMs = Math.max(0.001, timestampMs - this.lastTimestampMs);
    const dtSec = dtMs / 1000;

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

    let heatDelta = ambient * dtSec;
    if (speedPxPerSec > safeVel) {
      const excessRatio = (speedPxPerSec - safeVel) / Math.max(1, safeVel);
      heatDelta += excessRatio * this.config.heatGainRate * heatMult * dtSec;
    } else {
      heatDelta -= this.config.heatCoolRate * dtSec;
    }

    const prevOverheated = this.isOverheated;
    this.heat = Math.min(1, Math.max(0, this.heat + heatDelta));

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

    let collisionEvent: CollisionEvent | null = null;
    if (hit !== null) {
      this.scrapeCount += 1;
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
      };
      this.collisionListeners.forEach((listener) => listener(collisionEvent!));
    }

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
    this.lastTimestampMs = timestampMs;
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
    if (this.lastTimestampMs === null || this.lastPos === null) {
      return;
    }
    const dtMs = Math.max(0, timestampMs - this.lastTimestampMs);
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
    this.lastTimestampMs = timestampMs;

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

  reset(): void {
    this.active = false;
    this.lastPos = null;
    this.lastTimestampMs = null;
    this.heat = 0;
    this.isOverheated = false;
    this.currentSpeed = 0;
    this.history = [];
    this.scrapeCount = 0;
    this.overheatTripCount = 0;
  }

  getHeat(): number {
    return this.heat;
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
