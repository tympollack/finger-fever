import React, { useEffect, useState } from 'react';
import { trackFeverEvent, trackFeverPageview } from './analytics/feverAnalytics';
import {
  isAudioMuted,
  playButtonClick,
  toggleAudioMute,
  unlockGameAudio,
} from './audio/gameAudio';
import { ArcadeStage } from './components/ArcadeStage';
import { FireFingerStage } from './components/FireFingerStage';
import { parseSharedRunFromSearch, type SharedRunResult } from './links/shareLinks';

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

  useEffect(() => {
    trackFeverPageview('/');
  }, []);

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
      <nav
        className="z-50 shrink-0 flex items-center justify-center gap-2 py-2 px-4 bg-slate-950/95 border-b border-slate-800"
        aria-label="Game Mode Switcher"
        data-testid="mode-switcher"
      >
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
          className="ml-2 px-2.5 py-1 rounded-md text-xs font-bold uppercase tracking-wider bg-slate-800 text-slate-300 hover:bg-slate-700 transition-colors"
        >
          {muted ? 'Muted' : 'SFX On'}
        </button>
      </nav>

      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {mode === 'maze' ? (
          <FireFingerStage
            initialStageId={sharedRun?.stageId}
            sharedRun={sharedRun}
            onDismissSharedRun={() => setSharedRun(null)}
          />
        ) : (
          <ArcadeStage />
        )}
      </div>
    </main>
  );
};

export default App;
