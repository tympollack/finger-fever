import { colorTokens } from '@digitalcanopy/ui/tokens';

/**
 * Canonical SunShade design tokens wired from `@digitalcanopy/ui/tokens`
 * for canvas/SVG particle FX, hazards, and status accents.
 */
export const FEVER_THEME_COLORS = {
  brandPrimary: colorTokens.sunshade.burntOrange,
  brandDark: colorTokens.sunshade.charcoal,
  success: colorTokens.semantic.status.success,
  warning: colorTokens.semantic.status.warning,
  error: colorTokens.semantic.status.error,
  info: colorTokens.semantic.status.info,
  telemetry: colorTokens.semantic.status.telemetry,
  amber: colorTokens.cozy.amber,
} as const;
