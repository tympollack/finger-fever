export type TrailIntensity = 'low' | 'normal' | 'high';
export type HudHandedness = 'right' | 'left';

export interface FingerFeverLocalSettings {
  beatVolume: number; // 0..1
  hapticsEnabled: boolean;
  trailIntensity: TrailIntensity;
  handedness: HudHandedness;
}

export interface RhythmTutorialState {
  has_seen_rhythm_rush_tutorial: boolean;
  rhythm_rush_tutorial_version: number;
}

const SETTINGS_STORAGE_KEY = 'fire_finger:local_settings:v1';
const TUTORIAL_SEEN_KEY = 'has_seen_rhythm_rush_tutorial';
const TUTORIAL_VERSION_KEY = 'rhythm_rush_tutorial_version';

export const DEFAULT_LOCAL_SETTINGS: FingerFeverLocalSettings = {
  beatVolume: 0.7,
  hapticsEnabled: true,
  trailIntensity: 'normal',
  handedness: 'right',
};

function getStorage(): Storage | null {
  try {
    if (
      typeof localStorage !== 'undefined' &&
      localStorage !== null &&
      typeof localStorage.getItem === 'function' &&
      typeof localStorage.setItem === 'function'
    ) {
      return localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function loadLocalSettings(): FingerFeverLocalSettings {
  const storage = getStorage();
  if (!storage) return { ...DEFAULT_LOCAL_SETTINGS };
  try {
    const raw = storage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_LOCAL_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<FingerFeverLocalSettings>;
    const beatVolume =
      typeof parsed.beatVolume === 'number' && Number.isFinite(parsed.beatVolume)
        ? Math.min(1, Math.max(0, parsed.beatVolume))
        : DEFAULT_LOCAL_SETTINGS.beatVolume;
    const hapticsEnabled =
      typeof parsed.hapticsEnabled === 'boolean'
        ? parsed.hapticsEnabled
        : DEFAULT_LOCAL_SETTINGS.hapticsEnabled;
    const trailIntensity: TrailIntensity =
      parsed.trailIntensity === 'low' ||
      parsed.trailIntensity === 'normal' ||
      parsed.trailIntensity === 'high'
        ? parsed.trailIntensity
        : DEFAULT_LOCAL_SETTINGS.trailIntensity;
    const handedness: HudHandedness =
      parsed.handedness === 'left' || parsed.handedness === 'right'
        ? parsed.handedness
        : DEFAULT_LOCAL_SETTINGS.handedness;
    return { beatVolume, hapticsEnabled, trailIntensity, handedness };
  } catch {
    return { ...DEFAULT_LOCAL_SETTINGS };
  }
}

export function saveLocalSettings(settings: FingerFeverLocalSettings): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors.
  }
}

export function loadRhythmTutorialState(): RhythmTutorialState {
  const storage = getStorage();
  if (!storage) {
    return {
      has_seen_rhythm_rush_tutorial: false,
      rhythm_rush_tutorial_version: 0,
    };
  }
  const seen = storage.getItem(TUTORIAL_SEEN_KEY) === 'true';
  const rawVer = Number(storage.getItem(TUTORIAL_VERSION_KEY));
  const version = Number.isInteger(rawVer) && rawVer > 0 ? rawVer : 0;
  return {
    has_seen_rhythm_rush_tutorial: seen,
    rhythm_rush_tutorial_version: version,
  };
}

export function shouldShowRhythmTutorial(
  currentTutorialVersion: number,
  state: RhythmTutorialState = loadRhythmTutorialState()
): boolean {
  const targetVersion = Math.max(1, Math.floor(currentTutorialVersion || 1));
  if (!state.has_seen_rhythm_rush_tutorial) {
    return true;
  }
  return state.rhythm_rush_tutorial_version < targetVersion;
}

export function markRhythmTutorialSeen(version: number): void {
  const storage = getStorage();
  if (!storage) return;
  const cleanVersion = Math.max(1, Math.floor(version || 1));
  try {
    storage.setItem(TUTORIAL_SEEN_KEY, 'true');
    storage.setItem(TUTORIAL_VERSION_KEY, String(cleanVersion));
  } catch {
    // Ignore storage quota errors.
  }
}
