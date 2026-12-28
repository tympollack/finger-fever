import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  createDefaultHubClientFromEnv,
  subscribeHubAuthUserId,
} from './achievements/hubProfileSync';
import { trackFeverEvent, trackFeverPageview } from './analytics/feverAnalytics';
import {
  isAudioMuted,
  playButtonClick,
  setAudioMasterVolume,
  toggleAudioMute,
  unlockGameAudio,
} from './audio/gameAudio';
import { loadHubPlayerProfile, type HubPlayerProfile } from './auth/hubProfile';
import { ArcadeStage } from './components/ArcadeStage';
import { FireFingerStage } from './components/FireFingerStage';
import { GameSettingsDrawer } from './components/GameSettingsDrawer';
import { HubProfileChip } from './components/HubProfileChip';
import { fetchFingerFeverPublicConfig } from './leaderboard';
import { parseSharedRunFromSearch, type SharedRunResult } from './links/shareLinks';
import {
  loadLocalSettings,
  saveLocalSettings,
  type FingerFeverLocalSettings,
} from './settings/localSettings';

type GameMode = 'rhythm' | 'maze';

export const App: React.FC = () => {
  const [sharedRun, setSharedRun] = useState<SharedRunResult | null>(() => {
    if (typeof window === 'undefined') {
      return null;
    }
    return parseSharedRunFromSearch(window.location.search);
  });
  const [mode, setMode] = useState<GameMode>(() => (sharedRun ? 'maze' : 'rhythm'));
  const [muted, setMuted] = useState<boolean>(() => isAudioMuted());
  const [localSettings, setLocalSettings] = useState<FingerFeverLocalSettings>(() =>
    loadLocalSettings()
  );
  const [showSettings, setShowSettings] = useState(false);
  const [hubProfile, setHubProfile] = useState<HubPlayerProfile | null>(null);
  const [tutorialVersion, setTutorialVersion] = useState<number>(1);
  const hubClient = useMemo(() => createDefaultHubClientFromEnv(), []);
  const appShellRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (appShellRef.current) {
      if (showSettings) {
        appShellRef.current.setAttribute('inert', '');
      } else {
        appShellRef.current.removeAttribute('inert');
      }
    }
  }, [showSettings]);

  useEffect(() => {
    trackFeverPageview('/');
  }, []);

  useEffect(() => {
    setAudioMasterVolume(localSettings.beatVolume);
  }, [localSettings.beatVolume]);

  useEffect(() => {
    let cancelled = false;
    const refreshProfile = () => {
      void loadHubPlayerProfile(hubClient).then((profile) => {
        if (!cancelled) {
          setHubProfile(profile);
        }
      });
    };
    refreshProfile();
    const unsubAuth = subscribeHubAuthUserId(hubClient, () => {
      refreshProfile();
    });
    void fetchFingerFeverPublicConfig(hubClient).then((config) => {
      if (!cancelled && config?.tutorial_version) {
        setTutorialVersion(config.tutorial_version);
      }
    });
    return () => {
      cancelled = true;
      unsubAuth();
    };
  }, [hubClient]);

  const handleSettingsChange = (next: FingerFeverLocalSettings) => {
    setLocalSettings(next);
    saveLocalSettings(next);
  };

  const switchMode = (next: GameMode) => {
    unlockGameAudio();
    playButtonClick();
    if (sharedRun) {
      setSharedRun(null);
    }
    setMode(next);
    trackFeverEvent('mode_switch', { mode: next });
  };

  const handleToggleMute = () => {
    unlockGameAudio();
    const nextMuted = toggleAudioMute();
    setMuted(nextMuted);
    if (!nextMuted) {
      playButtonClick();
    }
  };

  return (
    <main className="w-full h-dvh overflow-hidden flex flex-col bg-slate-950">
      <div ref={appShellRef} className="flex flex-1 min-h-0 flex-col overflow-hidden">
      <nav
        className={`z-50 shrink-0 flex flex-wrap items-center justify-between gap-2 py-2 px-3 bg-slate-950/95 border-b border-slate-800 ${
          localSettings.handedness === 'left' ? 'flex-row-reverse' : 'flex-row'
        }`}
        aria-label="Game Mode Switcher"
        data-testid="mode-switcher"
      >
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => switchMode('maze')}
            data-testid="mode-maze-button"
            className={`px-3 py-1 rounded-md text-xs font-bold uppercase tracking-wider transition-colors ${
              mode === 'maze'
                ? 'bg-cyan-500 text-slate-950'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            Fire Finger Maze
          </button>
          <button
            type="button"
            onClick={() => switchMode('rhythm')}
            data-testid="mode-rhythm-button"
            className={`px-3 py-1 rounded-md text-xs font-bold uppercase tracking-wider transition-colors ${
              mode === 'rhythm'
                ? 'bg-emerald-500 text-slate-950'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            Rhythm Rush
          </button>
          <button
            type="button"
            onClick={handleToggleMute}
            data-testid="audio-mute-toggle"
            aria-pressed={muted}
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            className="px-2.5 py-1 rounded-md text-xs font-bold uppercase tracking-wider bg-slate-800 text-slate-300 hover:bg-slate-700 transition-colors"
          >
            {muted ? 'Muted' : 'SFX On'}
          </button>
        </div>

        <HubProfileChip
          profile={hubProfile}
          onOpenSettings={() => setShowSettings(true)}
        />
      </nav>

      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {mode === 'maze' ? (
          <FireFingerStage
            supabaseClient={hubClient}
            hapticsEnabled={localSettings.hapticsEnabled}
            trailIntensity={localSettings.trailIntensity}
            initialStageId={sharedRun?.stageId}
            sharedRun={sharedRun}
            onDismissSharedRun={() => setSharedRun(null)}
          />
        ) : (
          <ArcadeStage tutorialVersion={tutorialVersion} />
        )}
      </div>
      </div>

      {showSettings && (
        <GameSettingsDrawer
          settings={localSettings}
          onChange={handleSettingsChange}
          onClose={() => setShowSettings(false)}
        />
      )}
    </main>
  );
};

export default App;
