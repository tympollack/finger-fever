import React from 'react';
import type { HubProfileBadge } from '../achievements/hubProfileSync';

export interface HubProfileBadgesProps {
  badges: readonly HubProfileBadge[];
  totalPoints?: number;
}

export const HubProfileBadges: React.FC<HubProfileBadgesProps> = ({
  badges,
  totalPoints,
}) => {
  const computedTotal =
    totalPoints ??
    badges.reduce((sum, badge) => sum + (badge.points || 0), 0);

  return (
    <section
      className="rounded-xl border border-slate-800 bg-slate-900/80 p-4 text-slate-100"
      data-testid="hub-profile-badges"
      aria-label="Unlocked Achievements"
    >
      <header className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-black uppercase tracking-wider text-cyan-300">
          Hub Profile Badges
        </h2>
        <span
          className="rounded-full bg-amber-500/20 px-2.5 py-0.5 text-xs font-bold text-amber-300"
          data-testid="hub-profile-total-points"
        >
          {computedTotal} pts
        </span>
      </header>

      {badges.length === 0 ? (
        <p className="text-xs text-slate-400" data-testid="hub-profile-empty">
          No achievements unlocked yet.
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {badges.map((badge) => (
            <li
              key={badge.key}
              data-testid={`hub-badge-${badge.key}`}
              data-app-id={badge.appId}
              data-points={badge.points}
              className="flex items-start gap-2.5 rounded-lg border border-slate-800 bg-slate-950/70 p-2.5"
            >
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-cyan-500/15 text-xs font-bold text-cyan-300">
                {badge.icon ?? '★'}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-bold text-white">
                    {badge.name}
                  </span>
                  <span className="shrink-0 text-[11px] font-mono text-amber-300">
                    +{badge.points}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400">{badge.description}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
