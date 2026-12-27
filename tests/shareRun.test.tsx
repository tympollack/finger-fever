import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { App } from '../src/App';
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

describe('Shared run links and clipboard fallback', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryLocalStorage());
    vi.restoreAllMocks();
    window.history.replaceState({}, '', '/');
  });

  afterEach(() => {
    window.history.replaceState({}, '', '/');
    vi.unstubAllGlobals();
  });

  it('opens Maze mode on the shared stage with a read-only banner without saving PB or achievements', () => {
    window.history.replaceState({}, '', '/?stage=3&time=10842');
    render(<App />);

    expect(screen.getByTestId('fire-finger-stage')).toBeInTheDocument();
    const banner = screen.getByTestId('shared-run-banner');
    expect(banner).toHaveTextContent('Shared Run · Stage 3');
    expect(screen.getByTestId('shared-run-time')).toHaveTextContent('10.84s');
    expect(GhostStorage.loadBest(3)).toBeNull();

    // Dismissing lets the player start playing Stage 3 normally
    fireEvent.click(screen.getByTestId('shared-run-play-button'));
    expect(screen.queryByTestId('shared-run-banner')).not.toBeInTheDocument();
    expect(screen.getByText(FIRE_FINGER_STAGES[2].name)).toBeInTheDocument();
  });

  it('shows Copied only when clipboard.writeText succeeds synchronously on click', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    render(<FireFingerStage supabaseClient={null} />);
    const svg = screen.getByTestId('fire-finger-svg') as unknown as SVGSVGElement;
    mockSvgRect(svg);
    traceStage1Clear(svg);

    const shareButton = screen.getByTestId('share-run-button');
    fireEvent.click(shareButton);

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain('stage=1');
    expect(writeText.mock.calls[0][0]).toContain('time=');

    await waitFor(() => {
      expect(screen.getByTestId('share-run-button')).toHaveTextContent('Copied');
    });
    expect(screen.queryByTestId('share-url-input')).not.toBeInTheDocument();
  });

  it('does not show Copied and exposes a selectable URL input when clipboard.writeText rejects', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('NotAllowedError'));
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    render(<FireFingerStage supabaseClient={null} />);
    const svg = screen.getByTestId('fire-finger-svg') as unknown as SVGSVGElement;
    mockSvgRect(svg);
    traceStage1Clear(svg);

    fireEvent.click(screen.getByTestId('share-run-button'));

    await waitFor(() => {
      expect(screen.getByTestId('share-url-input')).toBeInTheDocument();
    });
    expect(screen.getByTestId('share-run-button')).not.toHaveTextContent('Copied');
    const urlInput = screen.getByTestId('share-url-input') as HTMLInputElement;
    expect(urlInput.readOnly).toBe(true);
    expect(urlInput.value).toContain('stage=1');
    expect(urlInput.value).toContain('time=');
  });

  it('exposes a selectable URL input when navigator.clipboard is unavailable', () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: undefined,
      configurable: true,
    });

    render(<FireFingerStage supabaseClient={null} />);
    const svg = screen.getByTestId('fire-finger-svg') as unknown as SVGSVGElement;
    mockSvgRect(svg);
    traceStage1Clear(svg);

    fireEvent.click(screen.getByTestId('share-run-button'));

    expect(screen.getByTestId('share-run-button')).not.toHaveTextContent('Copied');
    const urlInput = screen.getByTestId('share-url-input') as HTMLInputElement;
    expect(urlInput.value).toContain('stage=1');
    expect(urlInput.value).toContain('time=');
  });
});
