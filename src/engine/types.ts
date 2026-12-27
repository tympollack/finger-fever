export interface Vec2 {
  x: number;
  y: number;
}

export interface Segment2D {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Optional wall thickness in normalized stage units (default 2). */
  thickness?: number;
  /** Classification for scoring/FX/achievement handling. */
  kind?: 'wall' | 'laser' | 'oscillator';
}

export interface TrajectorySample {
  x: number;
  y: number;
  timestampMs: number;
  vx: number;
  vy: number;
  speedPxPerSec: number;
  heat: number;
}

export interface CcdHit {
  segment: Segment2D;
  /** Normalized swept parameter in [0, 1] along move segment (from -> to). */
  t: number;
  /** World point of contact. */
  point: Vec2;
  /** Approximate unit normal pointing away from the segment. */
  normal: Vec2;
  /** Distance from swept path to segment centerline at contact (0 if crossed). */
  distance: number;
  /** True when the sweep centerline crossed through the segment. */
  crossed: boolean;
}

export interface CollisionEvent {
  segment: Segment2D;
  hitPoint: Vec2;
  normal: Vec2;
  t: number;
  from: Vec2;
  to: Vec2;
  speedPxPerSec: number;
  timestampMs: number;
  kind: 'wall' | 'laser' | 'oscillator';
  /** True when the sweep centerline crossed through the segment. */
  crossed: boolean;
}

export interface NearMissEvent {
  segment: Segment2D;
  point: Vec2;
  clearance: number;
  heatRefunded: number;
  timestampMs: number;
  kind: 'wall' | 'laser' | 'oscillator';
}

export interface VelocityTickEvent {
  position: Vec2;
  vx: number;
  vy: number;
  speedPxPerSec: number;
  heat: number;
  safeVelocityPxPerSec: number;
  isOverheated: boolean;
  overheatTripped: boolean;
  timestampMs: number;
  dtMs: number;
}

export interface HeatZoneModifier {
  /** Override safe velocity threshold inside this zone. */
  safeVelocityPxPerSec?: number;
  /** Multiplier applied to heat buildup when exceeding safe velocity. */
  heatMultiplier?: number;
  /** Passive heat added per second even while stationary inside the zone. */
  ambientHeatPerSec?: number;
}

export interface TouchControllerConfig {
  /** Touch/finger collision radius in normalized stage units (default 6). */
  fingerRadius?: number;
  /** Velocity threshold above which heat escalates (default 350 px/sec). */
  safeVelocityPxPerSec?: number;
  /** Heat escalation per second at 2x safe velocity (default 0.9). */
  heatGainRate?: number;
  /** Heat cooling per second while below safe velocity (default 0.55). */
  heatCoolRate?: number;
  /** Maximum number of trajectory samples retained in ring buffer (default 256). */
  maxHistory?: number;
  /** Optional cooldown level below which `isOverheated` clears (default 0.35). */
  overheatRecoverThreshold?: number;
  /** Distance outside effective collision radius that qualifies as a near-miss (default 24). */
  nearMissDistance?: number;
  /** Heat refunded on each qualified near-miss event (default 0.06). */
  nearMissHeatRefund?: number;
  /** Minimum cooldown between near-miss triggers on the same segment (default 250ms). */
  nearMissCooldownMs?: number;
}
