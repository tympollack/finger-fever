import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { FingerTrajectoryTracker } from '../src/engine';
import {
  CAMPAIGN_STAGES,
  generateDailyStage,
  getActiveStageSegments,
  getHeatZoneAt,
  isPointInCircle,
  type StageDefinition,
} from '../src/stages';
import {
  fetchStageLeaderboard,
  mockLeaderboardAdapter,
  submitStageRunToBackend,
} from '../src/leaderboard';
import { encodeCompactJson } from '../src/ghost';
import { FireFingerStage } from '../src/components/FireFingerStage';
import type { SupabaseUnlockClient } from '@digitalcanopy/achievements';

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

function assertStageSolvable(stage: StageDefinition) {
  const tracker = new FingerTrajectoryTracker({ fingerRadius: 6 });
  const waypoints = stage.verifiedPath;
  expect(waypoints.length).toBeGreaterThanOrEqual(2);
  expect(waypoints[waypoints.length - 1].tMs).toBeLessThan(30_000);
  expect(isPointInCircle(waypoints[0], stage.start)).toBe(true);
  expect(isPointInCircle(waypoints[waypoints.length - 1], stage.finish)).toBe(true);

  tracker.beginTouch(waypoints[0].x, waypoints[0].y, 0);
  const hitCheckpoints = new Set<number>();

  for (let i = 0; i < waypoints.length - 1; i++) {
    const a = waypoints[i];
    const b = waypoints[i + 1];
    const duration = b.tMs - a.tMs;
    const steps = Math.max(1, Math.ceil(duration / 20));
    for (let s = 1; s <= steps; s++) {
      const alpha = s / steps;
      const t = a.tMs + duration * alpha;
      const x = a.x + (b.x - a.x) * alpha;
      const y = a.y + (b.y - a.y) * alpha;
      const segments = getActiveStageSegments(stage, t);
      const zone = getHeatZoneAt(stage, { x, y });
      const hit = tracker.moveTouch(x, y, t, segments, zone);
      expect(
        hit,
        `${stage.name} collided with ${hit?.segment.id} at t=${t.toFixed(0)} (${x.toFixed(1)}, ${y.toFixed(1)})`
      ).toBeNull();
      stage.checkpoints.forEach((cp, idx) => {
        if (isPointInCircle({ x, y }, cp)) {
          hitCheckpoints.add(idx);
        }
      });
    }
  }

  expect(hitCheckpoints.size).toBe(stage.checkpoints.length);
  expect(tracker.getScrapeCount()).toBe(0);
}

describe('Finger Fever v1 Completion Suite', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryLocalStorage());
    vi.restoreAllMocks();
  });

  it('provides 15 campaign stages with verified collision-free paths under 30s', () => {
    expect(CAMPAIGN_STAGES).toHaveLength(15);
    const ids = new Set(CAMPAIGN_STAGES.map((s) => s.id));
    expect(ids.size).toBe(15);
    for (const stage of CAMPAIGN_STAGES) {
      assertStageSolvable(stage);
    }
  });

  it('generates deterministic, solvable daily procedural mazes by UTC date seed', () => {
    const a = generateDailyStage('2026-12-26');
    const b = generateDailyStage('2026-12-26');
    expect(a).toEqual(b);
    expect(a.isDaily).toBe(true);
    expect(a.stageKey).toBe('daily:2026-12-26');

    const sampleDates = [
      '2026-12-20',
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
      '2026-12-26',
      '2026-12-27',
      '2026-12-28',
      '2026-12-29',
    ];
    for (const dateKey of sampleDates) {
      assertStageSolvable(generateDailyStage(dateKey));
    }
  });

  it('refunds heat and counts near-miss grazes without colliding', () => {
    const tracker = new FingerTrajectoryTracker({
      fingerRadius: 6,
      safeVelocityPxPerSec: 200,
      heatGainRate: 1.5,
      heatCoolRate: 0.1,
      nearMissDistance: 24,
      nearMissHeatRefund: 0.08,
      nearMissCooldownMs: 250,
    });
    const events: number[] = [];
    tracker.onNearMiss((ev) => events.push(ev.clearance));

    const wall = [{ id: 'w1', x1: 0, y1: 100, x2: 1000, y2: 100, thickness: 4, kind: 'wall' as const }];
    // Build heat far from wall first
    tracker.beginTouch(100, 300, 0);
    tracker.moveTouch(400, 300, 100, wall);
    const heatBefore = tracker.getHeat();
    expect(heatBefore).toBeGreaterThan(0.1);

    // Move fast near wall (effectiveRadius=8, finger y=118 => clearance=10 <= 24)
    const hit = tracker.moveTouch(400, 118, 200, wall);
    expect(hit).toBeNull();
    expect(tracker.getNearMissCount()).toBe(1);
    expect(events).toHaveLength(1);
    expect(tracker.getHeat()).toBeLessThan(heatBefore);

    // Immediate second pass within cooldown does not double-count
    tracker.moveTouch(420, 118, 260, wall);
    expect(tracker.getNearMissCount()).toBe(1);
  });

  it('returns empty leaderboard when unconfigured and enforces best-time preservation in mock adapter', async () => {
    const empty = await fetchStageLeaderboard(null, 'stage_1');
    expect(empty).toEqual([]);

    const samplePayload = {
      stageId: 1,
      version: 1 as const,
      sampleRateHz: 25,
      totalTimeMs: 8500,
      checkpoints: [],
      samples: [
        { x: 120, y: 820, tMs: 0 },
        { x: 860, y: 180, tMs: 8500 },
      ],
    };
    const compact = encodeCompactJson(samplePayload);

    const first = mockLeaderboardAdapter.submitRun(
      {
        stageKey: 'stage_1',
        timeMs: 8500,
        peakHeat: 0.4,
        nearMissCount: 2,
        ghostPayload: samplePayload,
      },
      compact,
      0.4
    );
    expect(first.improved).toBe(true);
    expect(first.bestTimeMs).toBe(8500);

    const slower = mockLeaderboardAdapter.submitRun(
      {
        stageKey: 'stage_1',
        timeMs: 9900,
        peakHeat: 0.8,
        nearMissCount: 0,
        ghostPayload: samplePayload,
      },
      compact,
      0.8
    );
    expect(slower.improved).toBe(false);
    expect(slower.bestTimeMs).toBe(8500);

    const faster = mockLeaderboardAdapter.submitRun(
      {
        stageKey: 'stage_1',
        timeMs: 7200,
        peakHeat: 0.55,
        nearMissCount: 3,
        ghostPayload: samplePayload,
      },
      compact,
      0.55
    );
    expect(faster.improved).toBe(true);
    expect(faster.bestTimeMs).toBe(7200);
  });

  it('calls public Supabase RPCs and propagates errors from leaderboard service', async () => {
    const rpc = vi.fn().mockResolvedValueOnce({
      data: {
        success: true,
        improved: true,
        best_time_ms: 6400,
        rank: 1,
        total_players: 3,
      },
      error: null,
    });
    const client = {
      schema: () => ({ rpc }),
    } as unknown as SupabaseUnlockClient;

    const result = await submitStageRunToBackend(client, {
      stageKey: 'stage_2',
      timeMs: 6400,
      peakHeat: 0.5,
      nearMissCount: 1,
      ghostPayload: {
        stageId: 2,
        version: 1,
        sampleRateHz: 25,
        totalTimeMs: 6400,
        checkpoints: [],
        samples: [{ x: 120, y: 820, tMs: 0 }],
      },
    });
    expect(result?.rank).toBe(1);
    expect(rpc).toHaveBeenCalledWith(
      'finger_fever_submit_run',
      expect.objectContaining({ p_stage_key: 'stage_2', p_time_ms: 6400 })
    );

    const failClient = {
      schema: () => ({
        rpc: vi.fn().mockResolvedValue({ data: null, error: new Error('RPC failed') }),
      }),
    } as unknown as SupabaseUnlockClient;
    await expect(fetchStageLeaderboard(failClient, 'stage_2')).rejects.toThrow('RPC failed');
  });

  it('opens Stage Select (15 stages + daily), Leaderboard empty state, and switches to Daily Maze', async () => {
    render(<FireFingerStage supabaseClient={null} />);

    fireEvent.click(screen.getByTestId('open-stage-select'));
    expect(screen.getByTestId('stage-select-modal')).toBeInTheDocument();
    expect(screen.getByTestId('daily-challenge-card')).toBeInTheDocument();
    expect(screen.getByTestId('stage-card-15')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('play-daily-button'));
    expect(screen.queryByTestId('stage-select-modal')).not.toBeInTheDocument();
    expect(screen.getByText(/Daily Maze ·/)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('open-leaderboard'));
    await waitFor(() => {
      expect(screen.getByTestId('leaderboard-empty')).toBeInTheDocument();
    });
  });
});
