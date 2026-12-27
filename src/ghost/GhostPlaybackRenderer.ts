import type { Vec2 } from '../engine/types';
import {
  decodeCompactJson,
  encodeCompactJson,
} from './RunTelemetryRecorder';
import type {
  CompactGhostJson,
  GhostInterpolationMode,
  GhostRunPayload,
  GhostSample,
  SplitDelta,
} from './types';

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

export function formatSplitDelta(deltaMs: number): string {
  const rounded = Math.round(deltaMs) / 1000;
  if (Math.abs(rounded) < 0.005) {
    return '0.00s';
  }
  const sign = rounded < 0 ? '-' : '+';
  return `${sign}${Math.abs(rounded).toFixed(2)}s`;
}

/**
 * Plays back recorded ghost runs with linear or Catmull-Rom interpolation
 * and computes real-time checkpoint split deltas against player progress.
 */
export class GhostPlaybackRenderer {
  private readonly payload: GhostRunPayload;
  private readonly samples: readonly GhostSample[];
  private readonly checkpointMap = new Map<number, number>();

  constructor(payload: GhostRunPayload) {
    this.payload = payload;
    this.samples = payload.samples;
    for (let i = 0; i < payload.checkpoints.length; i++) {
      const cp = payload.checkpoints[i];
      this.checkpointMap.set(cp.checkpointIndex, cp.elapsedMs);
    }
  }

  getTotalTimeMs(): number {
    return this.payload.totalTimeMs;
  }

  getPayload(): GhostRunPayload {
    return this.payload;
  }

  getCheckpointTimeMs(checkpointIndex: number): number | null {
    return this.checkpointMap.get(checkpointIndex) ?? null;
  }

  /**
   * Returns the interpolated ghost coordinate at `elapsedMs`.
   */
  getPositionAt(
    elapsedMs: number,
    mode: GhostInterpolationMode = 'linear'
  ): Vec2 | null {
    const samples = this.samples;
    if (samples.length === 0) {
      return null;
    }
    if (samples.length === 1 || elapsedMs <= samples[0].tMs) {
      return { x: samples[0].x, y: samples[0].y };
    }
    const lastIdx = samples.length - 1;
    if (elapsedMs >= samples[lastIdx].tMs) {
      return { x: samples[lastIdx].x, y: samples[lastIdx].y };
    }

    // Binary search for segment [i, i + 1] containing elapsedMs
    let lo = 0;
    let hi = lastIdx;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (samples[mid].tMs <= elapsedMs) {
        lo = mid;
      } else {
        hi = mid;
      }
    }

    const s1 = samples[lo];
    const s2 = samples[hi];
    const span = Math.max(0.001, s2.tMs - s1.tMs);
    const t = Math.min(1, Math.max(0, (elapsedMs - s1.tMs) / span));

    if (mode === 'catmull-rom' && samples.length >= 3) {
      const s0 = samples[Math.max(0, lo - 1)];
      const s3 = samples[Math.min(lastIdx, hi + 1)];
      return {
        x: Math.min(1000, Math.max(0, catmullRom(s0.x, s1.x, s2.x, s3.x, t))),
        y: Math.min(1000, Math.max(0, catmullRom(s0.y, s1.y, s2.y, s3.y, t))),
      };
    }

    return {
      x: s1.x + (s2.x - s1.x) * t,
      y: s1.y + (s2.y - s1.y) * t,
    };
  }

  /**
   * Samples a fading wake trail behind the ghost position at `elapsedMs`.
   */
  getTrail(
    elapsedMs: number,
    steps = 8,
    windowMs = 450,
    mode: GhostInterpolationMode = 'catmull-rom'
  ): Vec2[] {
    const trail: Vec2[] = [];
    if (this.samples.length === 0 || steps <= 0) {
      return trail;
    }
    for (let i = steps; i >= 0; i--) {
      const t = Math.max(0, elapsedMs - (windowMs * i) / steps);
      const pos = this.getPositionAt(t, mode);
      if (pos !== null) {
        trail.push(pos);
      }
    }
    return trail;
  }

  /**
   * Computes the split delta between the player's checkpoint time and the ghost.
   */
  computeSplitDelta(checkpointIndex: number, playerElapsedMs: number): SplitDelta | null {
    const ghostMs = this.checkpointMap.get(checkpointIndex);
    if (ghostMs === undefined) {
      return null;
    }
    const deltaMs = Math.round(playerElapsedMs - ghostMs);
    const status: SplitDelta['status'] =
      Math.abs(deltaMs) < 5 ? 'even' : deltaMs < 0 ? 'ahead' : 'behind';

    return {
      checkpointIndex,
      playerMs: Math.round(playerElapsedMs),
      ghostMs: Math.round(ghostMs),
      deltaMs,
      formatted: formatSplitDelta(deltaMs),
      status,
    };
  }
}

const GHOST_STORAGE_PREFIX = 'fire_finger:pb_ghost:stage_';

function getSafeLocalStorage(): Storage | null {
  try {
    if (
      typeof localStorage !== 'undefined' &&
      localStorage !== null &&
      typeof localStorage.getItem === 'function' &&
      typeof localStorage.setItem === 'function'
    ) {
      return localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function resolveGhostKey(stageId: number, storageKey?: string): string {
  return storageKey ? `${GHOST_STORAGE_PREFIX}${storageKey}` : `${GHOST_STORAGE_PREFIX}stage_${stageId}`;
}

/**
 * LocalStorage helper persisting personal-best ghost payloads per stage
 * (or per date-qualified key such as `daily:2026-12-26`).
 */
export const GhostStorage = {
  saveBest(payload: GhostRunPayload, storageKey?: string): boolean {
    const storage = getSafeLocalStorage();
    if (storage === null) {
      return false;
    }
    const existing = GhostStorage.loadBest(payload.stageId, storageKey);
    if (existing !== null && existing.totalTimeMs <= payload.totalTimeMs) {
      return false;
    }
    const compact = encodeCompactJson(payload);
    try {
      storage.setItem(resolveGhostKey(payload.stageId, storageKey), JSON.stringify(compact));
      return true;
    } catch {
      return false;
    }
  },

  loadBest(stageId: number, storageKey?: string): GhostRunPayload | null {
    const storage = getSafeLocalStorage();
    if (storage === null) {
      return null;
    }
    const raw = storage.getItem(resolveGhostKey(stageId, storageKey));
    if (raw === null) {
      return null;
    }
    try {
      const parsed = JSON.parse(raw) as CompactGhostJson;
      if (parsed.v !== 1 || !Array.isArray(parsed.p)) {
        return null;
      }
      return decodeCompactJson(parsed);
    } catch {
      return null;
    }
  },

  clear(stageId: number, storageKey?: string): void {
    const storage = getSafeLocalStorage();
    if (storage === null) {
      return;
    }
    storage.removeItem(resolveGhostKey(stageId, storageKey));
  },
};
