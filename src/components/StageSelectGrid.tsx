import React from 'react';
import { GhostStorage } from '../ghost';
import type { StageDefinition } from '../stages';

export interface StageSelectGridProps {
  stages: readonly StageDefinition[];
  dailyStage: StageDefinition;
  activeStageKey: string;
  onSelectStage: (stageId: number) => void;
  onSelectDaily: () => void;
  onClose: () => void;
}

const DIFFICULTY_STYLES: Record<StageDefinition['difficulty'], string> = {
  easy: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30',
  medium: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/30',
  hard: 'bg-amber-500/20 text-amber-300 border-amber-500/30',
  expert: 'bg-rose-500/20 text-rose-300 border-rose-500/30',
};

function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(2)}s`;
}

export const StageSelectGrid: React.FC<StageSelectGridProps> = ({
  stages,
  dailyStage,
  activeStageKey,
  onSelectStage,
  onSelectDaily,
  onClose,
}) => {
  const dailyKey = dailyStage.stageKey ?? `daily:${dailyStage.seed ?? ''}`;
  const dailyPb = GhostStorage.loadBest(dailyStage.id, dailyKey);
  const isDailyActive = activeStageKey === dailyKey;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-sm"
      data-testid="stage-select-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Select Stage"
    >
      <div className="flex max-h-[90dvh] w-full max-w-3xl flex-col rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl overflow-hidden">
        <header className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div>
            <h2 className="text-base font-black uppercase tracking-wider text-cyan-300">
              Campaign &amp; Daily Mazes
            </h2>
            <p className="text-xs text-slate-400">
              15 handcrafted tracks + deterministic daily challenge
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            data-testid="stage-select-close"
            className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-bold uppercase text-slate-200 hover:bg-slate-700"
          >
            Close
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Daily Challenge Card */}
          <section
            data-testid="daily-challenge-card"
            className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 ${
              isDailyActive
                ? 'border-amber-400 bg-amber-500/10'
                : 'border-amber-500/35 bg-gradient-to-r from-amber-500/10 via-slate-900 to-rose-500/10'
            }`}
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-amber-300">
                  Daily Challenge
                </span>
                <span className="text-[11px] font-mono text-slate-400">
                  Seed: {dailyStage.seed}
                </span>
              </div>
              <div className="text-sm font-black text-white">{dailyStage.name}</div>
              <div className="text-xs text-slate-300">
                {dailyStage.subtitle} · Par {formatSeconds(dailyStage.parTimeMs)}
                {dailyPb ? ` · PB ${formatSeconds(dailyPb.totalTimeMs)}` : ''}
              </div>
            </div>
            <button
              type="button"
              onClick={onSelectDaily}
              data-testid="play-daily-button"
              className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-black uppercase tracking-wider text-slate-950 hover:bg-amber-400"
            >
              Play Daily
            </button>
          </section>

          {/* 15-Stage Campaign Grid */}
          <section>
            <h3 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-slate-400">
              Campaign Tracks (1–{stages.length})
            </h3>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {stages.map((s) => {
                const key = s.stageKey ?? `stage_${s.id}`;
                const active = activeStageKey === key;
                const pb = GhostStorage.loadBest(s.id);
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => onSelectStage(s.id)}
                    data-testid={`stage-card-${s.id}`}
                    className={`flex flex-col items-start gap-1.5 rounded-xl border p-3 text-left transition-colors ${
                      active
                        ? 'border-cyan-400 bg-cyan-500/15'
                        : 'border-slate-800 bg-slate-950/60 hover:border-slate-600 hover:bg-slate-800/70'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="text-xs font-black text-white">S{s.id}</span>
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${DIFFICULTY_STYLES[s.difficulty]}`}
                      >
                        {s.difficulty}
                      </span>
                    </div>
                    <div className="w-full truncate text-xs font-bold text-slate-100">
                      {s.name.replace(/^Stage \d+:\s*/, '')}
                    </div>
                    <div className="flex w-full items-center justify-between text-[11px] font-mono text-slate-400">
                      <span>Par {formatSeconds(s.parTimeMs)}</span>
                      <span className={pb ? 'text-emerald-400 font-bold' : 'text-slate-500'}>
                        {pb ? `PB ${formatSeconds(pb.totalTimeMs)}` : 'No PB'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
