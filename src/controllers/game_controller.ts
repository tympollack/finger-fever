import {
  AchievementTracker,
  LocalStorageAdapter,
  type AchievementUnlockEvent,
  type IAchievementStorageAdapter,
  type IAchievementSyncAdapter,
} from '@digitalcanopy/achievements';
import { FIRE_FINGER_ACHIEVEMENTS, FIRE_FINGER_APP_ID } from '../achievements/fireFingerAchievements';
import { FingerTrajectoryTracker, type CollisionEvent } from '../engine';
import { GhostPlaybackRenderer, RunTelemetryRecorder } from '../ghost';
import {
  buildBaselineGhostFromStage,
  getStageById,
  type StageDefinition,
} from '../stages';

export interface StageClearReport {
  stageId: number;
  clearTimeMs: number;
  scrapeCount: number;
  overheatTrips: number;
  ghostDeltaMs: number;
  timestampMs?: number;
}

export interface FireFingerGameControllerOptions {
  storage?: IAchievementStorageAdapter;
  sync?: IAchievementSyncAdapter;
  autoFlush?: boolean;
  onUnlock?: (unlock: AchievementUnlockEvent) => void;
  stageId?: number;
}

/**
 * Orchestrates Fire Finger gameplay subsystems (`FingerTrajectoryTracker`,
 * `RunTelemetryRecorder`, `GhostPlaybackRenderer`, active stage) and binds
 * gameplay telemetry to `@digitalcanopy/achievements`.
 */
export class FireFingerGameController {
  readonly touchTracker: FingerTrajectoryTracker;
  readonly recorder: RunTelemetryRecorder;
  readonly achievementTracker: AchievementTracker;

  private stage: StageDefinition;
  private ghostRenderer: GhostPlaybackRenderer;
  private readonly unlockListeners = new Set<(unlock: AchievementUnlockEvent) => void>();
  private unsubTracker?: () => void;

  constructor(options: FireFingerGameControllerOptions = {}) {
    this.stage = getStageById(options.stageId ?? 1);
    this.touchTracker = new FingerTrajectoryTracker({ fingerRadius: 6 });
    this.recorder = new RunTelemetryRecorder(25);
    this.ghostRenderer = new GhostPlaybackRenderer(
      buildBaselineGhostFromStage(this.stage)
    );

    this.achievementTracker = new AchievementTracker({
      definitions: FIRE_FINGER_ACHIEVEMENTS,
      storage:
        options.storage ??
        new LocalStorageAdapter({ storageKey: 'fire_finger:achievements:v1' }),
      sync: options.sync,
      autoFlush: options.autoFlush,
    });

    if (options.onUnlock) {
      this.unlockListeners.add(options.onUnlock);
    }

    this.unsubTracker = this.achievementTracker.on('unlock', (unlock) => {
      this.unlockListeners.forEach((listener) => listener(unlock));
    });
  }

  async init(): Promise<void> {
    await this.achievementTracker.init();
  }

  onUnlock(listener: (unlock: AchievementUnlockEvent) => void): () => void {
    this.unlockListeners.add(listener);
    return () => {
      this.unlockListeners.delete(listener);
    };
  }

  setStage(stageId: number): StageDefinition {
    this.stage = getStageById(stageId);
    this.ghostRenderer = new GhostPlaybackRenderer(
      buildBaselineGhostFromStage(this.stage)
    );
    return this.stage;
  }

  getStage(): StageDefinition {
    return this.stage;
  }

  getGhostRenderer(): GhostPlaybackRenderer {
    return this.ghostRenderer;
  }

  recordCollision(event: CollisionEvent, stageId: number = this.stage.id): void {
    this.achievementTracker.recordTelemetry({
      metric: 'wall_collision',
      value: 1,
      timestamp: event.timestampMs,
      appId: FIRE_FINGER_APP_ID,
      context: {
        stageId,
        kind: event.kind,
        speedPxPerSec: Math.round(event.speedPxPerSec),
      },
    });
  }

  recordOverheat(stageId: number = this.stage.id, timestampMs: number = Date.now()): void {
    this.achievementTracker.recordTelemetry({
      metric: 'overheat_tripped',
      value: 1,
      timestamp: timestampMs,
      appId: FIRE_FINGER_APP_ID,
      context: { stageId },
    });
  }

  recordStageClear(report: StageClearReport): readonly AchievementUnlockEvent[] {
    const timestamp = report.timestampMs ?? Date.now();
    return this.achievementTracker.recordTelemetry({
      metric: 'stage_clear',
      value: 1,
      timestamp,
      appId: FIRE_FINGER_APP_ID,
      metrics: {
        stage_id: report.stageId,
        clear_time_ms: Math.round(report.clearTimeMs),
        wall_scrapes: report.scrapeCount,
        overheat_trips: report.overheatTrips,
        ghost_delta_ms: Math.round(report.ghostDeltaMs),
      },
      context: {
        stageId: report.stageId,
        clearTimeMs: Math.round(report.clearTimeMs),
        scrapeCount: report.scrapeCount,
        overheatTrips: report.overheatTrips,
        ghostDeltaMs: Math.round(report.ghostDeltaMs),
      },
    });
  }

  dispose(): void {
    this.unsubTracker?.();
    this.unlockListeners.clear();
  }
}
