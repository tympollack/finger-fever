import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  RunTelemetryRecorder,
  GhostPlaybackRenderer,
  GhostStorage,
  encodeCompactJson,
  decodeCompactJson,
  encodeBinary,
  decodeBinary,
  formatSplitDelta,
} from '../src/ghost';

function createMemoryLocalStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
  };
}

describe('Ghost Telemetry Recorder & Playback Engine', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryLocalStorage());
  });

  it('samples telemetry at 25Hz (40ms cadence) and captures checkpoints', () => {
    const recorder = new RunTelemetryRecorder(25);
    recorder.start(1, 100, 100, 0);

    let accepted = 1; // start sample
    // Feed high-frequency 100Hz pointer updates for 1 second (100 ticks)
    for (let t = 10; t <= 1000; t += 10) {
      if (recorder.sample(100 + t * 0.5, 100, t)) {
        accepted += 1;
      }
      if (t === 500) {
        recorder.recordCheckpoint(0, t);
      }
    }
    const payload = recorder.finish(600, 100, 1000);

    // Expect ~25 samples/sec (+ start sample = 26)
    expect(accepted).toBeGreaterThanOrEqual(25);
    expect(accepted).toBeLessThanOrEqual(27);
    expect(payload.sampleRateHz).toBe(25);
    expect(payload.totalTimeMs).toBe(1000);
    expect(payload.checkpoints).toEqual([{ checkpointIndex: 0, elapsedMs: 500 }]);
  });

  it('compresses and round-trips ghost payloads via compact JSON and binary codecs', () => {
    const recorder = new RunTelemetryRecorder(25);
    recorder.start(2, 50, 900, 0);
    for (let t = 40; t <= 4000; t += 40) {
      const progress = t / 4000;
      recorder.sample(50 + progress * 900, 900 - Math.sin(progress * Math.PI) * 500, t);
      if (t === 1600) recorder.recordCheckpoint(0, t);
      if (t === 2800) recorder.recordCheckpoint(1, t);
    }
    const original = recorder.finish(950, 900, 4000);

    const compact = encodeCompactJson(original);
    const jsonSizeRaw = JSON.stringify(original).length;
    const jsonSizeCompact = JSON.stringify(compact).length;
    expect(jsonSizeCompact).toBeLessThan(jsonSizeRaw);

    const decodedJson = decodeCompactJson(compact);
    expect(decodedJson.stageId).toBe(original.stageId);
    expect(decodedJson.totalTimeMs).toBe(original.totalTimeMs);
    expect(decodedJson.samples.length).toBe(original.samples.length);
    expect(decodedJson.checkpoints).toEqual(original.checkpoints);
    expect(decodedJson.samples[10].x).toBeCloseTo(original.samples[10].x, 1);

    const binary = encodeBinary(original);
    const decodedBin = decodeBinary(binary);
    expect(decodedBin.stageId).toBe(original.stageId);
    expect(decodedBin.totalTimeMs).toBe(original.totalTimeMs);
    expect(decodedBin.samples.length).toBe(original.samples.length);
    expect(decodedBin.checkpoints).toEqual(original.checkpoints);
    expect(decodedBin.samples[25].y).toBeCloseTo(original.samples[25].y, 1);
  });

  it('interpolates smoothly with linear and Catmull-Rom playback without jitter or NaN', () => {
    const renderer = new GhostPlaybackRenderer({
      stageId: 1,
      version: 1,
      sampleRateHz: 25,
      totalTimeMs: 400,
      checkpoints: [{ checkpointIndex: 0, elapsedMs: 200 }],
      samples: [
        { x: 100, y: 500, tMs: 0 },
        { x: 300, y: 300, tMs: 100 },
        { x: 500, y: 500, tMs: 200 },
        { x: 700, y: 700, tMs: 300 },
        { x: 900, y: 500, tMs: 400 },
      ],
    });

    const linMid = renderer.getPositionAt(50, 'linear');
    expect(linMid?.x).toBeCloseTo(200);
    expect(linMid?.y).toBeCloseTo(400);

    let prevX = -1;
    for (let t = 0; t <= 400; t += 10) {
      const pos = renderer.getPositionAt(t, 'catmull-rom');
      expect(pos).not.toBeNull();
      expect(Number.isFinite(pos!.x)).toBe(true);
      expect(Number.isFinite(pos!.y)).toBe(true);
      expect(pos!.x).toBeGreaterThanOrEqual(prevX - 0.01);
      prevX = pos!.x;
    }

    const trail = renderer.getTrail(300, 6, 240, 'catmull-rom');
    expect(trail).toHaveLength(7);
  });

  it('calculates and formats checkpoint split deltas accurately', () => {
    const renderer = new GhostPlaybackRenderer({
      stageId: 1,
      version: 1,
      sampleRateHz: 25,
      totalTimeMs: 5000,
      checkpoints: [
        { checkpointIndex: 0, elapsedMs: 2000 },
        { checkpointIndex: 1, elapsedMs: 3500 },
      ],
      samples: [{ x: 0, y: 0, tMs: 0 }],
    });

    const ahead = renderer.computeSplitDelta(0, 1660);
    expect(ahead?.formatted).toBe('-0.34s');
    expect(ahead?.status).toBe('ahead');

    const behind = renderer.computeSplitDelta(1, 3620);
    expect(behind?.formatted).toBe('+0.12s');
    expect(behind?.status).toBe('behind');

    expect(formatSplitDelta(0)).toBe('0.00s');
    expect(renderer.computeSplitDelta(99, 1000)).toBeNull();
  });

  it('persists only faster personal-best ghosts in GhostStorage', () => {
    const slow = {
      stageId: 1,
      version: 1 as const,
      sampleRateHz: 25,
      totalTimeMs: 5000,
      checkpoints: [],
      samples: [{ x: 10, y: 20, tMs: 0 }, { x: 90, y: 20, tMs: 5000 }],
    };
    const fast = { ...slow, totalTimeMs: 4200 };

    expect(GhostStorage.saveBest(slow)).toBe(true);
    expect(GhostStorage.saveBest({ ...slow, totalTimeMs: 5500 })).toBe(false);
    expect(GhostStorage.saveBest(fast)).toBe(true);
    expect(GhostStorage.loadBest(1)?.totalTimeMs).toBe(4200);
  });

  it('returns false without throwing when storage quota is exceeded', () => {
    const throwingStorage: Storage = {
      get length() { return 0; },
      clear: () => {},
      getItem: () => null,
      key: () => null,
      removeItem: () => {},
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    vi.stubGlobal('localStorage', throwingStorage);

    const payload = {
      stageId: 1,
      version: 1 as const,
      sampleRateHz: 25,
      totalTimeMs: 4000,
      checkpoints: [],
      samples: [{ x: 10, y: 20, tMs: 0 }, { x: 90, y: 20, tMs: 4000 }],
    };
    expect(() => GhostStorage.saveBest(payload)).not.toThrow();
    expect(GhostStorage.saveBest(payload)).toBe(false);
  });
});
