import {
  getAudioController,
  isAudioMuted,
  playAudio,
  setAudioMasterVolume,
  toggleAudioMute,
} from '@digitalcanopy/audio';

export function unlockGameAudio(): void {
  try {
    void getAudioController().unlock();
  } catch {
    // Web Audio may be unavailable in restricted or headless environments.
  }
}

export function playButtonClick(): void {
  try {
    void playAudio('ui.click', { volume: 0.5 });
  } catch {
    // Ignore audio errors so gameplay is never blocked.
  }
}

export function playWallHitSound(kind: 'wall' | 'laser' | 'oscillator', heat: number): void {
  try {
    const pitch = Math.min(1.4, Math.max(0.85, 0.9 + heat * 0.45));
    void playAudio(kind === 'laser' ? 'impact.card_clash' : 'impact.puck_bounce', {
      volume: kind === 'laser' ? 0.6 : 0.45,
      playbackRate: pitch,
    });
  } catch {
    // Ignore audio errors so gameplay is never blocked.
  }
}

export function playOverheatSound(): void {
  try {
    void playAudio('impact.card_clash', { volume: 0.7, playbackRate: 0.75 });
  } catch {
    // Ignore audio errors so gameplay is never blocked.
  }
}

export function playStageClearSound(): void {
  try {
    void playAudio('ui.modal_open', { volume: 0.7 });
  } catch {
    // Ignore audio errors so gameplay is never blocked.
  }
}

export function playUnlockSound(): void {
  try {
    void playAudio('ui.tap', { volume: 0.75, playbackRate: 1.25 });
  } catch {
    // Ignore audio errors so gameplay is never blocked.
  }
}

export function playNearMissSound(heat: number): void {
  try {
    const pitch = Math.min(1.8, Math.max(1.1, 1.15 + heat * 0.55));
    void playAudio('ui.tap', { volume: 0.35, playbackRate: pitch });
  } catch {
    // Ignore audio errors so gameplay is never blocked.
  }
}

export { isAudioMuted, setAudioMasterVolume, toggleAudioMute };
