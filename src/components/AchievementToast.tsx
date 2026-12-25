import React from 'react';
import type { AchievementUnlockEvent } from '@digitalcanopy/achievements';

export interface AchievementToastProps {
  unlock: AchievementUnlockEvent | null;
  onDismiss?: () => void;
}

export const AchievementToast: React.FC<AchievementToastProps> = ({
  unlock,
  onDismiss,
}) => {
  if (!unlock) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="achievement-toast"
      data-achievement-id={unlock.achievementId}
      className="fixed bottom-5 right-5 z-50 flex items-center gap-3 rounded-xl border border-amber-400/60 bg-slate-900/95 px-4 py-3 shadow-2xl shadow-amber-500/20 backdrop-blur-md"
    >
      <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-500/20 text-lg font-black text-amber-300">
        ★
      </div>
      <div className="min-w-0">
        <div className="text-[10px] font-black uppercase tracking-widest text-amber-400">
          Achievement Unlocked · +{unlock.points} pts
        </div>
        <div className="text-sm font-bold text-white">{unlock.name}</div>
        <div className="text-xs text-slate-300">{unlock.description}</div>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss achievement notification"
          className="ml-2 rounded px-2 py-1 text-xs font-bold text-slate-400 hover:bg-slate-800 hover:text-white"
        >
          ×
        </button>
      )}
    </div>
  );
};
