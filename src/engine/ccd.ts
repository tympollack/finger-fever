import type { CcdHit, Segment2D, Vec2 } from './types';

const EPS = 1e-9;

function clamp01(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function normalize(x: number, y: number): Vec2 {
  const len = Math.hypot(x, y);
  if (len <= EPS) {
    return { x: 0, y: -1 };
  }
  return { x: x / len, y: y / len };
}

/**
 * Closest point on segment `seg` to point `p`, and the Euclidean distance.
 */
export function pointToSegmentDistance(
  p: Vec2,
  seg: Segment2D
): { distance: number; closest: Vec2; u: number } {
  const dx = seg.x2 - seg.x1;
  const dy = seg.y2 - seg.y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= EPS) {
    const dist = Math.hypot(p.x - seg.x1, p.y - seg.y1);
    return { distance: dist, closest: { x: seg.x1, y: seg.y1 }, u: 0 };
  }
  const u = clamp01(((p.x - seg.x1) * dx + (p.y - seg.y1) * dy) / lenSq);
  const cx = seg.x1 + u * dx;
  const cy = seg.y1 + u * dy;
  return {
    distance: Math.hypot(p.x - cx, p.y - cy),
    closest: { x: cx, y: cy },
    u,
  };
}

/**
 * Exact 2D segment-to-segment intersection. Returns parametric `t in [0, 1]`
 * along `(p0 -> p1)` and `u in [0, 1]` along `(q0 -> q1)`, or `null` if disjoint.
 */
export function segmentSegmentIntersection(
  p0: Vec2,
  p1: Vec2,
  q0: Vec2,
  q1: Vec2
): { t: number; u: number; point: Vec2 } | null {
  const rX = p1.x - p0.x;
  const rY = p1.y - p0.y;
  const sX = q1.x - q0.x;
  const sY = q1.y - q0.y;
  const denom = rX * sY - rY * sX;
  const qpx = q0.x - p0.x;
  const qpy = q0.y - p0.y;

  if (Math.abs(denom) <= EPS) {
    // Parallel / collinear check
    const cross = qpx * rY - qpy * rX;
    if (Math.abs(cross) > EPS) {
      return null;
    }
    const rLenSq = rX * rX + rY * rY;
    if (rLenSq <= EPS) {
      return null;
    }
    const t0 = (qpx * rX + qpy * rY) / rLenSq;
    const t1 = ((q1.x - p0.x) * rX + (q1.y - p0.y) * rY) / rLenSq;
    const minT = Math.min(t0, t1);
    const maxT = Math.max(t0, t1);
    if (maxT < -EPS || minT > 1 + EPS) {
      return null;
    }
    const t = clamp01(minT);
    return {
      t,
      u: 0,
      point: { x: p0.x + t * rX, y: p0.y + t * rY },
    };
  }

  const t = (qpx * sY - qpy * sX) / denom;
  const u = (qpx * rY - qpy * rX) / denom;

  if (t >= -EPS && t <= 1 + EPS && u >= -EPS && u <= 1 + EPS) {
    const tc = clamp01(t);
    return {
      t: tc,
      u: clamp01(u),
      point: { x: p0.x + tc * rX, y: p0.y + tc * rY },
    };
  }

  return null;
}

/**
 * Minimum distance between two 2D line segments `(p0 -> p1)` and `(q0 -> q1)`.
 */
function segmentToSegmentClosest(
  p0: Vec2,
  p1: Vec2,
  q0: Vec2,
  q1: Vec2,
  seg: Segment2D
): { distance: number; t: number; point: Vec2 } {
  const hit = segmentSegmentIntersection(p0, p1, q0, q1);
  if (hit !== null) {
    return { distance: 0, t: hit.t, point: hit.point };
  }

  const moveSeg: Segment2D = { id: '__move__', x1: p0.x, y1: p0.y, x2: p1.x, y2: p1.y };
  const c1 = pointToSegmentDistance(p0, seg);
  const c2 = pointToSegmentDistance(p1, seg);
  const c3 = pointToSegmentDistance(q0, moveSeg);
  const c4 = pointToSegmentDistance(q1, moveSeg);

  let best = { distance: c1.distance, t: 0, point: c1.closest };
  if (c2.distance < best.distance) {
    best = { distance: c2.distance, t: 1, point: c2.closest };
  }
  if (c3.distance < best.distance) {
    best = { distance: c3.distance, t: c3.u, point: q0 };
  }
  if (c4.distance < best.distance) {
    best = { distance: c4.distance, t: c4.u, point: q1 };
  }
  return best;
}

/**
 * Continuous collision detection for a circle of `radius` sweeping linearly
 * from `from` to `to` against a wall segment (including its thickness).
 * Guaranteed to catch thin 2px walls crossed at arbitrary velocities.
 */
export function sweptCircleVsSegment(
  from: Vec2,
  to: Vec2,
  radius: number,
  seg: Segment2D
): CcdHit | null {
  const halfThickness = Math.max(0, (seg.thickness ?? 2) * 0.5);
  const effectiveRadius = radius + halfThickness;

  const q0: Vec2 = { x: seg.x1, y: seg.y1 };
  const q1: Vec2 = { x: seg.x2, y: seg.y2 };

  // Fast exact centerline intersection check eliminates high-speed tunneling
  const crossHit = segmentSegmentIntersection(from, to, q0, q1);
  if (crossHit !== null) {
    const segDx = seg.x2 - seg.x1;
    const segDy = seg.y2 - seg.y1;
    // Choose normal facing opposite to approach direction
    let nx = -segDy;
    let ny = segDx;
    const moveX = to.x - from.x;
    const moveY = to.y - from.y;
    if (nx * moveX + ny * moveY > 0) {
      nx = -nx;
      ny = -ny;
    }
    return {
      segment: seg,
      t: crossHit.t,
      point: crossHit.point,
      normal: normalize(nx, ny),
      distance: 0,
    };
  }

  // Otherwise check swept-capsule proximity to handle thick/grazing touches
  const closest = segmentToSegmentClosest(from, to, q0, q1, seg);
  if (closest.distance > effectiveRadius) {
    return null;
  }

  // Compute refined contact parameter t via binary search on start->closest when start is clear
  const startCheck = pointToSegmentDistance(from, seg);
  let hitT = closest.t;
  let hitPoint = closest.point;
  let hitDist = closest.distance;

  if (startCheck.distance > effectiveRadius && closest.t > 0) {
    let lo = 0;
    let hi = closest.t;
    for (let iter = 0; iter < 10; iter++) {
      const mid = (lo + hi) * 0.5;
      const sample: Vec2 = {
        x: from.x + (to.x - from.x) * mid,
        y: from.y + (to.y - from.y) * mid,
      };
      const d = pointToSegmentDistance(sample, seg);
      if (d.distance <= effectiveRadius) {
        hi = mid;
        hitPoint = d.closest;
        hitDist = d.distance;
      } else {
        lo = mid;
      }
    }
    hitT = hi;
  }

  const contactPos: Vec2 = {
    x: from.x + (to.x - from.x) * hitT,
    y: from.y + (to.y - from.y) * hitT,
  };
  const normal = normalize(contactPos.x - hitPoint.x, contactPos.y - hitPoint.y);

  return {
    segment: seg,
    t: hitT,
    point: hitPoint,
    normal,
    distance: hitDist,
  };
}

/**
 * Returns the earliest collision hit (smallest `t`) across all active segments.
 */
export function findEarliestCollision(
  from: Vec2,
  to: Vec2,
  radius: number,
  segments: readonly Segment2D[]
): CcdHit | null {
  let earliest: CcdHit | null = null;
  for (let i = 0; i < segments.length; i++) {
    const hit = sweptCircleVsSegment(from, to, radius, segments[i]);
    if (hit !== null && (earliest === null || hit.t < earliest.t)) {
      earliest = hit;
    }
  }
  return earliest;
}
