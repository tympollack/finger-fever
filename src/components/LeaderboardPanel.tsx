import React from 'react';
import type { LeaderboardEntry } from '../leaderboard';

export interface LeaderboardPanelProps {
  stageName: string;
  entries: readonly LeaderboardEntry[];
  loading: boolean;
  error: string | null;
  selectedRivalUserId: string | null;
  hasLocalPb?: boolean;
  onSelectRival: (entry: LeaderboardEntry | null) => void;
  onRefresh: () => void;
  onClose: () => void;
}

function formatMs(ms: number): string {
  return `${(ms / 1000).toFixed(2)}s`;
}

export const LeaderboardPanel: React.FC<LeaderboardPanelProps> = ({
  stageName,
  entries,
  loading,
  error,
  selectedRivalUserId,
  hasLocalPb = false,
  onSelectRival,
  onRefresh,
  onClose,
}) => {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-sm"
      data-testid="leaderboard-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Time-Trial Leaderboard"
    >
      <div className="flex max-h-[85dvh] w-full max-w-xl flex-col rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl overflow-hidden">
        <header className="flex items-center justify-between gap-2 border-b border-slate-800 px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="text-base font-black uppercase tracking-wider text-violet-300">
              Time-Trial Leaderboard
            </h2>
            <p className="truncate text-xs text-slate-400">{stageName}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onRefresh}
              data-testid="leaderboard-refresh"
              className="rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-bold uppercase text-slate-200 hover:bg-slate-700"
            >
              Refresh
            </button>
            <button
              type="button"
              onClick={onClose}
              data-testid="leaderboard-close"
              className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-bold uppercase text-slate-200 hover:bg-slate-700"
            >
              Close
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto p-4">
          {selectedRivalUserId && (
            <div className="mb-3 flex items-center justify-between rounded-lg border border-violet-500/40 bg-violet-500/10 px-3 py-2 text-xs">
              <span className="text-violet-200 font-semibold">
                Custom rival ghost active
              </span>
              <button
                type="button"
                onClick={() => onSelectRival(null)}
                data-testid="clear-rival-ghost"
                className="font-bold uppercase text-violet-300 hover:text-white"
              >
                {hasLocalPb ? 'Use Local PB' : 'Use Default Ghost'}
              </button>
            </div>
          )}

          {loading ? (
            <div className="py-10 text-center text-xs text-slate-400">
              Loading leaderboard…
            </div>
          ) : error ? (
            <div
              data-testid="leaderboard-error"
              className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-center text-xs text-rose-200"
            >
              {error}
            </div>
          ) : entries.length === 0 ? (
            <div
              data-testid="leaderboard-empty"
              className="rounded-xl border border-slate-800 bg-slate-950/60 p-6 text-center space-y-1.5"
            >
              <div className="text-sm font-bold text-slate-200">No recorded times yet</div>
              <p className="text-xs text-slate-400">
                Sign in with SunShade Hub to compete globally, or enable the offline sandbox adapter with{' '}
                <code className="text-cyan-300">VITE_USE_MOCK_LEADERBOARD=true</code>.
              </p>
            </div>
          ) : (
            <ul className="space-y-2" data-testid="leaderboard-list">
              {entries.map((entry) => {
                const isSelected = selectedRivalUserId === entry.userId;
                return (
                  <li
                    key={`${entry.userId}-${entry.rank}`}
                    data-testid={`leaderboard-row-${entry.rank}`}
                    className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 ${
                      entry.isSelf
                        ? 'border-cyan-500/50 bg-cyan-500/10'
                        : 'border-slate-800 bg-slate-950/60'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="w-7 text-center font-mono text-xs font-black text-amber-300">
                        #{entry.rank}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-bold text-white">
                          {entry.displayName}
                        </div>
                        <div className="font-mono text-[11px] text-slate-400">
                          Peak {Math.round(entry.peakHeat * 100)}% · {entry.nearMissCount} near-miss
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="font-mono text-sm font-black text-emerald-300">
                        {formatMs(entry.bestTimeMs)}
                      </span>
                      {entry.ghostPayload && (
                        <button
                          type="button"
                          onClick={() => onSelectRival(entry)}
                          data-testid={`race-ghost-btn-${entry.rank}`}
                          className={`rounded-lg px-2.5 py-1 text-[11px] font-bold uppercase ${
                            isSelected
                              ? 'bg-violet-500 text-slate-950'
                              : 'bg-slate-800 text-violet-300 hover:bg-violet-500/20'
                          }`}
                        >
                          {isSelected ? 'Racing' : 'Race Ghost'}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};
