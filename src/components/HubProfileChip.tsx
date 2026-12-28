import React from 'react';
import {
  HUB_PROFILE_SETTINGS_URL,
  buildHubSignInUrl,
  type HubPlayerProfile,
} from '../auth/hubProfile';

export interface HubProfileChipProps {
  profile: HubPlayerProfile | null;
  onOpenSettings: () => void;
}

export const HubProfileChip: React.FC<HubProfileChipProps> = ({
  profile,
  onOpenSettings,
}) => {
  return (
    <div className="flex items-center gap-1.5" data-testid="hub-profile-chip">
      {profile ? (
        <a
          href={HUB_PROFILE_SETTINGS_URL}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="hub-profile-link"
          title={`Open SunShade Hub profile (${profile.citizenTier})`}
          className="flex items-center gap-1.5 rounded-md border border-cyan-500/35 bg-slate-900 px-2 py-1 text-xs font-bold text-slate-100 hover:border-cyan-400 hover:bg-slate-800 transition-colors"
        >
          {profile.avatarUrl ? (
            <img
              src={profile.avatarUrl}
              alt=""
              className="h-5 w-5 rounded-full object-cover border border-cyan-400/50"
            />
          ) : (
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-cyan-500/20 text-[10px] font-black text-cyan-300">
              {profile.displayName.slice(0, 1).toUpperCase()}
            </span>
          )}
          <span className="hidden max-w-[110px] truncate sm:inline">{profile.displayName}</span>
          <span className="hidden rounded bg-cyan-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase text-cyan-300 md:inline">
            {profile.citizenTier}
          </span>
        </a>
      ) : (
        <a
          href={buildHubSignInUrl()}
          data-testid="hub-signin-link"
          className="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-cyan-300 hover:border-cyan-400 hover:bg-slate-700 transition-colors"
        >
          Sign in with SunShade Hub
        </a>
      )}

      <button
        type="button"
        onClick={onOpenSettings}
        data-testid="open-game-settings"
        aria-label="Open game settings"
        className="rounded-md bg-slate-800 px-2 py-1 text-xs font-bold text-slate-200 hover:bg-slate-700 transition-colors"
      >
        Settings
      </button>
    </div>
  );
};
