import React from 'react';
import { HUB_PROFILE_SETTINGS_URL } from '../auth/hubProfile';
import type {
  FingerFeverLocalSettings,
  HudHandedness,
  TrailIntensity,
} from '../settings/localSettings';
import { AccessibleDialog } from './AccessibleDialog';

export interface GameSettingsDrawerProps {
  settings: FingerFeverLocalSettings;
  onChange: (next: FingerFeverLocalSettings) => void;
  onClose: () => void;
}

export const GameSettingsDrawer: React.FC<GameSettingsDrawerProps> = ({
  settings,
  onChange,
  onClose,
}) => {
  const update = <K extends keyof FingerFeverLocalSettings>(
    key: K,
    value: FingerFeverLocalSettings[K]
  ) => {
    onChange({ ...settings, [key]: value });
  };

  return (
    <AccessibleDialog
      testId="game-settings-drawer"
      ariaLabel="Finger Fever Settings"
      onClose={onClose}
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/75 backdrop-blur-sm"
    >
      <div className="flex h-full w-full max-w-xs flex-col border-l border-slate-800 bg-slate-900 p-5 text-slate-100 shadow-2xl">
        <header className="mb-5 flex items-center justify-between border-b border-slate-800 pb-3">
          <div>
            <h2 className="text-sm font-black uppercase tracking-wider text-cyan-300">
              Game Settings
            </h2>
            <p className="text-[11px] text-slate-400">Stored locally on this device</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            data-testid="close-game-settings"
            className="rounded-lg bg-slate-800 px-2.5 py-1 text-xs font-bold text-slate-200 hover:bg-slate-700"
          >
            Close
          </button>
        </header>

        <div className="flex-1 space-y-5 overflow-y-auto">
          <label className="block space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold uppercase tracking-wider text-slate-300">
                Beat / Audio Volume
              </span>
              <span className="font-mono text-cyan-300">
                {Math.round(settings.beatVolume * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              data-testid="settings-volume-slider"
              value={settings.beatVolume}
              onChange={(e) => update('beatVolume', Number(e.target.value))}
              className="w-full accent-cyan-400"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2.5 text-xs">
            <span className="font-bold uppercase tracking-wider text-slate-200">
              Haptic Feedback
            </span>
            <input
              type="checkbox"
              data-testid="settings-haptics-toggle"
              checked={settings.hapticsEnabled}
              onChange={(e) => update('hapticsEnabled', e.target.checked)}
              className="h-4 w-4 accent-cyan-400"
            />
          </label>

          <div className="space-y-1.5">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-300">
              Trail Intensity
            </div>
            <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-slate-800 bg-slate-950 p-1">
              {(['low', 'normal', 'high'] as TrailIntensity[]).map((level) => (
                <button
                  key={level}
                  type="button"
                  data-testid={`settings-trail-${level}`}
                  onClick={() => update('trailIntensity', level)}
                  className={`rounded-lg py-1.5 text-[11px] font-bold uppercase transition-colors ${
                    settings.trailIntensity === level
                      ? 'bg-cyan-500 text-slate-950'
                      : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  {level}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-300">
              HUD Handedness
            </div>
            <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-800 bg-slate-950 p-1">
              {(['right', 'left'] as HudHandedness[]).map((side) => (
                <button
                  key={side}
                  type="button"
                  data-testid={`settings-handed-${side}`}
                  onClick={() => update('handedness', side)}
                  className={`rounded-lg py-1.5 text-[11px] font-bold uppercase transition-colors ${
                    settings.handedness === side
                      ? 'bg-emerald-500 text-slate-950'
                      : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  {side}-Handed
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="mt-5 border-t border-slate-800 pt-4">
          <a
            href={HUB_PROFILE_SETTINGS_URL}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="drawer-hub-profile-link"
            className="flex w-full items-center justify-center rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-cyan-300 hover:bg-cyan-500/20"
          >
            Manage Account on SunShade Hub ↗
          </a>
        </div>
      </div>
    </AccessibleDialog>
  );
};
