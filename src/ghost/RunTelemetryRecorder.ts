import type {
  CheckpointSplit,
  CompactGhostJson,
  GhostRunPayload,
  GhostSample,
} from './types';

export const GHOST_SAMPLE_RATE_HZ = 25;
export const GHOST_SAMPLE_INTERVAL_MS = 1000 / GHOST_SAMPLE_RATE_HZ; // 40ms

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) {
      bin += String.fromCharCode(bytes[i]);
    }
    return btoa(bin);
  }
  return Buffer.from(bytes).toString('base64');
}

function base64ToBytes(encoded: string): Uint8Array {
  if (typeof atob === 'function') {
    const bin = atob(encoded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }
  return new Uint8Array(Buffer.from(encoded, 'base64'));
}

/**
 * Records player run telemetry at 25Hz (40ms cadence) plus exact start/finish
 * and sector checkpoint split times, and compresses payloads via compact JSON
 * or Uint16Array binary encoding.
 */
export class RunTelemetryRecorder {
  private readonly sampleRateHz: number;
  private readonly sampleIntervalMs: number;
  private stageId = 1;
  private startTimeMs: number | null = null;
  private lastSampleElapsedMs = -Infinity;
  private samples: GhostSample[] = [];
  private checkpoints: CheckpointSplit[] = [];
  private recordedCheckpoints = new Set<number>();
  private recording = false;

  constructor(sampleRateHz: number = GHOST_SAMPLE_RATE_HZ) {
    this.sampleRateHz = sampleRateHz;
    this.sampleIntervalMs = 1000 / sampleRateHz;
  }

  start(stageId: number, x: number, y: number, timestampMs: number): void {
    this.stageId = stageId;
    this.startTimeMs = timestampMs;
    this.lastSampleElapsedMs = 0;
    this.samples = [
      {
        x: clamp(x, 0, 1000),
        y: clamp(y, 0, 1000),
        tMs: 0,
      },
    ];
    this.checkpoints = [];
    this.recordedCheckpoints.clear();
    this.recording = true;
  }

  sample(x: number, y: number, timestampMs: number, force = false): boolean {
    if (!this.recording || this.startTimeMs === null) {
      return false;
    }
    const elapsedMs = Math.max(0, timestampMs - this.startTimeMs);
    if (!force && elapsedMs - this.lastSampleElapsedMs < this.sampleIntervalMs - 0.5) {
      return false;
    }
    this.lastSampleElapsedMs = elapsedMs;
    this.samples.push({
      x: clamp(x, 0, 1000),
      y: clamp(y, 0, 1000),
      tMs: Math.round(elapsedMs),
    });
    return true;
  }

  recordCheckpoint(checkpointIndex: number, timestampMs: number): CheckpointSplit | null {
    if (!this.recording || this.startTimeMs === null) {
      return null;
    }
    if (this.recordedCheckpoints.has(checkpointIndex)) {
      return null;
    }
    this.recordedCheckpoints.add(checkpointIndex);
    const split: CheckpointSplit = {
      checkpointIndex,
      elapsedMs: Math.max(0, Math.round(timestampMs - this.startTimeMs)),
    };
    this.checkpoints.push(split);
    return split;
  }

  finish(x: number, y: number, timestampMs: number): GhostRunPayload {
    const startMs = this.startTimeMs ?? timestampMs;
    const totalTimeMs = Math.max(0, Math.round(timestampMs - startMs));
    if (this.recording) {
      const last = this.samples[this.samples.length - 1];
      if (!last || last.tMs !== totalTimeMs || Math.hypot(last.x - x, last.y - y) > 0.5) {
        this.samples.push({
          x: clamp(x, 0, 1000),
          y: clamp(y, 0, 1000),
          tMs: totalTimeMs,
        });
      }
      this.recording = false;
    }
    return {
      stageId: this.stageId,
      version: 1,
      sampleRateHz: this.sampleRateHz,
      totalTimeMs,
      checkpoints: this.checkpoints
        .slice()
        .sort((a, b) => a.checkpointIndex - b.checkpointIndex),
      samples: this.samples.slice(),
      recordedAt: new Date().toISOString(),
    };
  }

  isRecording(): boolean {
    return this.recording;
  }

  getSampleCount(): number {
    return this.samples.length;
  }

  reset(): void {
    this.startTimeMs = null;
    this.lastSampleElapsedMs = -Infinity;
    this.samples = [];
    this.checkpoints = [];
    this.recordedCheckpoints.clear();
    this.recording = false;
  }
}

/**
 * Encodes a ghost run into compact flat quantized JSON with timestamp deltas.
 */
export function encodeCompactJson(payload: GhostRunPayload): CompactGhostJson {
  const flatSamples: number[] = new Array(payload.samples.length * 3);
  let prevT = 0;
  for (let i = 0; i < payload.samples.length; i++) {
    const s = payload.samples[i];
    const dt = Math.max(0, Math.round(s.tMs) - prevT);
    prevT = Math.round(s.tMs);
    flatSamples[i * 3] = Math.round(clamp(s.x, 0, 1000) * 10);
    flatSamples[i * 3 + 1] = Math.round(clamp(s.y, 0, 1000) * 10);
    flatSamples[i * 3 + 2] = dt;
  }

  const flatCheckpoints: number[] = new Array(payload.checkpoints.length * 2);
  for (let i = 0; i < payload.checkpoints.length; i++) {
    flatCheckpoints[i * 2] = payload.checkpoints[i].checkpointIndex;
    flatCheckpoints[i * 2 + 1] = Math.round(payload.checkpoints[i].elapsedMs);
  }

  return {
    v: 1,
    s: payload.stageId,
    hz: payload.sampleRateHz,
    t: Math.round(payload.totalTimeMs),
    cp: flatCheckpoints,
    p: flatSamples,
  };
}

/**
 * Decodes a compact ghost JSON payload back into a full `GhostRunPayload`.
 */
export function decodeCompactJson(compact: CompactGhostJson): GhostRunPayload {
  const samples: GhostSample[] = [];
  let accT = 0;
  for (let i = 0; i + 2 < compact.p.length; i += 3) {
    accT += compact.p[i + 2];
    samples.push({
      x: compact.p[i] / 10,
      y: compact.p[i + 1] / 10,
      tMs: accT,
    });
  }

  const checkpoints: CheckpointSplit[] = [];
  for (let i = 0; i + 1 < compact.cp.length; i += 2) {
    checkpoints.push({
      checkpointIndex: compact.cp[i],
      elapsedMs: compact.cp[i + 1],
    });
  }

  return {
    stageId: compact.s,
    version: 1,
    sampleRateHz: compact.hz,
    totalTimeMs: compact.t,
    checkpoints,
    samples,
  };
}

/**
 * Encodes a ghost run into a compact Uint16Array binary payload serialized as base64.
 * Header (5 uint16): [version, stageId, sampleRateHz, checkpointCount, sampleCount]
 * TotalTime (2 uint16): low16, high16 of totalTimeMs
 * Checkpoints (2 uint16 each): [checkpointIndex, elapsedMs clamped to uint16]
 * Samples (3 uint16 each): [x*10, y*10, dtMs clamped to uint16]
 */
export function encodeBinary(payload: GhostRunPayload): string {
  const compact = encodeCompactJson(payload);
  const cpCount = payload.checkpoints.length;
  const sCount = payload.samples.length;
  const totalWords = 7 + cpCount * 2 + sCount * 3;
  const buffer = new Uint16Array(totalWords);

  buffer[0] = 1;
  buffer[1] = compact.s & 0xffff;
  buffer[2] = compact.hz & 0xffff;
  buffer[3] = cpCount & 0xffff;
  buffer[4] = sCount & 0xffff;
  const totalMs = Math.max(0, Math.round(compact.t));
  buffer[5] = totalMs & 0xffff;
  buffer[6] = (totalMs >>> 16) & 0xffff;

  let cursor = 7;
  for (let i = 0; i < compact.cp.length; i++) {
    buffer[cursor++] = clamp(compact.cp[i], 0, 65535);
  }
  for (let i = 0; i < compact.p.length; i++) {
    buffer[cursor++] = clamp(compact.p[i], 0, 65535);
  }

  return bytesToBase64(new Uint8Array(buffer.buffer));
}

/**
 * Decodes a base64 Uint16Array binary ghost payload back into `GhostRunPayload`.
 */
export function decodeBinary(encoded: string): GhostRunPayload {
  const bytes = base64ToBytes(encoded);
  const view = new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);

  if (view.length < 7 || view[0] !== 1) {
    throw new Error('Invalid binary ghost payload header');
  }

  const stageId = view[1];
  const sampleRateHz = view[2];
  const cpCount = view[3];
  const sCount = view[4];
  const totalTimeMs = view[5] + (view[6] << 16);

  const expectedLength = 7 + cpCount * 2 + sCount * 3;
  if (view.length < expectedLength) {
    throw new Error('Truncated binary ghost payload');
  }

  let cursor = 7;
  const cp: number[] = [];
  for (let i = 0; i < cpCount * 2; i++) {
    cp.push(view[cursor++]);
  }
  const p: number[] = [];
  for (let i = 0; i < sCount * 3; i++) {
    p.push(view[cursor++]);
  }

  return decodeCompactJson({
    v: 1,
    s: stageId,
    hz: sampleRateHz,
    t: totalTimeMs,
    cp,
    p,
  });
}
