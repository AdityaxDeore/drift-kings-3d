// Closed racing-line spline (centripetal Catmull-Rom through control
// points), resampled every STEP metres. Used for road painting, terrain
// flattening, gates, rival AI pursuit and respawn. Pure math, no three.js.

const STEP = 2;

export class Route {
  readonly x: Float32Array; readonly z: Float32Array;
  /** Unit tangent. */
  readonly tx: Float32Array; readonly tz: Float32Array;
  /** Signed curvature (1/m, + = turning left). */
  readonly k: Float32Array;
  readonly n: number;
  readonly length: number;
  readonly step = STEP;
  private grid = new Map<number, number[]>();
  private cell = 24;

  constructor(pts: [number, number][], readonly width: number) {
    const dense: [number, number][] = [];
    const N = pts.length;
    for (let i = 0; i < N; i++) {
      const p0 = pts[(i - 1 + N) % N], p1 = pts[i], p2 = pts[(i + 1) % N], p3 = pts[(i + 2) % N];
      const segs = Math.max(4, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 0.5));
      for (let s = 0; s < segs; s++) dense.push(catmull(p0, p1, p2, p3, s / segs));
    }
    // arc-length resample
    const cum = [0];
    for (let i = 1; i <= dense.length; i++) {
      const a = dense[i - 1], b = dense[i % dense.length];
      cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    const total = cum[cum.length - 1];
    const n = Math.floor(total / STEP);
    this.n = n; this.length = n * STEP;
    this.x = new Float32Array(n); this.z = new Float32Array(n);
    this.tx = new Float32Array(n); this.tz = new Float32Array(n); this.k = new Float32Array(n);
    let j = 0;
    for (let i = 0; i < n; i++) {
      const s = (i / n) * total;
      while (cum[j + 1] < s) j++;
      const a = dense[j], b = dense[(j + 1) % dense.length], f = (s - cum[j]) / Math.max(1e-6, cum[j + 1] - cum[j]);
      this.x[i] = a[0] + (b[0] - a[0]) * f; this.z[i] = a[1] + (b[1] - a[1]) * f;
    }
    for (let i = 0; i < n; i++) {
      const p = (i - 1 + n) % n, q = (i + 1) % n;
      let dx = this.x[q] - this.x[p], dz = this.z[q] - this.z[p];
      const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      this.tx[i] = dx; this.tz[i] = dz;
    }
    // curvature from heading change over +-4 samples, smoothed
    for (let i = 0; i < n; i++) {
      const p = (i - 4 + n) % n, q = (i + 4) % n;
      const a0 = Math.atan2(this.tx[p], this.tz[p]), a1 = Math.atan2(this.tx[q], this.tz[q]);
      let d = a1 - a0; d = Math.atan2(Math.sin(d), Math.cos(d));
      this.k[i] = d / (8 * STEP);
    }
    for (let i = 0; i < n; i++) {
      const key = this.key(this.x[i], this.z[i]);
      let b = this.grid.get(key); if (!b) this.grid.set(key, b = []);
      b.push(i);
    }
  }

  private key(x: number, z: number) { return (Math.floor(x / this.cell) + 4096) * 8192 + (Math.floor(z / this.cell) + 4096); }

  idx(s: number) { const n = this.n; return ((Math.round(s / STEP) % n) + n) % n; }
  wrap(s: number) { const L = this.length; return ((s % L) + L) % L; }

  /** Nearest sample index + lateral offset (m, + = left of travel) + distance. */
  nearest(x: number, z: number, search = 3): { i: number; s: number; lateral: number; dist: number } {
    let best = -1, bd = Infinity;
    const cx = Math.floor(x / this.cell), cz = Math.floor(z / this.cell);
    for (let r = 1; r <= search && best < 0; r++) {
      for (let ix = cx - r; ix <= cx + r; ix++) for (let iz = cz - r; iz <= cz + r; iz++) {
        const b = this.grid.get((ix + 4096) * 8192 + (iz + 4096));
        if (!b) continue;
        for (const i of b) { const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2; if (d < bd) { bd = d; best = i; } }
      }
    }
    if (best < 0) { // far away: brute force
      for (let i = 0; i < this.n; i += 2) { const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2; if (d < bd) { bd = d; best = i; } }
    }
    const dx = x - this.x[best], dz = z - this.z[best];
    // left of tangent (tx, tz) in x/z with y up: (tz, -tx)
    const lateral = dx * this.tz[best] - dz * this.tx[best];
    return { i: best, s: best * STEP, lateral, dist: Math.sqrt(bd) };
  }

  /** Distance from (x, z) to the centreline (approx, nearest sample). */
  distance(x: number, z: number) { return this.nearest(x, z).dist; }

  /** Heading (rad, game convention: 0 = -Z, + = CCW) of the tangent at sample i. */
  heading(i: number) { return Math.atan2(-this.tx[i], -this.tz[i]); }
}

function catmull(p0: [number, number], p1: [number, number], p2: [number, number], p3: [number, number], t: number): [number, number] {
  // centripetal parameterisation
  const a = 0.5;
  const d01 = Math.pow(Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), a) || 1e-4;
  const d12 = Math.pow(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]), a) || 1e-4;
  const d23 = Math.pow(Math.hypot(p3[0] - p2[0], p3[1] - p2[1]), a) || 1e-4;
  const out: [number, number] = [0, 0];
  for (let c = 0; c < 2; c++) {
    const m1 = (p2[c] - p1[c] + d12 * ((p1[c] - p0[c]) / d01 - (p2[c] - p0[c]) / (d01 + d12)));
    const m2 = (p2[c] - p1[c] + d12 * ((p3[c] - p2[c]) / d23 - (p3[c] - p1[c]) / (d12 + d23)));
    const t2 = t * t, t3 = t2 * t;
    out[c] = (2 * t3 - 3 * t2 + 1) * p1[c] + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2[c] + (t3 - t2) * m2;
  }
  return out;
}
