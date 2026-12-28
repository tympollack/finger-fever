import React from 'react';
import { AccessibleDialog } from './AccessibleDialog';

export interface RhythmTutorialModalProps {
  tutorialVersion: number;
  onDismiss: () => void;
}

export const RhythmTutorialModal: React.FC<RhythmTutorialModalProps> = ({
  tutorialVersion,
  onDismiss,
}) => {
  return (
    <AccessibleDialog
      testId="rhythm-tutorial-modal"
      ariaLabelledBy="rhythm-tutorial-title"
      onClose={onDismiss}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-sm"
    >
      <div className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-cyan-500/40 bg-slate-900 shadow-2xl">
        <div className="overflow-y-auto p-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="inline-block rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-black uppercase tracking-widest text-emerald-300">
                Rhythm Rush · v{tutorialVersion}
              </span>
              <h2
                id="rhythm-tutorial-title"
                className="mt-1 text-xl font-black tracking-wide text-white"
              >
                How to Play
              </h2>
            </div>
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Close tutorial"
              className="rounded-lg bg-slate-800 px-2 py-1 text-xs font-bold text-slate-300 hover:bg-slate-700"
            >
              ✕
            </button>
          </div>

          {/* Animated beat/corridor thermal ribbon preview */}
          <div
            className="relative overflow-hidden rounded-xl border border-slate-800 bg-slate-950 p-3"
            aria-hidden="true"
          >
            <svg viewBox="0 0 320 96" className="h-24 w-full">
              {/* Corridor walls */}
              <line x1="16" y1="20" x2="304" y2="20" stroke="#475569" strokeWidth="3" strokeLinecap="round" />
              <line x1="16" y1="76" x2="304" y2="76" stroke="#475569" strokeWidth="3" strokeLinecap="round" />
              {/* Beat window target */}
              <rect
                x="196"
                y="22"
                width="36"
                height="52"
                rx="6"
                fill="#10b981"
                fillOpacity="0.18"
                stroke="#34d399"
                strokeWidth="2"
                strokeDasharray="4 4"
              />
              <circle cx="214" cy="48" r="16" fill="none" stroke="#34d399" strokeWidth="2.5">
                <animate attributeName="r" values="24;10;24" dur="1.4s" repeatCount="indefinite" />
                <animate attributeName="opacity" values="0.35;1;0.35" dur="1.4s" repeatCount="indefinite" />
              </circle>
              {/* Thermal ribbon trail */}
              <path
                d="M 28 48 Q 76 30, 124 48 T 214 48"
                fill="none"
                stroke="url(#ff-tutorial-ribbon)"
                strokeWidth="5"
                strokeLinecap="round"
              />
              <circle cx="214" cy="48" r="7" fill="#22d3ee" stroke="#ffffff" strokeWidth="2">
                <animate attributeName="cx" values="36;214;284;36" dur="2.6s" repeatCount="indefinite" />
              </circle>
              <defs>
                <linearGradient id="ff-tutorial-ribbon" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#22d3ee" />
                  <stop offset="55%" stopColor="#fbbf24" />
                  <stop offset="100%" stopColor="#f43f5e" />
                </linearGradient>
              </defs>
            </svg>
          </div>

          <ul className="space-y-2.5 text-sm text-slate-200">
            <li className="flex items-start gap-2.5">
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-cyan-500/20 text-xs font-black text-cyan-300">
                1
              </span>
              <span>Stay inside the corridor and hit targets right as the shrinking ring meets the beat.</span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-500/20 text-xs font-black text-amber-300">
                2
              </span>
              <span>Manage peak heat to avoid stalling — pace your rhythm to keep control.</span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 text-xs font-black text-emerald-300">
                3
              </span>
              <span>Chain consecutive beat hits for combo multiplier speed and MAXIMUM FEVER.</span>
            </li>
          </ul>
        </div>

        <div className="border-t border-slate-800 bg-slate-950/60 p-4">
          <button
            type="button"
            onClick={onDismiss}
            data-testid="rhythm-tutorial-dismiss"
            className="w-full rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-500 px-4 py-3 text-sm font-black uppercase tracking-wider text-slate-950 hover:from-emerald-400 hover:to-cyan-400"
          >
            Got it — Play Rhythm Rush
          </button>
        </div>
      </div>
    </AccessibleDialog>
  );
};
