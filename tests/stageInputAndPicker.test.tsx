import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { FireFingerStage } from '../src/components/FireFingerStage';
import { GhostStorage } from '../src/ghost';
import { DAILY_STAGE_ID, FIRE_FINGER_STAGES, getTodayChallengeDateKey } from '../src/stages';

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

function mockSvgRect(svg: SVGSVGElement, width = 1000, height = 1000, left = 0, top = 0) {
  vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
    x: left,
    y: top,
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    toJSON: () => {},
  });
}

describe('stage picker daily date isolation', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryLocalStorage());
    vi.restoreAllMocks();
  });

  it('closing the stage picker without selecting keeps the archived shared daily maze', () => {
    const archivedDate = '2020-01-01';
    expect(archivedDate).not.toBe(getTodayChallengeDateKey());

    render(
      <FireFingerStage
        sharedRun={{ stageId: DAILY_STAGE_ID, clearTimeMs: 12345, date: archivedDate }}
      />
    );

    // Dismiss the shared-run overlay via "Play Daily Maze"
    fireEvent.click(screen.getByTestId('shared-run-play-button'));
    expect(screen.getByText(`Daily Maze · ${archivedDate}`)).toBeInTheDocument();

    // Open the picker (previews today's maze) and close it without selecting
    fireEvent.click(screen.getByTestId('open-stage-select'));
    expect(screen.getByTestId('stage-select-modal')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('stage-select-close'));

    // The active arena must still be the archived maze, not today's
    expect(screen.getByText(`Daily Maze · ${archivedDate}`)).toBeInTheDocument();
    expect(
      screen.queryByText(`Daily Maze · ${getTodayChallengeDateKey()}`)
    ).not.toBeInTheDocument();
  });
});

describe('non-square arena input mapping', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryLocalStorage());
    vi.restoreAllMocks();
  });

  it('maps pointer input through the centered square artwork on a wide, short viewport', () => {
    const onStageClear = vi.fn();
    render(<FireFingerStage onStageClear={onStageClear} />);
    const svg = screen.getByTestId('fire-finger-svg') as unknown as SVGSVGElement;

    // 280x240 element: artwork is a centered 240x240 square with 20px horizontal padding
    mockSvgRect(svg, 280, 240);
    const scale = 240 / 1000;
    const offsetX = 20;
    const toClient = (x: number, y: number) => ({
      clientX: offsetX + x * scale,
      clientY: y * scale,
    });

    const path = FIRE_FINGER_STAGES[0].verifiedPath;
    const start = toClient(path[0].x, path[0].y);
    fireEvent.pointerDown(svg, { pointerId: 1, ...start });

    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i];
      const b = path[i + 1];
      for (let s = 1; s <= 6; s++) {
        const alpha = s / 6;
        const pt = toClient(a.x + (b.x - a.x) * alpha, a.y + (b.y - a.y) * alpha);
        fireEvent.pointerMove(svg, { pointerId: 1, ...pt });
      }
    }

    expect(onStageClear).toHaveBeenCalledTimes(1);
  });
});

describe('stationary ghost sampling', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryLocalStorage());
    vi.restoreAllMocks();
  });

  it('records stationary samples during a pause so the replayed ghost stays stopped', async () => {
    const onStageClear = vi.fn();
    render(<FireFingerStage onStageClear={onStageClear} />);
    const svg = screen.getByTestId('fire-finger-svg') as unknown as SVGSVGElement;
    mockSvgRect(svg);

    const path = FIRE_FINGER_STAGES[0].verifiedPath;
    fireEvent.pointerDown(svg, { pointerId: 1, clientX: path[0].x, clientY: path[0].y });

    // Move partway along the first segment, then hold position
    const a = path[0];
    const b = path[1];
    const midX = a.x + (b.x - a.x) * 0.4;
    const midY = a.y + (b.y - a.y) * 0.4;
    for (let s = 1; s <= 4; s++) {
      const alpha = (s / 4) * 0.4;
      fireEvent.pointerMove(svg, {
        pointerId: 1,
        clientX: a.x + (b.x - a.x) * alpha,
        clientY: a.y + (b.y - a.y) * alpha,
      });
    }

    // Pause: let animation frames tick with no pointer movement
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 160));
    });

    // Resume along the verified path to a clean finish
    let resumed = false;
    for (let i = 0; i < path.length - 1; i++) {
      const segA = path[i];
      const segB = path[i + 1];
      for (let s = 1; s <= 6; s++) {
        const alpha = s / 6;
        const x = segA.x + (segB.x - segA.x) * alpha;
        const y = segA.y + (segB.y - segA.y) * alpha;
        if (!resumed && Math.hypot(x - midX, y - midY) < 30) {
          resumed = true;
        }
        if (resumed || i > 0) {
          fireEvent.pointerMove(svg, { pointerId: 1, clientX: x, clientY: y });
        }
      }
    }

    expect(onStageClear).toHaveBeenCalledTimes(1);

    const pb = GhostStorage.loadBest(1);
    expect(pb).not.toBeNull();

    // Measure total stationary span: consecutive samples at the same position
    let stationaryMs = 0;
    for (let i = 1; i < pb!.samples.length; i++) {
      const prev = pb!.samples[i - 1];
      const curr = pb!.samples[i];
      if (Math.hypot(curr.x - prev.x, curr.y - prev.y) < 0.5) {
        stationaryMs += curr.tMs - prev.tMs;
      }
    }
    expect(stationaryMs).toBeGreaterThanOrEqual(80);
  });
});
