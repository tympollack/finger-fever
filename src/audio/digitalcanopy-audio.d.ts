// Ambient declaration for @digitalcanopy/audio@1.0.0 whose npm tarball ships src/ without compiled dist/.
// Runtime & Vitest resolution uses resolve.alias in vite.config.ts.
declare module '@digitalcanopy/audio' {
  export type UISoundKey =
    | 'ui.click'
    | 'ui.tap'
    | 'ui.modal_open'
    | 'ui.modal_close'
    | 'ui.modal_slide'
    | 'ui.button_hover';

  export type ImpactSoundKey =
    | 'impact.puck_bounce'
    | 'impact.beanbag_thud'
    | 'impact.card_deal'
    | 'impact.card_shuffle'
    | 'impact.card_clash';

  export type SoundKey = UISoundKey | ImpactSoundKey;

  export interface PlaySoundOptions {
    volume?: number;
    playbackRate?: number;
    detune?: number;
  }

  export interface AudioSettings {
    masterVolume: number;
    isMuted: boolean;
    sfxVolume: number;
  }

  export interface AudioController {
    unlock(): Promise<void>;
    play(sound: SoundKey, options?: PlaySoundOptions): Promise<boolean>;
    setMasterVolume(volume: number): void;
    toggleMute(): boolean;
    getSettings(): AudioSettings;
  }

  export function getAudioController(): AudioController;
  export function playAudio(sound: SoundKey, options?: PlaySoundOptions): Promise<boolean>;
  export function setAudioMasterVolume(volume: number): void;
  export function toggleAudioMute(): boolean;
  export function isAudioMuted(): boolean;
}
