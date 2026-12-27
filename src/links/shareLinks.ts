import { sanitizeUrl, shortenUrl } from '@digitalcanopy/links';
import { CAMPAIGN_STAGES, DAILY_STAGE_ID } from '../stages';

const DEFAULT_PUBLIC_ORIGIN = 'https://fingerfever.sunshade.icu';
const MAX_SHARED_CLEAR_TIME_MS = 3_600_000;

export interface SharedRunResult {
  stageId: number;
  clearTimeMs: number;
  date?: string;
}

function isValidDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [y, m, d] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(y, m - 1, d));
  return (
    parsed.getUTCFullYear() === y &&
    parsed.getUTCMonth() === m - 1 &&
    parsed.getUTCDate() === d
  );
}

/**
 * Parses and validates shared run query parameters (`?stage=3&time=10842`
 * or daily `?stage=9001&date=2026-12-26&time=12345`).
 * Returns `null` when missing or invalid so normal app boot is unaffected.
 */
export function parseSharedRunFromSearch(search: string): SharedRunResult | null {
  if (!search) {
    return null;
  }

  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const rawStage = params.get('stage');
  const rawTime = params.get('time');
  const rawDate = params.get('date');
  if (rawStage === null || rawTime === null) {
    return null;
  }

  if (!/^\d+$/.test(rawStage) || !/^\d+$/.test(rawTime)) {
    return null;
  }

  const stageId = Number(rawStage);
  const clearTimeMs = Number(rawTime);
  if (
    !Number.isSafeInteger(clearTimeMs) ||
    clearTimeMs <= 0 ||
    clearTimeMs > MAX_SHARED_CLEAR_TIME_MS
  ) {
    return null;
  }

  if (stageId === DAILY_STAGE_ID) {
    if (!rawDate || !isValidDateKey(rawDate)) {
      return null;
    }
    return { stageId, clearTimeMs, date: rawDate };
  }

  const validStage = CAMPAIGN_STAGES.some((stage) => stage.id === stageId);
  if (!validStage) {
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
  origin?: string,
  date?: string
): string {
  const baseOrigin =
    origin ??
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : DEFAULT_PUBLIC_ORIGIN);
  const url = new URL(baseOrigin);
  url.searchParams.set('stage', String(stageId));
  if (stageId === DAILY_STAGE_ID && date && isValidDateKey(date)) {
    url.searchParams.set('date', date);
  }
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
  origin?: string,
  date?: string
): Promise<string> {
  const cleanUrl = buildStageShareUrl(stageId, clearTimeMs, origin, date);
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
