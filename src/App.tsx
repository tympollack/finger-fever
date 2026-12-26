import React, { useState } from 'react';
import { ArcadeStage } from './components/ArcadeStage';
import { FireFingerStage } from './components/FireFingerStage';

type GameMode = 'rhythm' | 'maze';

export const App: React.FC = () => {
  const [mode, setMode] = useState<GameMode>('rhythm');

  return (
    <main className="w-full h-dvh overflow-hidden flex flex-col bg-slate-950">
      <nav
        className="z-50 shrink-0 flex items-center justify-center gap-2 py-2 px-4 bg-slate-950/95 border-b border-slate-800"
        aria-label="Game Mode Switcher"
        data-testid="mode-switcher"
      >
        <button
          type="button"
          onClick={() => setMode('maze')}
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
          onClick={() => setMode('rhythm')}
          data-testid="mode-rhythm-button"
          className={`px-3 py-1 rounded-md text-xs font-bold uppercase tracking-wider transition-colors ${
            mode === 'rhythm'
              ? 'bg-emerald-500 text-slate-950'
              : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
          }`}
        >
          Rhythm Rush
        </button>
      </nav>

      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {mode === 'maze' ? <FireFingerStage /> : <ArcadeStage />}
      </div>
    </main>
  );
};

export default App;
