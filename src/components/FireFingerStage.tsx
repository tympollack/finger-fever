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
} from '../achievements/hubProfileSync';
import { trackFeverEvent } from '../analytics/feverAnalytics';
import {
  playOverheatSound,
  playStageClearSound,
  playUnlockSound,
  playWallHitSound,
  unlockGameAudio,
} from '../audio/gameAudio';
import { FireFingerGameController } from '../controllers/game_controller';
import { FingerTrajectoryTracker, type CollisionEvent, type Vec2 } from '../engine';
import {
  GhostPlaybackRenderer,
  GhostStorage,
  RunTelemetryRecorder,
  type SplitDelta,
} from '../ghost';
import {
  buildStageShareUrl,
  createShareableRunLink,
  type SharedRunResult,
} from '../links/shareLinks';
import {
  FIRE_FINGER_STAGES,
  buildBaselineGhostFromStage,
  getActiveStageSegments,
  getHeatZoneAt,
  getOscillatorSegment,
  getStageById,
  isLaserOpen,
  isPointInCircle,
} from '../stages';
import { FEVER_THEME_COLORS } from '../theme/tokens';
import { AchievementToast } from './AchievementToast';
import { ParticleEmitter, ParticleEmitterHandle } from './ParticleEmitter';

export interface FireFingerRunSummary {
  stageId: number;
  clearTimeMs: number;
  scrapeCount: number;
  overheatTrips: number;
  ghostDeltaMs: number;
  savedNewPb: boolean;
}

export interface FireFingerStageProps {
  onStageClear?: (summary: FireFingerRunSummary) => void;
  onCollision?: (event: CollisionEvent, stageId: number) => void;
  onOverheat?: (stageId: number, heat: number) => void;
  extraHud?: React.ReactNode;
  supabaseClient?: SupabaseUnlockClient | null;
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
  achievementStorage,
  initialStageId,
  sharedRun = null,
  onDismissSharedRun,
}) => {
  const [stageId, setStageId] = useState<number>(() => {
    const requested = initialStageId ?? sharedRun?.stageId;
    return requested !== undefined && FIRE_FINGER_STAGES.some((s) => s.id === requested)
      ? requested
      : 1;
  });
  const [activeSharedRun, setActiveSharedRun] = useState<SharedRunResult | null>(sharedRun);
  const stage = useMemo(() => getStageById(stageId), [stageId]);

  const [isRunning, setIsRunning] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [heat, setHeat] = useState(0);
  const [speed, setSpeed] = useState(0);
  const [isOverheated, setIsOverheated] = useState(false);
  const [scrapes, setScrapes] = useState(0);
  const [playerPos, setPlayerPos] = useState<Vec2 | null>(null);
  const [trail, setTrail] = useState<Vec2[]>([]);
  const [lastSplit, setLastSplit] = useState<SplitDelta | null>(null);
  const [summary, setSummary] = useState<FireFingerRunSummary | null>(null);
  const [shareStatus, setShareStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [toastQueue, setToastQueue] = useState<AchievementUnlockEvent[]>([]);
  const [runWarning, setRunWarning] = useState<string | null>(null);
  const [ghostRevision, setGhostRevision] = useState<number>(0);

  const svgRef = useRef<SVGSVGElement>(null);
  const particleRef = useRef<ParticleEmitterHandle>(null);
  const controllerRef = useRef<FireFingerGameController | null>(null);
  const trackerRef = useRef<FingerTrajectoryTracker>(
    new FingerTrajectoryTracker({ fingerRadius: 6 })
  );
  const recorderRef = useRef<RunTelemetryRecorder>(new RunTelemetryRecorder(25));
  const runStartMsRef = useRef<number>(0);
  const prevTickElapsedRef = useRef<number>(0);
  const hitCheckpointsRef = useRef<Set<number>>(new Set());
  const activePointerIdRef = useRef<number | null>(null);
  const wallCrossedRef = useRef<boolean>(false);

  useEffect(() => {
    const hubClient =
      supabaseClient !== undefined ? supabaseClient : createDefaultHubClientFromEnv();
    const sync = hubClient ? createFireFingerSyncAdapter(hubClient) : undefined;

    const controller = new FireFingerGameController({
      stageId: stage.id,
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
  }, [supabaseClient, achievementStorage]);

  useEffect(() => {
    controllerRef.current?.setStage(stage.id);
  }, [stage.id]);

  const ghostRenderer = useMemo(() => {
    const saved = GhostStorage.loadBest(stage.id);
    const baseline = buildBaselineGhostFromStage(stage);
    const chosen = saved && saved.totalTimeMs < baseline.totalTimeMs ? saved : baseline;
    return new GhostPlaybackRenderer(chosen);
  }, [stage, ghostRevision]);

  // Subscribe to decoupled tracker collision and velocity streams
  useEffect(() => {
    const tracker = trackerRef.current;
    const unsubCollision = tracker.onCollision((event) => {
      setScrapes(tracker.getScrapeCount());
      controllerRef.current?.recordCollision(event, stage.id);
      if (event.crossed) {
        wallCrossedRef.current = true;
        setRunWarning('Corridor breached — retry from GO to record a valid clear.');
      }
      onCollision?.(event, stage.id);
      playWallHitSound(event.kind, tracker.getHeat());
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

    const unsubVelocity = tracker.onVelocityTick((tick) => {
      setHeat(tick.heat);
      setSpeed(Math.round(tick.speedPxPerSec));
      setIsOverheated(tick.isOverheated);
      if (tick.overheatTripped) {
        playOverheatSound();
        controllerRef.current?.recordOverheat(stage.id, tick.timestampMs);
        onOverheat?.(stage.id, tick.heat);
      }
    });

    return () => {
      unsubCollision();
      unsubVelocity();
    };
  }, [stage.id, onCollision, onOverheat]);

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
    if (sharedRun && FIRE_FINGER_STAGES.some((s) => s.id === sharedRun.stageId)) {
      setStageId(sharedRun.stageId);
    }
  }, [sharedRun]);

  useEffect(() => {
    if (!summary) {
      setShareUrl(null);
      return;
    }

    const directUrl = buildStageShareUrl(summary.stageId, summary.clearTimeMs);
    setShareUrl(directUrl);
    let cancelled = false;
    void createShareableRunLink(summary.stageId, summary.clearTimeMs).then((resolved) => {
      if (!cancelled) {
        setShareUrl(resolved);
      }
    });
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
    setGhostRevision((rev) => rev + 1);
    setIsRunning(false);
    setElapsedMs(0);
    setHeat(0);
    setSpeed(0);
    setIsOverheated(false);
    setScrapes(0);
    setPlayerPos(null);
    setTrail([]);
    setLastSplit(null);
    setSummary(null);
    setShareStatus('idle');
    setShareUrl(null);
    setRunWarning(null);
  }, []);

  const selectStage = (nextId: number) => {
    if (activeSharedRun) {
      dismissSharedRun();
    }
    setStageId(nextId);
    resetRun();
  };

  const handleShareClick = () => {
    if (!summary) return;
    const urlToCopy = shareUrl ?? buildStageShareUrl(summary.stageId, summary.clearTimeMs);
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
    const rect = svg.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    return {
      x: Math.min(1000, Math.max(0, ((clientX - rect.left) / rect.width) * 1000)),
      y: Math.min(1000, Math.max(0, ((clientY - rect.top) / rect.height) * 1000)),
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
    trackerRef.current.beginTouch(pt.x, pt.y, now);
    recorderRef.current.start(stage.id, pt.x, pt.y, now);
    trackFeverEvent('stage_started', { stage_id: stage.id });
    setPlayerPos(pt);
    setTrail([pt]);
    setIsRunning(true);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!isRunning || activePointerIdRef.current !== e.pointerId) return;
    const pt = toStageCoords(e.clientX, e.clientY);
    if (!pt) return;

    const now = performance.now();
    const runElapsed = Math.max(0, now - runStartMsRef.current);
    const segments = getActiveStageSegments(stage, runElapsed);
    const zone = getHeatZoneAt(stage, pt);

    trackerRef.current.moveTouch(pt.x, pt.y, now, segments, zone);
    recorderRef.current.sample(pt.x, pt.y, now);
    prevTickElapsedRef.current = runElapsed;
    setPlayerPos(pt);
    setTrail((prev) => [...prev.slice(-18), pt]);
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
      const savedNewPb = GhostStorage.saveBest(payload);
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
        ghostDeltaMs: payload.totalTimeMs - ghostTotal,
        savedNewPb,
      };
      setSummary(result);
      playStageClearSound();
      trackFeverEvent('stage_cleared', {
        stage_id: result.stageId,
        clear_time_ms: result.clearTimeMs,
        scrapes: result.scrapeCount,
      });
      controllerRef.current?.recordStageClear(result);
      onStageClear?.(result);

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
  const heatColor =
    isOverheated || heat > 0.8
      ? 'bg-rose-500'
      : heat > 0.5
        ? 'bg-amber-400'
        : 'bg-cyan-400';

  return (
    <div
      className="relative flex-1 min-h-0 w-full flex flex-col bg-slate-950 text-slate-100 select-none overflow-hidden"
      data-testid="fire-finger-stage"
    >
      {/* Top Telemetry HUD */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-900/90 border-b border-slate-800">
        <div className="flex items-center gap-1.5" role="tablist" aria-label="Stage Selector">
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
        </div>

        <div className="flex items-center gap-4 text-xs font-mono">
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
          <div className="flex items-center gap-1.5">
            <span className="text-slate-400">HEAT</span>
            <div className="w-20 h-2.5 bg-slate-800 rounded-full overflow-hidden border border-slate-700">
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

            {/* Pulsing Lasers */}
            {stage.lasers.map((laser) => {
              const open = isLaserOpen(laser, elapsedMs);
              return (
                <line
                  key={laser.id}
                  x1={laser.segment.x1}
                  y1={laser.segment.y1}
                  x2={laser.segment.x2}
                  y2={laser.segment.y2}
                  stroke={open ? '#334155' : '#f43f5e'}
                  strokeWidth={open ? 3 : 8}
                  strokeDasharray={open ? '10 10' : undefined}
                  strokeLinecap="round"
                />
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

            {/* Player Trail & Cursor */}
            {trail.length > 1 && (
              <polyline
                points={trail.map((p) => `${p.x},${p.y}`).join(' ')}
                fill="none"
                stroke={isOverheated ? '#f43f5e' : '#38bdf8'}
                strokeWidth={6}
                strokeOpacity={0.85}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            {playerPos && (
              <circle
                cx={playerPos.x}
                cy={playerPos.y}
                r={11}
                fill={isOverheated ? '#f43f5e' : '#22d3ee'}
                stroke="#ffffff"
                strokeWidth={3}
              />
            )}
          </svg>

          <ParticleEmitter ref={particleRef} />

          {/* Read-only Shared Run Result Overlay */}
          {activeSharedRun && !summary && (
            <div
              className="absolute inset-0 z-20 flex items-center justify-center bg-slate-950/80 p-4 overflow-y-auto"
              data-testid="shared-run-banner"
            >
              <div className="bg-slate-900 border border-indigo-500/50 rounded-xl p-5 text-center max-w-xs w-full shadow-2xl">
                <div className="text-indigo-300 text-xs font-black uppercase tracking-widest mb-1">
                  Shared Run · Stage {activeSharedRun.stageId}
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
                    Play Stage {activeSharedRun.stageId}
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
                  {summary.stageId < FIRE_FINGER_STAGES.length && (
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
    </div>
  );
};
