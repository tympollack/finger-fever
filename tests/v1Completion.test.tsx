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
import { encodeCompactJson, GhostStorage } from '../src/ghost';
import { buildStageShareUrl, parseSharedRunFromSearch } from '../src/links/shareLinks';
import { App } from '../src/App';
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

  it('detects swept near-miss grazes when both endpoints lie outside graze range', () => {
    const tracker = new FingerTrajectoryTracker({
      fingerRadius: 6,
      safeVelocityPxPerSec: 200,
      heatGainRate: 1.5,
      heatCoolRate: 0.05,
      nearMissDistance: 24,
      nearMissHeatRefund: 0.08,
      nearMissCooldownMs: 250,
    });
    const tipWall = [
      { id: 'tip', x1: 100, y1: 500, x2: 500, y2: 500, thickness: 4, kind: 'wall' as const },
    ];
    // Pre-heat far away
    tracker.beginTouch(100, 300, 0);
    tracker.moveTouch(400, 300, 100, tipWall);
    // Start 40 units past wall tip & 35 units below (distance to tip > 50 > eff+24=32)
    tracker.moveTouch(524, 540, 200, tipWall);
    expect(tracker.getNearMissCount()).toBe(0);
    // Sweep vertically to 40 units above wall tip while staying at x=524 (mid-pass clearance = 24 - 8 = 16 <= 24)
    const hit = tracker.moveTouch(524, 460, 320, tipWall);
    expect(hit).toBeNull();
    expect(tracker.getNearMissCount()).toBe(1);
  });

  it('isolates daily GhostStorage records by date-qualified key', () => {
    const monday = {
      stageId: 9001,
      version: 1 as const,
      sampleRateHz: 25,
      totalTimeMs: 10_000,
      checkpoints: [],
      samples: [{ x: 130, y: 800, tMs: 0 }],
    };
    const tuesday = {
      ...monday,
      totalTimeMs: 13_000,
    };

    expect(GhostStorage.saveBest(monday, 'daily:2026-12-21')).toBe(true);
    expect(GhostStorage.saveBest(tuesday, 'daily:2026-12-22')).toBe(true);
    expect(GhostStorage.loadBest(9001, 'daily:2026-12-21')?.totalTimeMs).toBe(10_000);
    expect(GhostStorage.loadBest(9001, 'daily:2026-12-22')?.totalTimeMs).toBe(13_000);
  });

  it('parses and opens shared Daily Maze links with date parameter', () => {
    const url = buildStageShareUrl(9001, 12345, 'https://fingerfever.sunshade.icu', '2026-12-26');
    expect(url).toContain('stage=9001');
    expect(url).toContain('date=2026-12-26');
    expect(url).toContain('time=12345');

    expect(parseSharedRunFromSearch('?stage=9001&time=12345')).toBeNull();
    expect(parseSharedRunFromSearch('?stage=9001&date=2026-02-31&time=12345')).toBeNull();
    expect(parseSharedRunFromSearch('?stage=9001&date=2026-12-26&time=12345')).toEqual({
      stageId: 9001,
      clearTimeMs: 12345,
      date: '2026-12-26',
    });

    window.history.replaceState({}, '', '/?stage=9001&date=2026-12-26&time=12345');
    render(<App />);
    expect(screen.getByTestId('shared-run-banner')).toHaveTextContent('Shared Run · Daily 2026-12-26');
    window.history.replaceState({}, '', '/');
  });

  it('resolves the latest UTC date when clicking Daily across midnight', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-26T23:59:50.000Z'));
      render(<FireFingerStage supabaseClient={null} />);

      vi.setSystemTime(new Date('2026-12-27T00:00:10.000Z'));
      fireEvent.click(screen.getByTestId('daily-stage-btn'));
      expect(screen.getByText('Daily Maze · 2026-12-27')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the pointer-input SVG stationary while shaking the visual artwork group', () => {
    render(<FireFingerStage supabaseClient={null} />);
    const svg = screen.getByTestId('fire-finger-svg') as unknown as SVGSVGElement;
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 1000,
      bottom: 1000,
      width: 1000,
      height: 1000,
      toJSON: () => {},
    });

    // Trigger a wall collision on Stage 1 bottom wall
    fireEvent.pointerDown(svg, { pointerId: 1, clientX: 120, clientY: 820 });
    fireEvent.pointerMove(svg, { pointerId: 1, clientX: 120, clientY: 960 });

    expect(svg.className.baseVal).not.toContain('animate-ff-shake');
    expect(screen.getByTestId('arena-visual-group').getAttribute('class')).toContain('animate-ff-shake');
  });

  it('shows Use Local PB only when a local PB exists and races it over baseline', async () => {
    // Seed a local PB slower than Stage 1 baseline (~10.8s)
    GhostStorage.saveBest({
      stageId: 1,
      version: 1,
      sampleRateHz: 25,
      totalTimeMs: 15_000,
      checkpoints: [],
      samples: [
        { x: 120, y: 820, tMs: 0 },
        { x: 860, y: 180, tMs: 15_000 },
      ],
    });
    const rivalClient = {
      schema: () => ({
        rpc: vi.fn().mockResolvedValue({
          data: [
            {
              rank: 1,
              user_id: 'rival-user-1',
              stage_key: 'stage_1',
              best_time_ms: 9000,
              peak_heat: 0.4,
              near_miss_count: 1,
              ghost_frames: encodeCompactJson({
                stageId: 1,
                version: 1,
                sampleRateHz: 25,
                totalTimeMs: 9000,
                checkpoints: [],
                samples: [
                  { x: 120, y: 820, tMs: 0 },
                  { x: 860, y: 180, tMs: 9000 },
                ],
              }),
              updated_at: '2026-12-26T00:00:00.000Z',
              is_self: false,
            },
          ],
          error: null,
        }),
      }),
    } as unknown as SupabaseUnlockClient;

    render(<FireFingerStage supabaseClient={rivalClient} />);
    fireEvent.click(screen.getByTestId('open-leaderboard'));
    await waitFor(() => {
      expect(screen.getByTestId('race-ghost-btn-1')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId('race-ghost-btn-1'));
    fireEvent.click(screen.getByTestId('open-leaderboard'));
    await waitFor(() => {
      expect(screen.getByTestId('clear-rival-ghost')).toHaveTextContent('Use Local PB');
    });
    fireEvent.click(screen.getByTestId('clear-rival-ghost'));

    // Verify clearing without local PB on Stage 2 renders "Use Default Ghost"
    fireEvent.click(screen.getByTestId('stage-btn-2'));
    fireEvent.click(screen.getByTestId('open-leaderboard'));
    await waitFor(() => {
      expect(screen.getByTestId('race-ghost-btn-1')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId('race-ghost-btn-1'));
    fireEvent.click(screen.getByTestId('open-leaderboard'));
    await waitFor(() => {
      expect(screen.getByTestId('clear-rival-ghost')).toHaveTextContent('Use Default Ghost');
    });
  });
});
