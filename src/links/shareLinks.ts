import { sanitizeUrl, shortenUrl } from '@digitalcanopy/links';

const DEFAULT_PUBLIC_ORIGIN = 'https://fingerfever.sunshade.icu';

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
