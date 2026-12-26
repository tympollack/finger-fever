import { describe, it, expect, beforeEach } from 'vitest';
import {
  getFeverAnalytics,
  resetFeverAnalyticsForTests,
  trackFeverEvent,
  trackFeverPageview,
} from '../src/analytics/feverAnalytics';
import { isAudioMuted, toggleAudioMute } from '../src/audio/gameAudio';
import { buildStageShareUrl, parseSharedRunFromSearch } from '../src/links/shareLinks';
import { FEVER_THEME_COLORS } from '../src/theme/tokens';
import { createDefaultHubClientFromEnv } from '../src/achievements/hubProfileSync';

describe('@digitalcanopy ecosystem package wiring', () => {
  beforeEach(() => {
    resetFeverAnalyticsForTests();
  });

  it('wires @digitalcanopy/ui design tokens', () => {
    expect(FEVER_THEME_COLORS.brandPrimary).toBe('#CC5500');
    expect(FEVER_THEME_COLORS.success).toMatch(/^#/);
    expect(FEVER_THEME_COLORS.error).toMatch(/^#/);
    expect(FEVER_THEME_COLORS.warning).toMatch(/^#/);
  });

  it('wires @digitalcanopy/audio mute toggle safely in headless environments', () => {
    const initial = isAudioMuted();
    const toggled = toggleAudioMute();
    expect(toggled).toBe(!initial);
    // Restore
    expect(toggleAudioMute()).toBe(initial);
  });

  it('wires @digitalcanopy/analytics cookieless client safely when unconfigured', () => {
    const client = getFeverAnalytics('');
    expect(client.appId).toBe('finger-fever');
    expect(trackFeverPageview('/')).toBe(false);
    expect(trackFeverEvent('stage_started', { stage_id: 1 })).toBe(false);
  });

  it('wires @digitalcanopy/links sanitizer for clean stage share URLs', () => {
    const clean = buildStageShareUrl(3, 10842.4, 'https://fingerfever.sunshade.icu/?fbclid=track123');
    expect(clean).toContain('stage=3');
    expect(clean).toContain('time=10842');
    expect(clean).not.toContain('fbclid');
  });

  it('parses valid shared run query params and rejects invalid values', () => {
    expect(parseSharedRunFromSearch('?stage=3&time=10842')).toEqual({
      stageId: 3,
      clearTimeMs: 10842,
    });
    expect(parseSharedRunFromSearch('')).toBeNull();
    expect(parseSharedRunFromSearch('?stage=3')).toBeNull();
    expect(parseSharedRunFromSearch('?stage=99&time=10842')).toBeNull();
    expect(parseSharedRunFromSearch('?stage=3&time=0')).toBeNull();
    expect(parseSharedRunFromSearch('?stage=3&time=-100')).toBeNull();
    expect(parseSharedRunFromSearch('?stage=3abc&time=10842')).toBeNull();
    expect(parseSharedRunFromSearch('?stage=3&time=10.5')).toBeNull();
  });

  it('returns null from @digitalcanopy/supabase browser client factory when env vars are unset or incomplete', () => {
    expect(createDefaultHubClientFromEnv({ VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' })).toBeNull();
    expect(
      createDefaultHubClientFromEnv({
        VITE_SUPABASE_URL: 'https://example.supabase.co',
        VITE_SUPABASE_ANON_KEY: '',
      })
    ).toBeNull();
  });
});
