import type { HeatZoneModifier, Segment2D, Vec2 } from '../engine/types';

export interface ZoneCircle {
  x: number;
  y: number;
  radius: number;
}

export interface PulsingLaserHazard {
  id: string;
  segment: Segment2D;
  /** Time offset when hazard schedule begins (ms). */
  startTimeMs: number;
  /** Full period length (ms). */
  cycleDurationMs: number;
  /** Duration within each cycle during which the laser is OPEN (safe to cross). */
  openDurationMs: number;
  /** Phase offset shifted into the cycle (ms). */
  phaseOffsetMs: number;
}

export interface OscillatorWallHazard {
  id: string;
  baseSegment: Segment2D;
  ampX: number;
  ampY: number;
  periodMs: number;
  phaseRad: number;
}

export interface OverheatCorridorHazard {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  modifier: HeatZoneModifier;
}

export interface VerifiedWaypoint extends Vec2 {
  tMs: number;
}

export interface StageDefinition {
  id: number;
  name: string;
  subtitle: string;
  difficulty: 'easy' | 'medium' | 'hard' | 'expert';
  parTimeMs: number;
  stageKey?: string;
  isDaily?: boolean;
  seed?: string;
  start: ZoneCircle;
  finish: ZoneCircle;
  checkpoints: ZoneCircle[];
  walls: Segment2D[];
  lasers: PulsingLaserHazard[];
  oscillators: OscillatorWallHazard[];
  overheatCorridors: OverheatCorridorHazard[];
  verifiedPath: VerifiedWaypoint[];
}
