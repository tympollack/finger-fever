import type { SupabaseUnlockClient } from '@digitalcanopy/achievements';

export const HUB_PROFILE_SETTINGS_URL = 'https://hub.sunshade.icu/settings/profile';
export const HUB_SIGN_IN_URL = 'https://hub.sunshade.icu/login';
export const NATIVE_PKCE_CALLBACK_PREFIX = 'sunshade-ff://login-callback';

export interface HubPlayerProfile {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  citizenTier: string;
  isVerified: boolean;
}

interface AuthSessionClient {
  auth?: {
    getSession?: () => Promise<{
      data?: { session?: { user?: { id?: string; email?: string; user_metadata?: Record<string, unknown> } } | null };
      error?: unknown;
    }>;
  };
  from?: (table: string) => {
    select: (columns: string) => {
      eq: (col: string, value: string) => {
        maybeSingle: () => Promise<{ data?: Record<string, unknown> | null; error?: unknown }>;
      };
    };
  };
  schema?: (name: string) => {
    from?: (table: string) => {
      select: (columns: string) => {
        eq: (col: string, value: string) => {
          maybeSingle: () => Promise<{ data?: Record<string, unknown> | null; error?: unknown }>;
        };
      };
    };
  };
}

/**
 * Extracts a PKCE authorization code from a native deep-link callback URL
 * (`sunshade-ff://login-callback?code=...`). Returns `null` for non-matching URLs.
 */
export function parseNativePkceCallback(urlString: string): { code: string; state?: string } | null {
  if (!urlString || !urlString.startsWith(NATIVE_PKCE_CALLBACK_PREFIX)) {
    return null;
  }
  try {
    const queryIndex = urlString.indexOf('?');
    if (queryIndex === -1) return null;
    const params = new URLSearchParams(urlString.slice(queryIndex + 1));
    const code = params.get('code')?.trim();
    if (!code) return null;
    const state = params.get('state')?.trim() || undefined;
    return { code, state };
  } catch {
    return null;
  }
}

/**
 * Builds the non-intrusive SunShade Hub sign-in URL returning to Finger Fever.
 */
export function buildHubSignInUrl(returnTo?: string): string {
  const url = new URL(HUB_SIGN_IN_URL);
  const target =
    returnTo ??
    (typeof window !== 'undefined' && window.location?.href
      ? window.location.href
      : 'https://fingerfever.sunshade.icu');
  url.searchParams.set('next', target);
  return url.toString();
}

/**
 * Loads the signed-in SunShade Hub player profile from `public.profiles`.
 * Fails gracefully to `null` (guest mode) when unauthenticated or offline.
 */
export async function loadHubPlayerProfile(
  client: SupabaseUnlockClient | null
): Promise<HubPlayerProfile | null> {
  if (!client) return null;
  const authClient = client as unknown as AuthSessionClient;
  if (typeof authClient.auth?.getSession !== 'function') {
    return null;
  }

  try {
    const { data: sessionData, error: sessionError } = await authClient.auth.getSession();
    if (sessionError || !sessionData?.session?.user?.id) {
      return null;
    }

    const user = sessionData.session.user;
    const userId = String(user.id);
    const meta = user.user_metadata ?? {};
    const fallbackName =
      (typeof meta.display_name === 'string' && meta.display_name.trim()) ||
      (typeof meta.full_name === 'string' && meta.full_name.trim()) ||
      (typeof user.email === 'string' ? user.email.split('@')[0] : 'SunShade Pilot');

    const publicCaller =
      typeof authClient.schema === 'function' ? authClient.schema('public') : authClient;
    if (typeof publicCaller.from !== 'function') {
      return {
        userId,
        displayName: fallbackName,
        avatarUrl: typeof meta.avatar_url === 'string' ? meta.avatar_url : null,
        citizenTier: 'Active Citizen',
        isVerified: false,
      };
    }

    const { data: profile, error: profileError } = await publicCaller
      .from('profiles')
      .select('id, display_name, full_name, username, avatar_url, citizen_tier, is_verified')
      .eq('id', userId)
      .maybeSingle();

    if (profileError || !profile) {
      return {
        userId,
        displayName: fallbackName,
        avatarUrl: typeof meta.avatar_url === 'string' ? meta.avatar_url : null,
        citizenTier: 'Active Citizen',
        isVerified: false,
      };
    }

    const displayName =
      (typeof profile.display_name === 'string' && profile.display_name.trim()) ||
      (typeof profile.full_name === 'string' && profile.full_name.trim()) ||
      (typeof profile.username === 'string' && profile.username.trim()) ||
      fallbackName;

    return {
      userId,
      displayName,
      avatarUrl: typeof profile.avatar_url === 'string' ? profile.avatar_url : null,
      citizenTier:
        typeof profile.citizen_tier === 'string' && profile.citizen_tier.trim()
          ? profile.citizen_tier.trim()
          : 'Active Citizen',
      isVerified: Boolean(profile.is_verified),
    };
  } catch {
    return null;
  }
}
