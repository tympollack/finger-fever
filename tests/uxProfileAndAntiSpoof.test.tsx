import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ArcadeStage } from '../src/components/ArcadeStage';
import { FireFingerStage } from '../src/components/FireFingerStage';
import { GameSettingsDrawer } from '../src/components/GameSettingsDrawer';
import { HubProfileChip } from '../src/components/HubProfileChip';
import {
  DEFAULT_LOCAL_SETTINGS,
  markRhythmTutorialSeen,
  shouldShowRhythmTutorial,
} from '../src/settings/localSettings';
import { loadHubPlayerProfile, parseNativePkceCallback } from '../src/auth/hubProfile';
import { CAMPAIGN_STAGES } from '../src/stages';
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
  const path = CAMPAIGN_STAGES[0].verifiedPath;
  fireEvent.pointerDown(svg, { pointerId: 1, clientX: path[0].x, clientY: path[0].y });
  for (let i = 0; i < path.length - 1; i++) {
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
}

describe('STORY-FF-UX-PROFILE-AND-ANTI-SPOOF', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryLocalStorage());
    vi.restoreAllMocks();
  });

  it('auto-opens Rhythm Rush tutorial on first entry, persists dismissal, reopens on version bump & ? click', () => {
    const { unmount } = render(<ArcadeStage tutorialVersion={1} />);
    expect(screen.getByTestId('rhythm-tutorial-modal')).toBeInTheDocument();
    expect(screen.getByTestId('rhythm-tutorial-dismiss')).toHaveTextContent(
      'Got it — Play Rhythm Rush'
    );

    fireEvent.click(screen.getByTestId('rhythm-tutorial-dismiss'));
    expect(screen.queryByTestId('rhythm-tutorial-modal')).not.toBeInTheDocument();
    expect(shouldShowRhythmTutorial(1)).toBe(false);
    expect(shouldShowRhythmTutorial(2)).toBe(true);

    // Reopen via ? button
    fireEvent.click(screen.getByTestId('rhythm-tutorial-reopen'));
    expect(screen.getByTestId('rhythm-tutorial-modal')).toBeInTheDocument();
    unmount();

    // Version 1 does not auto-open after dismissal
    const second = render(<ArcadeStage tutorialVersion={1} />);
    expect(screen.queryByTestId('rhythm-tutorial-modal')).not.toBeInTheDocument();
    second.unmount();

    // Version 2 re-opens automatically
    render(<ArcadeStage tutorialVersion={2} />);
    expect(screen.getByTestId('rhythm-tutorial-modal')).toBeInTheDocument();
    markRhythmTutorialSeen(2);
    expect(shouldShowRhythmTutorial(2)).toBe(false);
  });

  it('parses native PKCE deep links, loads Hub profile, and renders guest/signed-in states', async () => {
    expect(
      parseNativePkceCallback('sunshade-ff://login-callback?code=abc123&state=xyz')
    ).toEqual({ code: 'abc123', state: 'xyz' });
    expect(parseNativePkceCallback('https://evil.example/?code=abc123')).toBeNull();

    const mockClient = {
      auth: {
        getSession: vi.fn().mockResolvedValue({
          data: { session: { user: { id: 'user-hub-1', email: 'pilot@sunshade.icu' } } },
          error: null,
        }),
      },
      schema: () => ({
        from: () => ({
          select: () => ({
            eq: () => ({
              maybeSingle: vi.fn().mockResolvedValue({
                data: {
                  display_name: 'Nova Pilot',
                  avatar_url: 'https://cdn.sunshade.icu/avatar.png',
                  citizen_tier: 'Founder',
                  is_verified: true,
                },
                error: null,
              }),
            }),
          }),
        }),
      }),
    } as unknown as SupabaseUnlockClient;

    const profile = await loadHubPlayerProfile(mockClient);
    expect(profile?.displayName).toBe('Nova Pilot');
    expect(profile?.citizenTier).toBe('Founder');
    expect(profile?.isVerified).toBe(true);

    const { rerender } = render(<HubProfileChip profile={null} onOpenSettings={() => {}} />);
    expect(screen.getByTestId('hub-signin-link')).toHaveTextContent('Sign in with SunShade Hub');

    rerender(<HubProfileChip profile={profile} onOpenSettings={() => {}} />);
    expect(screen.getByTestId('hub-profile-link')).toHaveAttribute(
      'href',
      'https://hub.sunshade.icu/settings/profile'
    );
    expect(screen.getByText('Nova Pilot')).toBeInTheDocument();
  });

  it('updates game-scoped settings drawer preferences cleanly', () => {
    const onChange = vi.fn();
    render(
      <GameSettingsDrawer
        settings={DEFAULT_LOCAL_SETTINGS}
        onChange={onChange}
        onClose={() => {}}
      />
    );
    fireEvent.click(screen.getByTestId('settings-haptics-toggle'));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ hapticsEnabled: false })
    );
    fireEvent.click(screen.getByTestId('settings-trail-high'));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ trailIntensity: 'high' })
    );
    expect(screen.getByTestId('drawer-hub-profile-link')).toHaveAttribute(
      'href',
      'https://hub.sunshade.icu/settings/profile'
    );
  });

  it('surfaces Unverified Time banner on flagged runs and dispatches one-tap Report False Flag', async () => {
    const rpc = vi.fn().mockImplementation(async (name: string) => {
      if (name === 'finger_fever_submit_run') {
        return {
          data: {
            success: true,
            improved: true,
            record_id: 'run-uuid-999',
            best_time_ms: 1160,
            rank: 1,
            total_players: 1,
            verification_status: 'flagged',
            flag_reason: 'BELOW_STAGE_MIN_TIME',
            applied_threshold_ms: 1500,
            enforcement_mode: 'flag',
          },
          error: null,
        };
      }
      if (name === 'finger_fever_report_false_flag') {
        return { data: { success: true, report_id: 'rep-1', status: 'queued' }, error: null };
      }
      return { data: null, error: null };
    });

    const client = {
      schema: () => ({ rpc }),
    } as unknown as SupabaseUnlockClient;

    render(<FireFingerStage supabaseClient={client} hubUserId="user-hub-1" />);
    const svg = screen.getByTestId('fire-finger-svg') as unknown as SVGSVGElement;
    mockSvgRect(svg);

    traceStage1Clear(svg);

    await waitFor(() => {
      expect(screen.getByTestId('unverified-time-banner')).toBeInTheDocument();
    });
    expect(screen.getByTestId('unverified-time-banner')).toHaveTextContent('Unverified Time');
    expect(screen.getByTestId('unverified-time-banner')).toHaveTextContent('1.50s limit');

    fireEvent.click(screen.getByTestId('report-false-flag-button'));
    await waitFor(() => {
      expect(screen.getByTestId('report-false-flag-button')).toHaveTextContent(
        'Reported — Queued for review'
      );
    });
    expect(screen.getByTestId('report-false-flag-button')).toBeDisabled();
    expect(rpc).toHaveBeenCalledWith(
      'finger_fever_report_false_flag',
      expect.objectContaining({
        p_run_id: 'run-uuid-999',
        p_stage_id: 'stage_1',
        p_applied_threshold_ms: 1500,
        p_flag_reason: 'BELOW_STAGE_MIN_TIME',
      })
    );
  });

  it('disables tutorial reopen during active Rhythm Rush rounds and traps focus in dialog', () => {
    markRhythmTutorialSeen(1);
    render(<ArcadeStage tutorialVersion={1} />);
    const helpBtn = screen.getByTestId('rhythm-tutorial-reopen');
    expect(helpBtn).not.toBeDisabled();

    // Opening moves focus inside modal and marks Escape dismiss
    helpBtn.focus();
    fireEvent.click(helpBtn);
    const modal = screen.getByTestId('rhythm-tutorial-modal');
    expect(modal.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('rhythm-tutorial-modal')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(helpBtn);

    // Starting a round disables the ? button so gameplay cannot be interrupted
    fireEvent.click(screen.getByTestId('start-game-button'));
    expect(screen.getByTestId('rhythm-tutorial-reopen')).toBeDisabled();
  });
});
