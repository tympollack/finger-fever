import {
  createAnalyticsClient,
  type AnalyticsClient,
  type AnalyticsPayload,
} from '@digitalcanopy/analytics';

export const FINGER_FEVER_ANALYTICS_APP_ID = 'finger-fever';

let sharedClient: AnalyticsClient | null = null;

function resolveAnalyticsEndpoint(): string | undefined {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  const configured = env?.VITE_ANALYTICS_ENDPOINT?.trim();
  return configured && configured.length > 0 ? configured : undefined;
}

/**
 * Returns the shared cookieless analytics client for Finger Fever.
 * Disables network dispatch automatically when no endpoint is configured.
 */
export function getFeverAnalytics(endpointOverride?: string): AnalyticsClient {
  if (!sharedClient) {
    const rawEndpoint =
      endpointOverride !== undefined ? endpointOverride : resolveAnalyticsEndpoint();
    const endpoint = rawEndpoint && rawEndpoint.trim().length > 0 ? rawEndpoint.trim() : undefined;
    sharedClient = createAnalyticsClient({
      appId: FINGER_FEVER_ANALYTICS_APP_ID,
      endpoint,
      enabled: Boolean(endpoint),
      offlineQueue: false,
    });
  }
  return sharedClient;
}

export function trackFeverEvent(name: string, payload?: AnalyticsPayload): boolean {
  try {
    return getFeverAnalytics().track(name, payload);
  } catch {
    return false;
  }
}

export function trackFeverPageview(path?: string): boolean {
  try {
    return getFeverAnalytics().pageview(path);
  } catch {
    return false;
  }
}

export function resetFeverAnalyticsForTests(): void {
  sharedClient = null;
}
