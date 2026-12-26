import { sanitizeUrl, shortenUrl } from '@digitalcanopy/links';
import { FIRE_FINGER_STAGES } from '../stages';

const DEFAULT_PUBLIC_ORIGIN = 'https://fingerfever.sunshade.icu';
const MAX_SHARED_CLEAR_TIME_MS = 3_600_000;

export interface SharedRunResult {
  stageId: number;
  clearTimeMs: number;
}

/**
 * Parses and validates shared run query parameters (`?stage=3&time=10842`).
 * Returns `null` when missing or invalid so normal app boot is unaffected.
 */
export function parseSharedRunFromSearch(search: string): SharedRunResult | null {
  if (!search) {
    return null;
  }

  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const rawStage = params.get('stage');
  const rawTime = params.get('time');
  if (rawStage === null || rawTime === null) {
    return null;
  }

  if (!/^\d+$/.test(rawStage) || !/^\d+$/.test(rawTime)) {
    return null;
  }

  const stageId = Number(rawStage);
  const clearTimeMs = Number(rawTime);
  const validStage = FIRE_FINGER_STAGES.some((stage) => stage.id === stageId);
  if (
    !validStage ||
    !Number.isSafeInteger(clearTimeMs) ||
    clearTimeMs <= 0 ||
    clearTimeMs > MAX_SHARED_CLEAR_TIME_MS
  ) {
    return null;
  }

  return { stageId, clearTimeMs };
}

/**
 * Builds a surveillance-free canonical URL for sharing a Finger Fever run.
 */
export function buildStageShareUrl(
  stageId: number,
  clearTimeMs: number,
  origin?: string
): string {
  const baseOrigin =
    origin ??
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : DEFAULT_PUBLIC_ORIGIN);
  const url = new URL(baseOrigin);
  url.searchParams.set('stage', String(stageId));
  url.searchParams.set('time', String(Math.round(clearTimeMs)));
  return sanitizeUrl(url.toString());
}

/**
 * Attempts to shorten a sanitized stage-share link through `@digitalcanopy/links`,
 * falling back cleanly to the sanitized direct URL when offline or unavailable.
 */
export async function createShareableRunLink(
  stageId: number,
  clearTimeMs: number,
  origin?: string
): Promise<string> {
  const cleanUrl = buildStageShareUrl(stageId, clearTimeMs, origin);
  try {
    const result = await shortenUrl({
      destination: cleanUrl,
      channel: 'direct',
      campaign: 'finger-fever-run',
    });
    return sanitizeUrl(result.shortUrl);
  } catch {
    return cleanUrl;
  }
}
