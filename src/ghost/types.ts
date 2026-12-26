export interface GhostSample {
  /** Normalized X coordinate in [0, 1000]. */
  x: number;
  /** Normalized Y coordinate in [0, 1000]. */
  y: number;
  /** Milliseconds elapsed since run start. */
  tMs: number;
}

export interface CheckpointSplit {
  checkpointIndex: number;
  elapsedMs: number;
}

export interface GhostRunPayload {
  stageId: number;
  version: 1;
  sampleRateHz: number;
  totalTimeMs: number;
  checkpoints: CheckpointSplit[];
  samples: GhostSample[];
  recordedAt?: string;
}

/**
 * Compact JSON wire format storing quantized delta-encoded samples as a flat
 * integer array `[x0, y0, dt0, x1, y1, dt1, ...]`.
 * Coordinates are rounded to 0.1 unit precision (tenths) and timestamps to whole ms.
 */
export interface CompactGhostJson {
  v: 1;
  s: number;
  hz: number;
  t: number;
  cp: number[];
  p: number[];
}

export type GhostInterpolationMode = 'linear' | 'catmull-rom';

export interface SplitDelta {
  checkpointIndex: number;
  playerMs: number;
  ghostMs: number;
  /** Negative means player is ahead (faster) than the ghost. */
  deltaMs: number;
  /** Formatted string e.g. `"-0.34s"`, `"+0.12s"`, or `"0.00s"`. */
  formatted: string;
  /** Visual semantic status: `'ahead'` (green), `'behind'` (red), `'even'`. */
  status: 'ahead' | 'behind' | 'even';
}
