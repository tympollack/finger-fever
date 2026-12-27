export type HapticPattern = 'near_miss' | 'collision' | 'overheat' | 'clear';

const PATTERNS: Record<HapticPattern, number | number[]> = {
  near_miss: 12,
  collision: [18, 24, 18],
  overheat: [45, 30, 60],
  clear: [20, 30, 35],
};

/**
 * Triggers short device haptics when supported by the browser/WebView.
 * Always fails silently on unsupported or headless environments.
 */
export function triggerHaptic(pattern: HapticPattern): boolean {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') {
      return false;
    }
    return navigator.vibrate(PATTERNS[pattern]);
  } catch {
    return false;
  }
}
