import type { AchievementDefinition } from '@digitalcanopy/achievements';

export const FIRE_FINGER_APP_ID = 'fire_finger';

export const FIRE_FINGER_ACHIEVEMENTS: readonly AchievementDefinition[] = [
  {
    id: 'fire_finger:first_burn',
    appId: FIRE_FINGER_APP_ID,
    name: 'First Burn',
    description: 'Clear Stage 1.',
    iconAsset: 'flame',
    category: 'mastery',
    points: 50,
    criteria: {
      type: 'threshold',
      metric: 'stage_id',
      operator: 'eq',
      targetValue: 1,
      scope: 'event',
    },
    metadata: { stage: 1 },
  },
  {
    id: 'fire_finger:speed_demon',
    appId: FIRE_FINGER_APP_ID,
    name: 'Speed Demon',
    description: 'Clear any stage in under 12 seconds.',
    iconAsset: 'zap',
    category: 'speed',
    points: 100,
    criteria: {
      type: 'threshold',
      metric: 'clear_time_ms',
      operator: 'lte',
      targetValue: 11999,
      scope: 'event',
    },
    metadata: { thresholdMs: 12000 },
  },
  {
    id: 'fire_finger:flawless_touch',
    appId: FIRE_FINGER_APP_ID,
    name: 'Flawless Touch',
    description: 'Clear Stage 3 with 0 wall scrapes.',
    iconAsset: 'shield-check',
    category: 'survival',
    points: 150,
    criteria: {
      type: 'all',
      rules: [
        { type: 'threshold', metric: 'stage_id', operator: 'eq', targetValue: 3, scope: 'event' },
        { type: 'threshold', metric: 'wall_scrapes', operator: 'eq', targetValue: 0, scope: 'event' },
      ],
    },
    metadata: { stage: 3, maxScrapes: 0 },
  },
  {
    id: 'fire_finger:ghost_buster',
    appId: FIRE_FINGER_APP_ID,
    name: 'Ghost Buster',
    description: 'Beat a rival ghost time by more than 1.0 second.',
    iconAsset: 'ghost',
    category: 'speed',
    points: 150,
    criteria: {
      type: 'threshold',
      metric: 'ghost_delta_ms',
      operator: 'lte',
      targetValue: -1001,
      scope: 'event',
    },
    metadata: { ghostDeltaMs: -1000 },
  },
  {
    id: 'fire_finger:ice_veins',
    appId: FIRE_FINGER_APP_ID,
    name: 'Ice Veins',
    description: 'Clear Stage 4 without tripping the overheat gauge.',
    iconAsset: 'snowflake',
    category: 'survival',
    points: 200,
    criteria: {
      type: 'all',
      rules: [
        { type: 'threshold', metric: 'stage_id', operator: 'eq', targetValue: 4, scope: 'event' },
        { type: 'threshold', metric: 'overheat_trips', operator: 'eq', targetValue: 0, scope: 'event' },
      ],
    },
    metadata: { stage: 4, maxOverheats: 0 },
  },
];
