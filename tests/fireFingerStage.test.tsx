import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { FireFingerStage } from '../src/components/FireFingerStage';
import { GhostStorage } from '../src/ghost';
import { FIRE_FINGER_STAGES } from '../src/stages';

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

function mockSvgRect(svg: SVGSVGElement) {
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
}

function traceStage1Clear(svg: SVGSVGElement) {
  const path = FIRE_FINGER_STAGES[0].verifiedPath;
  fireEvent.pointerDown(svg, { pointerId: 1, clientX: path[0].x, clientY: path[0].y });
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i];
    const b = path[i + 1];
    const steps = 6;
    for (let s = 1; s <= steps; s++) {
      const alpha = s / steps;
      fireEvent.pointerMove(svg, {
        pointerId: 1,
        clientX: a.x + (b.x - a.x) * alpha,
        clientY: a.y + (b.y - a.y) * alpha,
      });
    }
  }
}

describe('FireFingerStage regression fixes', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryLocalStorage());
    vi.restoreAllMocks();
  });

  it('rejects a direct GO-to-END shortcut drag that skips checkpoints and crosses walls', () => {
    const onStageClear = vi.fn();
    render(<FireFingerStage onStageClear={onStageClear} />);
    const svg = screen.getByTestId('fire-finger-svg') as unknown as SVGSVGElement;
    mockSvgRect(svg);

    fireEvent.pointerDown(svg, { pointerId: 1, clientX: 120, clientY: 820 });
    fireEvent.pointerMove(svg, { pointerId: 1, clientX: 860, clientY: 180 });

    expect(onStageClear).not.toHaveBeenCalled();
    expect(screen.queryByTestId('fire-finger-summary')).not.toBeInTheDocument();
    expect(GhostStorage.loadBest(1)).toBeNull();
    expect(screen.getByTestId('run-warning')).toBeInTheDocument();
  });

  it('completes a valid clear even when localStorage.setItem throws QuotaExceededError', () => {
    vi.stubGlobal('localStorage', {
      get length() { return 0; },
      clear: () => {},
      getItem: () => null,
      key: () => null,
      removeItem: () => {},
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    } satisfies Storage);

    const onStageClear = vi.fn();
    render(<FireFingerStage onStageClear={onStageClear} />);
    const svg = screen.getByTestId('fire-finger-svg') as unknown as SVGSVGElement;
    mockSvgRect(svg);

    traceStage1Clear(svg);

    expect(onStageClear).toHaveBeenCalledTimes(1);
    expect(onStageClear.mock.calls[0][0].savedNewPb).toBe(false);
    expect(screen.getByTestId('fire-finger-summary')).toBeInTheDocument();
  });

  it('ignores a second pointer touching and lifting during an active drag', () => {
    const onStageClear = vi.fn();
    render(<FireFingerStage onStageClear={onStageClear} />);
    const svg = screen.getByTestId('fire-finger-svg') as unknown as SVGSVGElement;
    mockSvgRect(svg);

    const path = FIRE_FINGER_STAGES[0].verifiedPath;
    fireEvent.pointerDown(svg, { pointerId: 1, clientX: path[0].x, clientY: path[0].y });
    fireEvent.pointerMove(svg, { pointerId: 1, clientX: path[1].x, clientY: path[1].y });

    // Second finger touches & lifts
    fireEvent.pointerDown(svg, { pointerId: 2, clientX: 500, clientY: 500 });
    fireEvent.pointerMove(svg, { pointerId: 2, clientX: 860, clientY: 180 });
    fireEvent.pointerUp(svg, { pointerId: 2, clientX: 860, clientY: 180 });
    expect(onStageClear).not.toHaveBeenCalled();

    // Original pointer finishes cleanly (stepping smoothly through checkpoints)
    for (let i = 1; i < path.length - 1; i++) {
      const a = path[i];
      const b = path[i + 1];
      for (let s = 1; s <= 6; s++) {
        const alpha = s / 6;
        fireEvent.pointerMove(svg, {
          pointerId: 1,
          clientX: a.x + (b.x - a.x) * alpha,
          clientY: a.y + (b.y - a.y) * alpha,
        });
      }
    }
    expect(onStageClear).toHaveBeenCalledTimes(1);
  });

  it('refreshes the rival ghost to the newly saved personal best on Retry', () => {
    const onStageClear = vi.fn();
    render(<FireFingerStage onStageClear={onStageClear} />);
    const svg = screen.getByTestId('fire-finger-svg') as unknown as SVGSVGElement;
    mockSvgRect(svg);

    // First run completes instantly in jsdom (~0-10ms), beating baseline and saving PB
    traceStage1Clear(svg);
    expect(onStageClear).toHaveBeenCalledTimes(1);
    const firstSummary = onStageClear.mock.calls[0][0];
    expect(firstSummary.savedNewPb).toBe(true);
    expect(firstSummary.ghostDeltaMs).toBeLessThan(-1000);

    // Click Retry -> second run compares against the newly saved fast PB (not baseline!)
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    traceStage1Clear(svg);
    expect(onStageClear).toHaveBeenCalledTimes(2);
    const secondSummary = onStageClear.mock.calls[1][0];
    expect(Math.abs(secondSummary.ghostDeltaMs)).toBeLessThan(1000);
  });
});
