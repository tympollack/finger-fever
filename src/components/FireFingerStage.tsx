import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AchievementUnlockEvent,
  IAchievementStorageAdapter,
  SupabaseUnlockClient,
} from '@digitalcanopy/achievements';
import {
  attachOnlineFlushListener,
  createDefaultHubClientFromEnv,
  createFireFingerSyncAdapter,
  hasHubAuthSession,
  resolveHubSessionUserId,
  subscribeHubAuthUserId,
} from '../achievements/hubProfileSync';
import { trackFeverEvent } from '../analytics/feverAnalytics';
import {
  playNearMissSound,
  playOverheatSound,
  playStageClearSound,
  playUnlockSound,
  playWallHitSound,
  unlockGameAudio,
} from '../audio/gameAudio';
import { triggerHaptic } from '../audio/haptics';
import { FireFingerGameController } from '../controllers/game_controller';
import { FingerTrajectoryTracker, type CollisionEvent, type Vec2 } from '../engine';
import {
  GhostPlaybackRenderer,
  GhostStorage,
  RunTelemetryRecorder,
  type GhostRunPayload,
  type SplitDelta,
} from '../ghost';
import {
  fetchStageLeaderboard,
  reportFalseFlag,
  submitStageRunToBackend,
  type LeaderboardEntry,
  type SubmitRunResponse,
} from '../leaderboard';
import type { TrailIntensity } from '../settings/localSettings';
import {
  buildStageShareUrl,
  createShareableRunLink,
  type SharedRunResult,
} from '../links/shareLinks';
import {
  CAMPAIGN_STAGES,
  DAILY_STAGE_ID,
  FIRE_FINGER_STAGES,
  buildBaselineGhostFromStage,
  generateDailyStage,
  getActiveStageSegments,
  getHeatZoneAt,
  getOscillatorSegment,
  getStageById,
  getStageKey,
  getTodayChallengeDateKey,
  isLaserOpen,
  isPointInCircle,
  moveTouchWithLaserSplits,
} from '../stages';
import { FEVER_THEME_COLORS } from '../theme/tokens';
import { AchievementToast } from './AchievementToast';
import { LeaderboardPanel } from './LeaderboardPanel';
import { ParticleEmitter, ParticleEmitterHandle } from './ParticleEmitter';
import { StageSelectGrid } from './StageSelectGrid';

interface ThermalTrailPoint extends Vec2 {
  heat: number;
}

interface ImpactSpark {
  id: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  color: string;
}

function getThermalColor(heat: number, isOverheated: boolean): string {
  if (isOverheated || heat >= 0.85) return '#f43f5e';
  if (heat >= 0.6) return '#f97316';
  if (heat >= 0.35) return '#fbbf24';
  return '#22d3ee';
}

function getLaserWarningState(
  laser: { startTimeMs: number; cycleDurationMs: number; openDurationMs: number; phaseOffsetMs: number },
  elapsedMs: number
): 'open' | 'closing' | 'closed' {
  const shifted = elapsedMs - laser.startTimeMs + laser.phaseOffsetMs;
  const cyclePos =
    ((shifted % laser.cycleDurationMs) + laser.cycleDurationMs) % laser.cycleDurationMs;
  if (cyclePos >= laser.openDurationMs) return 'closed';
  if (laser.openDurationMs - cyclePos <= 400) return 'closing';
  return 'open';
}

export interface FireFingerRunSummary {
  stageId: number;
  clearTimeMs: number;
  scrapeCount: number;
  overheatTrips: number;
  nearMissCount: number;
  peakHeat: number;
  ghostDeltaMs: number;
  savedNewPb: boolean;
}

export interface FireFingerStageProps {
  onStageClear?: (summary: FireFingerRunSummary) => void;
  onCollision?: (event: CollisionEvent, stageId: number) => void;
  onOverheat?: (stageId: number, heat: number) => void;
  extraHud?: React.ReactNode;
  supabaseClient?: SupabaseUnlockClient | null;
  hubUserId?: string | null;
  hapticsEnabled?: boolean;
  trailIntensity?: TrailIntensity;
  achievementStorage?: IAchievementStorageAdapter;
  initialStageId?: number;
  sharedRun?: SharedRunResult | null;
  onDismissSharedRun?: () => void;
}

export const FireFingerStage: React.FC<FireFingerStageProps> = ({
  onStageClear,
  onCollision,
  onOverheat,
  extraHud,
  supabaseClient,
  hubUserId,
  hapticsEnabled = true,
  trailIntensity = 'normal',
  achievementStorage,
  initialStageId,
  sharedRun = null,
  onDismissSharedRun,
}) => {
  const [stageId, setStageId] = useState<number>(() => {
    const requested = initialStageId ?? sharedRun?.stageId;
    if (requested === DAILY_STAGE_ID && sharedRun?.date) {
      return DAILY_STAGE_ID;
    }
    return requested !== undefined && CAMPAIGN_STAGES.some((s) => s.id === requested)
      ? requested
      : 1;
  });
  const [dailyDateKey, setDailyDateKey] = useState<string>(
    () => sharedRun?.date ?? getTodayChallengeDateKey()
  );
  const [pickerDailyDateKey, setPickerDailyDateKey] = useState<string>(() =>
    getTodayChallengeDateKey()
  );
  const [activeSharedRun, setActiveSharedRun] = useState<SharedRunResult | null>(sharedRun);
  const dailyStage = useMemo(() => generateDailyStage(dailyDateKey), [dailyDateKey]);
  const pickerDailyStage = useMemo(
    () => generateDailyStage(pickerDailyDateKey),
    [pickerDailyDateKey]
  );
  const stage = useMemo(
    () => (stageId === DAILY_STAGE_ID ? dailyStage : getStageById(stageId)),
    [stageId, dailyStage]
  );
  const activeStageKey = useMemo(() => getStageKey(stage), [stage]);
  const activeGhostStorageKey = stage.isDaily ? activeStageKey : undefined;

  const [isRunning, setIsRunning] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [heat, setHeat] = useState(0);
  const [speed, setSpeed] = useState(0);
  const [isOverheated, setIsOverheated] = useState(false);
  const [scrapes, setScrapes] = useState(0);
  const [nearMisses, setNearMisses] = useState(0);
  const [playerPos, setPlayerPos] = useState<Vec2 | null>(null);
  const [trail, setTrail] = useState<ThermalTrailPoint[]>([]);
  const [sparks, setSparks] = useState<ImpactSpark[]>([]);
  const [isShaking, setIsShaking] = useState(false);
  const [lastSplit, setLastSplit] = useState<SplitDelta | null>(null);
  const [summary, setSummary] = useState<FireFingerRunSummary | null>(null);
  const [submitResult, setSubmitResult] = useState<SubmitRunResponse | null>(null);
  const [reportStatus, setReportStatus] = useState<'idle' | 'submitting' | 'reported' | 'error'>('idle');
  const [shareStatus, setShareStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [toastQueue, setToastQueue] = useState<AchievementUnlockEvent[]>([]);
  const [runWarning, setRunWarning] = useState<string | null>(null);
  const [ghostRevision, setGhostRevision] = useState<number>(0);

  const [showStageSelect, setShowStageSelect] = useState(false);
  const [showLeaderboard, setShowLeaderboard] = useState(false);
  const [leaderboardEntries, setLeaderboardEntries] = useState<LeaderboardEntry[]>([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const [leaderboardError, setLeaderboardError] = useState<string | null>(null);
  const [selectedRival, setSelectedRival] = useState<{
    userId: string;
    ghostPayload: GhostRunPayload;
  } | null>(null);
  const [preferLocalPb, setPreferLocalPb] = useState(false);

  const svgRef = useRef<SVGSVGElement>(null);
  const particleRef = useRef<ParticleEmitterHandle>(null);
  const controllerRef = useRef<FireFingerGameController | null>(null);
  const trackerRef = useRef<FingerTrajectoryTracker>(
    new FingerTrajectoryTracker({ fingerRadius: 6 })
  );
  const recorderRef = useRef<RunTelemetryRecorder>(new RunTelemetryRecorder(25));
  const runStartMsRef = useRef<number>(0);
  const prevTickElapsedRef = useRef<number>(0);
  const prevMoveElapsedRef = useRef<number>(0);
  const hitCheckpointsRef = useRef<Set<number>>(new Set());
  const activePointerIdRef = useRef<number | null>(null);
  const wallCrossedRef = useRef<boolean>(false);
  const sparkSeqRef = useRef<number>(0);
  const shakeTimerRef = useRef<number | null>(null);
  const resolvedHubClient = useMemo(
    () => (supabaseClient !== undefined ? supabaseClient : createDefaultHubClientFromEnv()),
    [supabaseClient]
  );
  const [authState, setAuthState] = useState<{ ready: boolean; userId: string | null }>(() => {
    if (hubUserId !== undefined) {
      return { ready: true, userId: hubUserId?.trim() || null };
    }
    if (hasHubAuthSession(resolvedHubClient)) {
      return { ready: false, userId: null };
    }
    return { ready: true, userId: null };
  });

  useEffect(() => {
    if (hubUserId !== undefined) {
      setAuthState({ ready: true, userId: hubUserId?.trim() || null });
      return;
    }
    if (!hasHubAuthSession(resolvedHubClient)) {
      setAuthState({ ready: true, userId: null });
      return;
    }
    let cancelled = false;
    setAuthState({ ready: false, userId: null });
    void resolveHubSessionUserId(resolvedHubClient).then((uid) => {
      if (!cancelled) {
        setAuthState({ ready: true, userId: uid });
      }
    });
    const unsubAuth = subscribeHubAuthUserId(resolvedHubClient, (uid) => {
      if (!cancelled) {
        setAuthState({ ready: true, userId: uid });
      }
    });
    return () => {
      cancelled = true;
      unsubAuth();
    };
  }, [resolvedHubClient, hubUserId]);

  const triggerShake = useCallback(() => {
    setIsShaking(false);
    if (shakeTimerRef.current !== null) {
      window.clearTimeout(shakeTimerRef.current);
    }
    setIsShaking(true);
    shakeTimerRef.current = window.setTimeout(() => {
      setIsShaking(false);
      shakeTimerRef.current = null;
    }, 240);
  }, []);

  useEffect(() => {
    return () => {
      if (shakeTimerRef.current !== null) {
        window.clearTimeout(shakeTimerRef.current);
      }
    };
  }, []);

  const emitSparks = useCallback((pt: Vec2, color: string) => {
    const baseId = sparkSeqRef.current;
    sparkSeqRef.current += 8;
    const batch: ImpactSpark[] = Array.from({ length: 8 }, (_, idx) => {
      const angle = (Math.PI * 2 * idx) / 8 + (idx % 2) * 0.18;
      const dist = 28 + (idx % 3) * 14;
      return {
        id: baseId + idx,
        x: pt.x,
        y: pt.y,
        dx: Math.cos(angle) * dist,
        dy: Math.sin(angle) * dist,
        color,
      };
    });
    setSparks(batch);
    window.setTimeout(() => {
      setSparks((prev) => prev.filter((item) => item.id >= baseId + 8));
    }, 260);
  }, []);

  useEffect(() => {
    if (!authState.ready) {
      return;
    }
    const canSyncToHub =
      Boolean(resolvedHubClient) && (Boolean(achievementStorage) || authState.userId !== null);
    const sync = canSyncToHub && resolvedHubClient
      ? createFireFingerSyncAdapter(resolvedHubClient)
      : undefined;

    const controller = new FireFingerGameController({
      stageId: stage.id,
      userId: authState.userId,
      storage: achievementStorage,
      sync,
      autoFlush: Boolean(sync),
      onUnlock: (unlock) => {
        playUnlockSound();
        trackFeverEvent('achievement_unlocked', {
          achievement_id: unlock.achievementId,
          points: unlock.points,
        });
        setToastQueue((prev) =>
          prev.some((item) => item.achievementId === unlock.achievementId)
            ? prev
            : [...prev, unlock]
        );
        if (svgRef.current) {
          const rect = svgRef.current.getBoundingClientRect();
          particleRef.current?.emitShockwave(
            rect.width * 0.5,
            rect.height * 0.5,
            FEVER_THEME_COLORS.amber
          );
        }
      },
    });
    controllerRef.current = controller;
    const detachOnline = attachOnlineFlushListener(controller.achievementTracker);
    let disposed = false;

    void controller.init().then(() => {
      if (disposed || !sync) {
        return;
      }
      const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
      if (isOnline && controller.achievementTracker.getPendingSyncCount() > 0) {
        void controller.achievementTracker.flushSync();
      }
    });

    return () => {
      disposed = true;
      detachOnline();
      controller.dispose();
      controllerRef.current = null;
    };
  }, [resolvedHubClient, achievementStorage, authState.ready, authState.userId]);

  useEffect(() => {
    controllerRef.current?.setStage(stage.id);
  }, [stage.id]);

  const savedLocalPb = useMemo(
    () => GhostStorage.loadBest(stage.id, activeGhostStorageKey),
    [stage.id, activeGhostStorageKey, ghostRevision]
  );

  const ghostRenderer = useMemo(() => {
    if (selectedRival) {
      return new GhostPlaybackRenderer(selectedRival.ghostPayload);
    }
    if (preferLocalPb && savedLocalPb) {
      return new GhostPlaybackRenderer(savedLocalPb);
    }
    const baseline = buildBaselineGhostFromStage(stage);
    const chosen =
      savedLocalPb && savedLocalPb.totalTimeMs < baseline.totalTimeMs ? savedLocalPb : baseline;
    return new GhostPlaybackRenderer(chosen);
  }, [stage, savedLocalPb, preferLocalPb, selectedRival]);

  const loadLeaderboard = useCallback(async () => {
    setLeaderboardLoading(true);
    setLeaderboardError(null);
    try {
      const entries = await fetchStageLeaderboard(resolvedHubClient, activeStageKey, {
        isDaily: Boolean(stage.isDaily),
        challengeDate: stage.seed,
        limit: 25,
      });
      setLeaderboardEntries(entries);
    } catch (err) {
      setLeaderboardError(
        err instanceof Error ? err.message : 'Unable to load leaderboard.'
      );
      setLeaderboardEntries([]);
    } finally {
      setLeaderboardLoading(false);
    }
  }, [resolvedHubClient, activeStageKey, stage.isDaily, stage.seed]);

  useEffect(() => {
    if (showLeaderboard) {
      void loadLeaderboard();
    }
  }, [showLeaderboard, loadLeaderboard]);

  // Subscribe to decoupled tracker collision, near-miss, and velocity streams
  useEffect(() => {
    const tracker = trackerRef.current;
    const unsubCollision = tracker.onCollision((event) => {
      setScrapes(tracker.getScrapeCount());
      triggerShake();
      controllerRef.current?.recordCollision(event, stage.id);
      if (event.crossed) {
        wallCrossedRef.current = true;
        setRunWarning('Corridor breached — retry from GO to record a valid clear.');
      }
      onCollision?.(event, stage.id);
      playWallHitSound(event.kind, tracker.getHeat());
      if (hapticsEnabled) triggerHaptic('collision');
      emitSparks(
        event.hitPoint,
        event.kind === 'laser' ? FEVER_THEME_COLORS.error : FEVER_THEME_COLORS.warning
      );
      if (svgRef.current) {
        const rect = svgRef.current.getBoundingClientRect();
        particleRef.current?.emitShockwave(
          (event.hitPoint.x / 1000) * rect.width,
          (event.hitPoint.y / 1000) * rect.height,
          event.kind === 'laser'
            ? FEVER_THEME_COLORS.error
            : FEVER_THEME_COLORS.warning
        );
      }
    });

    const unsubNearMiss = tracker.onNearMiss((event) => {
      setNearMisses(tracker.getNearMissCount());
      playNearMissSound(tracker.getHeat());
      if (hapticsEnabled) triggerHaptic('near_miss');
      if (svgRef.current) {
        const rect = svgRef.current.getBoundingClientRect();
        particleRef.current?.emitShockwave(
          (event.point.x / 1000) * rect.width,
          (event.point.y / 1000) * rect.height,
          FEVER_THEME_COLORS.telemetry
        );
      }
    });

    const unsubVelocity = tracker.onVelocityTick((tick) => {
      setHeat(tick.heat);
      setSpeed(Math.round(tick.speedPxPerSec));
      setIsOverheated(tick.isOverheated);
      if (tick.overheatTripped) {
        triggerShake();
        playOverheatSound();
        if (hapticsEnabled) triggerHaptic('overheat');
        controllerRef.current?.recordOverheat(stage.id, tick.timestampMs);
        onOverheat?.(stage.id, tick.heat);
      }
    });

    return () => {
      unsubCollision();
      unsubNearMiss();
      unsubVelocity();
    };
  }, [stage.id, onCollision, onOverheat, emitSparks, triggerShake, hapticsEnabled]);

  // Animation clock updating dynamic hazards, stationary collision checks, and ghost playback
  useEffect(() => {
    if (!isRunning) return;
    let rafId = 0;
    const tick = () => {
      const now = performance.now();
      const nextElapsed = Math.max(0, now - runStartMsRef.current);
      const prevElapsed = prevTickElapsedRef.current;
      const lastPos = trackerRef.current.getLastPosition();
      if (lastPos) {
        const prevSegments = getActiveStageSegments(stage, prevElapsed);
        const currSegments = getActiveStageSegments(stage, nextElapsed);
        const zone = getHeatZoneAt(stage, lastPos);
        trackerRef.current.checkDynamicHazards(now, currSegments, prevSegments, zone);
        recorderRef.current.sample(lastPos.x, lastPos.y, now);
      }
      prevTickElapsedRef.current = nextElapsed;
      setElapsedMs(nextElapsed);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isRunning, stage]);

  useEffect(() => {
    setActiveSharedRun(sharedRun);
    if (sharedRun?.stageId === DAILY_STAGE_ID && sharedRun.date) {
      setDailyDateKey(sharedRun.date);
      setStageId(DAILY_STAGE_ID);
    } else if (sharedRun && CAMPAIGN_STAGES.some((s) => s.id === sharedRun.stageId)) {
      setStageId(sharedRun.stageId);
    }
  }, [sharedRun]);

  useEffect(() => {
    if (!summary) {
      setShareUrl(null);
      return;
    }

    const shareDate = stage.isDaily ? stage.seed : undefined;
    const directUrl = buildStageShareUrl(summary.stageId, summary.clearTimeMs, undefined, shareDate);
    setShareUrl(directUrl);
    let cancelled = false;
    void createShareableRunLink(summary.stageId, summary.clearTimeMs, undefined, shareDate).then(
      (resolved) => {
        if (!cancelled) {
          setShareUrl(resolved);
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [summary]);

  const dismissSharedRun = useCallback(() => {
    setActiveSharedRun(null);
    onDismissSharedRun?.();
  }, [onDismissSharedRun]);

  const resetRun = useCallback(() => {
    trackerRef.current.reset();
    recorderRef.current.reset();
    hitCheckpointsRef.current.clear();
    activePointerIdRef.current = null;
    wallCrossedRef.current = false;
    prevTickElapsedRef.current = 0;
    prevMoveElapsedRef.current = 0;
    setGhostRevision((rev) => rev + 1);
    setIsRunning(false);
    setElapsedMs(0);
    setHeat(0);
    setSpeed(0);
    setIsOverheated(false);
    setScrapes(0);
    setNearMisses(0);
    setPlayerPos(null);
    setTrail([]);
    setSparks([]);
    setLastSplit(null);
    setSummary(null);
    setSubmitResult(null);
    setReportStatus('idle');
    setShareStatus('idle');
    setShareUrl(null);
    setRunWarning(null);
  }, []);

  // Zero-latency retry hotkey ("R")
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'r' || e.key === 'R') {
        const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
        if (tag === 'input' || tag === 'textarea') return;
        resetRun();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [resetRun]);

  const selectStage = (nextId: number) => {
    if (activeSharedRun) {
      dismissSharedRun();
    }
    setSelectedRival(null);
    setPreferLocalPb(false);
    setShowStageSelect(false);
    setStageId(nextId);
    resetRun();
  };

  const selectDailyStage = () => {
    const todayKey = getTodayChallengeDateKey();
    setDailyDateKey(todayKey);
    selectStage(DAILY_STAGE_ID);
  };

  const handleShareClick = () => {
    if (!summary) return;
    const shareDate = stage.isDaily ? stage.seed : undefined;
    const urlToCopy =
      shareUrl ?? buildStageShareUrl(summary.stageId, summary.clearTimeMs, undefined, shareDate);
    setShareUrl(urlToCopy);

    if (typeof navigator === 'undefined' || typeof navigator.clipboard?.writeText !== 'function') {
      setShareStatus('failed');
      return;
    }

    let writePromise: Promise<void>;
    try {
      writePromise = navigator.clipboard.writeText(urlToCopy);
    } catch {
      setShareStatus('failed');
      return;
    }

    void writePromise.then(
      () => {
        setShareStatus('copied');
      },
      () => {
        setShareStatus('failed');
      }
    );
  };

  const toStageCoords = (clientX: number, clientY: number): Vec2 | null => {
    const svg = svgRef.current;
    if (!svg) return null;

    const ctm = typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null;
    if (ctm && ctm.a !== 0 && ctm.d !== 0) {
      try {
        const inv = ctm.inverse();
        const x = clientX * inv.a + clientY * inv.c + inv.e;
        const y = clientX * inv.b + clientY * inv.d + inv.f;
        if (Number.isFinite(x) && Number.isFinite(y)) {
          return {
            x: Math.min(1000, Math.max(0, x)),
            y: Math.min(1000, Math.max(0, y)),
          };
        }
      } catch {
        // Fall back to aspect-ratio-aware bounding box projection
      }
    }

    const rect = svg.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const scale = Math.min(rect.width, rect.height) / 1000;
    const offsetX = rect.left + (rect.width - 1000 * scale) * 0.5;
    const offsetY = rect.top + (rect.height - 1000 * scale) * 0.5;
    return {
      x: Math.min(1000, Math.max(0, (clientX - offsetX) / scale)),
      y: Math.min(1000, Math.max(0, (clientY - offsetY) / scale)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (activePointerIdRef.current !== null) {
      return;
    }
    const pt = toStageCoords(e.clientX, e.clientY);
    if (!pt) return;
    if (!isPointInCircle(pt, stage.start)) {
      return;
    }

    e.currentTarget.setPointerCapture?.(e.pointerId);
    unlockGameAudio();
    if (activeSharedRun) {
      dismissSharedRun();
    }
    resetRun();
    activePointerIdRef.current = e.pointerId;
    const now = performance.now();
    runStartMsRef.current = now;
    prevTickElapsedRef.current = 0;
    prevMoveElapsedRef.current = 0;
    trackerRef.current.beginTouch(pt.x, pt.y, now);
    recorderRef.current.start(stage.id, pt.x, pt.y, now);
    trackFeverEvent('stage_started', { stage_id: stage.id });
    setPlayerPos(pt);
    setTrail([{ x: pt.x, y: pt.y, heat: 0 }]);
    setIsRunning(true);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!isRunning || activePointerIdRef.current !== e.pointerId) return;
    const pt = toStageCoords(e.clientX, e.clientY);
    if (!pt) return;

    const now = performance.now();
    const runElapsed = Math.max(0, now - runStartMsRef.current);
    const from = trackerRef.current.getLastPosition();

    if (from) {
      moveTouchWithLaserSplits(
        trackerRef.current,
        stage,
        from,
        pt,
        prevMoveElapsedRef.current,
        runElapsed,
        runStartMsRef.current
      );
    } else {
      const segments = getActiveStageSegments(stage, runElapsed);
      const zone = getHeatZoneAt(stage, pt);
      trackerRef.current.moveTouch(pt.x, pt.y, now, segments, zone);
    }

    recorderRef.current.sample(pt.x, pt.y, now);
    prevMoveElapsedRef.current = runElapsed;
    prevTickElapsedRef.current = runElapsed;
    setPlayerPos(pt);
    setTrail((prev) => [
      ...prev.slice(-20),
      { x: pt.x, y: pt.y, heat: trackerRef.current.getHeat() },
    ]);
    setElapsedMs(runElapsed);

    // Checkpoint split tracking
    stage.checkpoints.forEach((cp, index) => {
      if (!hitCheckpointsRef.current.has(index) && isPointInCircle(pt, cp)) {
        hitCheckpointsRef.current.add(index);
        recorderRef.current.recordCheckpoint(index, now);
        const split = ghostRenderer.computeSplitDelta(index, runElapsed);
        if (split) {
          setLastSplit(split);
        }
      }
    });

    // Finish zone completion (require all checkpoints and no wall crossing)
    if (isPointInCircle(pt, stage.finish)) {
      if (
        hitCheckpointsRef.current.size < stage.checkpoints.length ||
        wallCrossedRef.current
      ) {
        setRunWarning(
          wallCrossedRef.current
            ? 'Corridor breached — retry from GO to record a valid clear.'
            : 'Pass all checkpoints cleanly before finishing.'
        );
        return;
      }

      const payload = recorderRef.current.finish(pt.x, pt.y, now);
      const savedNewPb = GhostStorage.saveBest(payload, activeGhostStorageKey);
      trackerRef.current.endTouch(now);
      activePointerIdRef.current = null;
      setIsRunning(false);
      setRunWarning(null);

      const ghostTotal = ghostRenderer.getTotalTimeMs();
      const result: FireFingerRunSummary = {
        stageId: stage.id,
        clearTimeMs: payload.totalTimeMs,
        scrapeCount: trackerRef.current.getScrapeCount(),
        overheatTrips: trackerRef.current.getOverheatTripCount(),
        nearMissCount: trackerRef.current.getNearMissCount(),
        peakHeat: trackerRef.current.getPeakHeat(),
        ghostDeltaMs: payload.totalTimeMs - ghostTotal,
        savedNewPb,
      };
      setSummary(result);
      playStageClearSound();
      if (hapticsEnabled) triggerHaptic('clear');
      trackFeverEvent('stage_cleared', {
        stage_id: result.stageId,
        clear_time_ms: result.clearTimeMs,
        scrapes: result.scrapeCount,
        near_misses: result.nearMissCount,
      });
      controllerRef.current?.recordStageClear(result);
      onStageClear?.(result);

      void submitStageRunToBackend(resolvedHubClient, {
        stageKey: activeStageKey,
        isDaily: Boolean(stage.isDaily),
        challengeDate: stage.seed,
        seed: stage.seed,
        timeMs: payload.totalTimeMs,
        peakHeat: result.peakHeat,
        nearMissCount: result.nearMissCount,
        ghostPayload: payload,
      })
        .then((res) => {
          if (res) {
            setSubmitResult(res);
          }
        })
        .catch(() => {
          // Offline / unauthenticated submission fails non-fatally.
        });

      if (svgRef.current) {
        const rect = svgRef.current.getBoundingClientRect();
        particleRef.current?.emitShockwave(
          (stage.finish.x / 1000) * rect.width,
          (stage.finish.y / 1000) * rect.height,
          FEVER_THEME_COLORS.success
        );
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!isRunning || activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;
    trackerRef.current.endTouch(performance.now());
    setIsRunning(false);
  };

  const ghostPos = ghostRenderer.getPositionAt(elapsedMs, 'catmull-rom');
  const ghostTrail = ghostRenderer.getTrail(elapsedMs, 6, 400, 'catmull-rom');
  const heatPercent = Math.round(heat * 100);
  const heatWarning = isOverheated || heat > 0.85;
  const heatColor =
    isOverheated || heat > 0.8
      ? 'bg-rose-500'
      : heat > 0.5
        ? 'bg-amber-400'
        : 'bg-cyan-400';
  const cursorColor = getThermalColor(heat, isOverheated);

  return (
    <div
      className="relative flex-1 min-h-0 w-full flex flex-col bg-slate-950 text-slate-100 select-none overflow-hidden"
      data-testid="fire-finger-stage"
    >
      {/* Top Telemetry HUD */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-900/90 border-b border-slate-800">
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Stage Selector">
          {FIRE_FINGER_STAGES.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => selectStage(s.id)}
              data-testid={`stage-btn-${s.id}`}
              className={`px-2.5 py-1 rounded-md text-xs font-bold transition-colors ${
                s.id === stage.id
                  ? 'bg-cyan-500 text-slate-950'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              S{s.id}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              setPickerDailyDateKey(getTodayChallengeDateKey());
              setShowStageSelect(true);
            }}
            data-testid="open-stage-select"
            className="px-2.5 py-1 rounded-md text-xs font-bold uppercase bg-slate-800 text-cyan-300 hover:bg-slate-700"
          >
            All ({CAMPAIGN_STAGES.length})
          </button>
          <button
            type="button"
            onClick={selectDailyStage}
            data-testid="daily-stage-btn"
            className={`px-2.5 py-1 rounded-md text-xs font-bold uppercase transition-colors ${
              stage.isDaily
                ? 'bg-amber-500 text-slate-950'
                : 'bg-slate-800 text-amber-300 hover:bg-slate-700'
            }`}
          >
            Daily
          </button>
          <button
            type="button"
            onClick={() => setShowLeaderboard(true)}
            data-testid="open-leaderboard"
            className="px-2.5 py-1 rounded-md text-xs font-bold uppercase bg-slate-800 text-violet-300 hover:bg-slate-700"
          >
            Ranks
          </button>
          <button
            type="button"
            onClick={resetRun}
            data-testid="hud-retry-btn"
            title="Restart immediately (R)"
            className="px-2 py-1 rounded-md text-xs font-bold uppercase bg-slate-800 text-slate-200 hover:bg-slate-700"
          >
            Restart
          </button>
        </div>

        <div className="flex items-center gap-3 text-xs font-mono">
          <div>
            <span className="text-slate-400 mr-1">TIME</span>
            <span className="text-white font-bold">{(elapsedMs / 1000).toFixed(2)}s</span>
          </div>
          <div>
            <span className="text-slate-400 mr-1">SPD</span>
            <span className="text-cyan-300 font-bold">{speed}</span>
          </div>
          <div>
            <span className="text-slate-400 mr-1">SCRAPES</span>
            <span className={scrapes > 0 ? 'text-amber-400 font-bold' : 'text-emerald-400 font-bold'}>
              {scrapes}
            </span>
          </div>
          <div data-testid="hud-near-misses">
            <span className="text-slate-400 mr-1">GRAZE</span>
            <span className={nearMisses > 0 ? 'text-cyan-300 font-bold' : 'text-slate-500 font-bold'}>
              {nearMisses}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className={heatWarning ? 'text-rose-400 font-bold animate-ff-heat-flash' : 'text-slate-400'}>
              HEAT
            </span>
            <div
              data-testid="heat-gauge"
              className={`w-20 h-2.5 bg-slate-800 rounded-full overflow-hidden border ${
                heatWarning ? 'border-rose-400 animate-ff-heat-flash' : 'border-slate-700'
              }`}
            >
              <div
                className={`h-full transition-all duration-75 ${heatColor}`}
                style={{ width: `${heatPercent}%` }}
              />
            </div>
          </div>
          {lastSplit && (
            <div
              data-testid="ghost-split-delta"
              className={`px-2 py-0.5 rounded font-bold ${
                lastSplit.status === 'ahead'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : lastSplit.status === 'behind'
                    ? 'bg-rose-500/20 text-rose-300'
                    : 'bg-slate-700 text-slate-200'
              }`}
            >
              {lastSplit.formatted}
            </div>
          )}
        </div>
      </div>

      {/* Stage Banner & Arena */}
      <div className="relative flex-1 min-h-0 w-full flex items-center justify-center p-2 overflow-hidden">
        <div
          className="relative rounded-2xl border border-slate-800 bg-slate-900/60 shadow-2xl overflow-hidden"
          style={{
            width: 'min(100%, 680px, calc(100dvh - 120px))',
            aspectRatio: '1 / 1',
            maxHeight: '100%',
          }}
        >
          <div className="absolute top-2.5 left-3 z-10 pointer-events-none">
            <div className="text-sm font-black tracking-wide text-cyan-300">{stage.name}</div>
            <div className="text-[11px] text-slate-400">{stage.subtitle}</div>
            {runWarning && (
              <div
                data-testid="run-warning"
                className="mt-1 inline-block rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-300 border border-amber-400/40"
              >
                {runWarning}
              </div>
            )}
          </div>

          <svg
            ref={svgRef}
            viewBox="0 0 1000 1000"
            className="w-full h-full touch-none cursor-crosshair"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            data-testid="fire-finger-svg"
          >
            <g
              data-testid="arena-visual-group"
              className={isShaking ? 'animate-ff-shake' : undefined}
            >
            {/* Overheat Corridors */}
            {stage.overheatCorridors.map((zone) => (
              <rect
                key={zone.id}
                x={zone.x}
                y={zone.y}
                width={zone.width}
                height={zone.height}
                rx={12}
                fill="#f97316"
                fillOpacity={0.14}
                stroke="#f97316"
                strokeOpacity={0.45}
                strokeDasharray="12 8"
                strokeWidth={2}
              />
            ))}

            {/* Checkpoints */}
            {stage.checkpoints.map((cp, idx) => {
              const cleared = hitCheckpointsRef.current.has(idx);
              return (
                <circle
                  key={`cp-${idx}`}
                  cx={cp.x}
                  cy={cp.y}
                  r={cp.radius}
                  fill={cleared ? '#10b981' : '#38bdf8'}
                  fillOpacity={0.08}
                  stroke={cleared ? '#10b981' : '#38bdf8'}
                  strokeOpacity={0.35}
                  strokeDasharray="8 8"
                  strokeWidth={2}
                />
              );
            })}

            {/* Start & Finish Zones */}
            <circle
              cx={stage.start.x}
              cy={stage.start.y}
              r={stage.start.radius}
              fill="#06b6d4"
              fillOpacity={0.22}
              stroke="#22d3ee"
              strokeWidth={4}
            />
            <text
              x={stage.start.x}
              y={stage.start.y + 6}
              textAnchor="middle"
              fill="#cffafe"
              fontSize="22"
              fontWeight="bold"
            >
              GO
            </text>

            <circle
              cx={stage.finish.x}
              cy={stage.finish.y}
              r={stage.finish.radius}
              fill="#10b981"
              fillOpacity={0.25}
              stroke="#34d399"
              strokeWidth={4}
            />
            <text
              x={stage.finish.x}
              y={stage.finish.y + 6}
              textAnchor="middle"
              fill="#d1fae5"
              fontSize="20"
              fontWeight="bold"
            >
              END
            </text>

            {/* Static Track Walls */}
            {stage.walls.map((w) => (
              <line
                key={w.id}
                x1={w.x1}
                y1={w.y1}
                x2={w.x2}
                y2={w.y2}
                stroke="#64748b"
                strokeWidth={Math.max(4, w.thickness ?? 4)}
                strokeLinecap="round"
              />
            ))}

            {/* Pulsing Lasers with glow halo & closing warning preview */}
            {stage.lasers.map((laser) => {
              const state = getLaserWarningState(laser, elapsedMs);
              const open = isLaserOpen(laser, elapsedMs);
              return (
                <g key={laser.id}>
                  {!open && (
                    <line
                      x1={laser.segment.x1}
                      y1={laser.segment.y1}
                      x2={laser.segment.x2}
                      y2={laser.segment.y2}
                      stroke="#fb7185"
                      strokeWidth={18}
                      strokeOpacity={0.28}
                      strokeLinecap="round"
                    />
                  )}
                  <line
                    x1={laser.segment.x1}
                    y1={laser.segment.y1}
                    x2={laser.segment.x2}
                    y2={laser.segment.y2}
                    stroke={
                      state === 'closed'
                        ? '#f43f5e'
                        : state === 'closing'
                          ? '#fbbf24'
                          : '#334155'
                    }
                    strokeWidth={state === 'closed' ? 8 : state === 'closing' ? 5 : 3}
                    strokeDasharray={open ? '10 10' : undefined}
                    strokeLinecap="round"
                  />
                </g>
              );
            })}

            {/* Moving Oscillator Walls */}
            {stage.oscillators.map((osc) => {
              const seg = getOscillatorSegment(osc, elapsedMs);
              return (
                <line
                  key={osc.id}
                  x1={seg.x1}
                  y1={seg.y1}
                  x2={seg.x2}
                  y2={seg.y2}
                  stroke="#fbbf24"
                  strokeWidth={10}
                  strokeLinecap="round"
                />
              );
            })}

            {/* Rival Ghost Wake Trail & Marker */}
            {ghostTrail.length > 1 && (
              <polyline
                points={ghostTrail.map((p) => `${p.x},${p.y}`).join(' ')}
                fill="none"
                stroke="#a78bfa"
                strokeWidth={4}
                strokeOpacity={0.4}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            {ghostPos && (
              <circle
                cx={ghostPos.x}
                cy={ghostPos.y}
                r={12}
                fill="#c4b5fd"
                fillOpacity={0.5}
                stroke="#a78bfa"
                strokeWidth={3}
              />
            )}

            {/* Thermal Color-Graded Player Trail & Cursor */}
            {trail.length > 1 &&
              trail.slice(1).map((pt, idx) => {
                const prev = trail[idx];
                const intensityScale =
                  trailIntensity === 'low' ? 0.55 : trailIntensity === 'high' ? 1.25 : 1;
                const opacity = Math.min(
                  1,
                  (0.25 + ((idx + 1) / trail.length) * 0.7) * intensityScale
                );
                return (
                  <line
                    key={`trail-${idx}`}
                    x1={prev.x}
                    y1={prev.y}
                    x2={pt.x}
                    y2={pt.y}
                    stroke={getThermalColor(pt.heat, isOverheated)}
                    strokeWidth={(3 + ((idx + 1) / trail.length) * 5) * intensityScale}
                    strokeOpacity={opacity}
                    strokeLinecap="round"
                  />
                );
              })}
            {sparks.map((spark) => (
              <line
                key={spark.id}
                x1={spark.x}
                y1={spark.y}
                x2={spark.x + spark.dx}
                y2={spark.y + spark.dy}
                stroke={spark.color}
                strokeWidth={3}
                strokeOpacity={0.9}
                strokeLinecap="round"
              />
            ))}
            {playerPos && (
              <circle
                cx={playerPos.x}
                cy={playerPos.y}
                r={11}
                fill={cursorColor}
                stroke="#ffffff"
                strokeWidth={3}
              />
            )}
            </g>
          </svg>

          <div className={`absolute inset-0 pointer-events-none ${isShaking ? 'animate-ff-shake' : ''}`}>
            <ParticleEmitter ref={particleRef} />
          </div>

          {/* Read-only Shared Run Result Overlay */}
          {activeSharedRun && !summary && (
            <div
              className="absolute inset-0 z-20 flex items-center justify-center bg-slate-950/80 p-4 overflow-y-auto"
              data-testid="shared-run-banner"
            >
              <div className="bg-slate-900 border border-indigo-500/50 rounded-xl p-5 text-center max-w-xs w-full shadow-2xl">
                <div className="text-indigo-300 text-xs font-black uppercase tracking-widest mb-1">
                  {activeSharedRun.stageId === DAILY_STAGE_ID && activeSharedRun.date
                    ? `Shared Run · Daily ${activeSharedRun.date}`
                    : `Shared Run · Stage ${activeSharedRun.stageId}`}
                </div>
                <div
                  className="text-3xl font-black font-mono text-white mb-2"
                  data-testid="shared-run-time"
                >
                  {(activeSharedRun.clearTimeMs / 1000).toFixed(2)}s
                </div>
                <p className="text-xs text-slate-300 mb-5">
                  Can you beat this time? Viewing a shared result never changes your personal best or achievements.
                </p>
                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={dismissSharedRun}
                    data-testid="shared-run-play-button"
                    className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold uppercase"
                  >
                    {activeSharedRun.stageId === DAILY_STAGE_ID && activeSharedRun.date
                      ? 'Play Daily Maze'
                      : `Play Stage ${activeSharedRun.stageId}`}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Post-Run Summary Overlay */}
          {summary && (
            <div
              className="absolute inset-0 z-20 flex items-center justify-center bg-slate-950/80 p-4 overflow-y-auto"
              data-testid="fire-finger-summary"
            >
              <div className="bg-slate-900 border border-slate-700 rounded-xl p-5 text-center max-w-xs w-full max-h-full overflow-y-auto shadow-2xl">
                <div className="text-emerald-400 text-xs font-black uppercase tracking-widest mb-1">
                  Stage {summary.stageId} Cleared
                </div>
                <div className="text-3xl font-black font-mono text-white mb-3">
                  {(summary.clearTimeMs / 1000).toFixed(2)}s
                </div>
                <div className="text-xs text-slate-300 space-y-1 mb-5">
                  <div>Scrapes: {summary.scrapeCount}</div>
                  <div>Overheat Trips: {summary.overheatTrips}</div>
                  <div>Near-Miss Grazes: {summary.nearMissCount}</div>
                  <div>Peak Heat: {Math.round(summary.peakHeat * 100)}%</div>
                  <div>
                    vs Ghost:{' '}
                    <span
                      className={
                        summary.ghostDeltaMs < 0 ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'
                      }
                    >
                      {summary.ghostDeltaMs < 0 ? '-' : '+'}
                      {(Math.abs(summary.ghostDeltaMs) / 1000).toFixed(2)}s
                    </span>
                  </div>
                  {submitResult &&
                    (submitResult.verificationStatus === 'flagged' ||
                      submitResult.verificationStatus === 'blocked') && (
                      <div
                        data-testid="unverified-time-banner"
                        className="mt-3 rounded-lg border border-amber-400/50 bg-amber-500/15 p-3 text-left text-xs text-amber-100"
                      >
                        <div className="font-black uppercase tracking-wider text-amber-300">
                          Unverified Time
                        </div>
                        <p className="mt-1 text-[11px] text-amber-100/90">
                          Faster than current stage floor (
                          {(summary.clearTimeMs / 1000).toFixed(2)}s vs{' '}
                          {submitResult.appliedThresholdMs
                            ? `${(submitResult.appliedThresholdMs / 1000).toFixed(2)}s`
                            : 'current'}{' '}
                          limit).
                        </p>
                        <button
                          type="button"
                          disabled={reportStatus === 'submitting' || reportStatus === 'reported'}
                          data-testid="report-false-flag-button"
                          onClick={() => {
                            if (reportStatus === 'submitting' || reportStatus === 'reported') {
                              return;
                            }
                            setReportStatus('submitting');
                            void reportFalseFlag(resolvedHubClient, {
                              app_id: 'finger_fever',
                              run_id: submitResult.recordId ?? null,
                              stage_id: activeStageKey,
                              clear_time_ms: summary.clearTimeMs,
                              applied_threshold_ms: submitResult.appliedThresholdMs ?? null,
                              flag_reason: submitResult.flagReason ?? 'BELOW_STAGE_MIN_TIME',
                              peak_heat: summary.peakHeat,
                              user_id: authState.userId,
                            })
                              .then(() => {
                                setReportStatus('reported');
                              })
                              .catch(() => {
                                setReportStatus('error');
                              });
                          }}
                          className="mt-2 w-full rounded-md bg-amber-400 px-2.5 py-1.5 text-[11px] font-black uppercase text-slate-950 hover:bg-amber-300 disabled:opacity-65"
                        >
                          {reportStatus === 'reported'
                            ? 'Reported — Queued for review'
                            : reportStatus === 'submitting'
                              ? 'Reporting…'
                              : reportStatus === 'error'
                                ? 'Retry Report'
                                : 'Report False Flag'}
                        </button>
                      </div>
                    )}
                  {submitResult &&
                    submitResult.verificationStatus !== 'blocked' &&
                    submitResult.verificationStatus !== 'flagged' &&
                    submitResult.rank > 0 && (
                    <div className="text-cyan-300 font-bold" data-testid="summary-rank">
                      Rank #{submitResult.rank} of {submitResult.totalPlayers}
                      {submitResult.improved ? ' · New Record!' : ''}
                    </div>
                  )}
                </div>
                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={resetRun}
                    className="px-4 py-2 rounded-lg bg-slate-700 hover:bg-slate-600 text-xs font-bold uppercase"
                  >
                    Retry
                  </button>
                  <button
                    type="button"
                    onClick={handleShareClick}
                    data-testid="share-run-button"
                    className="px-3 py-2 rounded-lg bg-indigo-500/80 hover:bg-indigo-400 text-white text-xs font-bold uppercase"
                  >
                    {shareStatus === 'copied'
                      ? 'Copied'
                      : shareStatus === 'failed'
                        ? 'Copy Link'
                        : 'Share'}
                  </button>
                  {!stage.isDaily && summary.stageId < CAMPAIGN_STAGES.length && (
                    <button
                      type="button"
                      onClick={() => selectStage(summary.stageId + 1)}
                      className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold uppercase"
                    >
                      Next Stage
                    </button>
                  )}
                </div>
                {shareStatus === 'failed' && shareUrl && (
                  <div className="mt-3 text-left">
                    <div className="text-[11px] text-amber-300 mb-1">
                      Clipboard unavailable — copy this link manually:
                    </div>
                    <input
                      type="text"
                      readOnly
                      value={shareUrl}
                      data-testid="share-url-input"
                      aria-label="Shareable run URL"
                      onFocus={(e) => e.currentTarget.select()}
                      className="w-full rounded bg-slate-950 border border-slate-700 px-2 py-1.5 text-[11px] font-mono text-slate-200 select-all"
                    />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {extraHud}
      </div>

      <AchievementToast
        unlock={toastQueue[0] ?? null}
        queuedCount={Math.max(0, toastQueue.length - 1)}
        onDismiss={() => setToastQueue((prev) => prev.slice(1))}
      />

      {showStageSelect && (
        <StageSelectGrid
          stages={CAMPAIGN_STAGES}
          dailyStage={pickerDailyStage}
          activeStageKey={activeStageKey}
          onSelectStage={selectStage}
          onSelectDaily={selectDailyStage}
          onClose={() => setShowStageSelect(false)}
        />
      )}

      {showLeaderboard && (
        <LeaderboardPanel
          stageName={stage.name}
          entries={leaderboardEntries}
          loading={leaderboardLoading}
          error={leaderboardError}
          selectedRivalUserId={selectedRival?.userId ?? null}
          hasLocalPb={Boolean(savedLocalPb)}
          onSelectRival={(entry) => {
            if (!entry || !entry.ghostPayload) {
              setSelectedRival(null);
              setPreferLocalPb(Boolean(savedLocalPb));
            } else {
              setSelectedRival({
                userId: entry.userId,
                ghostPayload: entry.ghostPayload,
              });
              setPreferLocalPb(false);
            }
            setShowLeaderboard(false);
            resetRun();
          }}
          onRefresh={() => {
            void loadLeaderboard();
          }}
          onClose={() => setShowLeaderboard(false)}
        />
      )}
    </div>
  );
};
