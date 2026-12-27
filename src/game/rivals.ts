// Rival AI: each rival drives the same VehiclePhysics as the player.
// Pathing = pure pursuit on the route spline with a per-rival lane offset,
// look-ahead growing with speed, corner speed from upcoming curvature,
// handbrake flicks to initiate drifts into tight bends (the physics' drift
// assist + pursuit steering hold the angle), local avoidance of other
// cars, and respawn on the racing line when stuck or far off-route.
// Car-vs-car contacts resolve with a 3-circle impulse model.
import type { CarModel } from '../assets/carModel';
import { vehicleParams } from '../assets/catalog';
import { VehiclePhysics, type VehicleInput } from '../vehicle/physics';
import type { World } from '../world/world';

/** Controller state for one AI-driven car (rivals, and the player in demo mode). */
export interface Pilot {
  ph: VehiclePhysics; input: VehicleInput;
  lane: number; skill: number; hbT: number; hbCool: number; stuckT: number; hint: number;
}
export interface Rival extends Pilot { model: CarModel }

export function makePilot(ph: VehiclePhysics, input: VehicleInput, lane = 0, skill = 0.8): Pilot {
  return { ph, input, lane, skill, hbT: 0, hbCool: 0, stuckT: 0, hint: 0 };
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const wrapA = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class Rivals {
  list: Rival[] = [];

  constructor(private world: World) {}

  add(model: CarModel, s: number, lane: number, skill: number) {
    const ph = new VehiclePhysics(vehicleParams(model.spec));
    const R = this.world.route, i = R.idx(s);
    ph.reset(R.x[i] + R.tz[i] * lane, R.z[i] - R.tx[i] * lane, R.heading(i));
    model.setInteriorVisible(false);
    const r: Rival = { model, ph, input: { throttle: 0, brake: 0, handbrake: 0, steer: 0, nitro: false }, lane, skill, hbT: 0, hbCool: 0, stuckT: 0, hint: i };
    this.list.push(r);
    return r;
  }

  clear() { this.list.length = 0; }

  drive(r: Pilot, dt: number, others: VehiclePhysics[]) {
    const R = this.world.route, ph = r.ph, inp = r.input;
    const near = R.nearest(ph.x, ph.z);
    r.hint = near.i;
    const speed = ph.speed;
    // respawn if stuck or lost
    if ((speed < 1.2 && inp.throttle > 0.5) || near.dist > R.width * 3) r.stuckT += dt; else r.stuckT = Math.max(0, r.stuckT - dt);
    if (r.stuckT > 2.6) {
      const j = R.idx(near.s - 6);
      ph.reset(R.x[j] + R.tz[j] * r.lane, R.z[j] - R.tx[j] * r.lane, R.heading(j));
      r.stuckT = 0;
      return;
    }
    // lane drifts slowly across the road so rivals don't train in single file
    const t = performance.now() * 0.001;
    const lane = clamp(r.lane + Math.sin(t * 0.21 + r.skill * 9) * R.width * 0.18, -R.width * 0.32, R.width * 0.32);
    const look = 9 + speed * 0.62;
    const ti = R.idx(near.s + look);
    let tx = R.x[ti] + R.tz[ti] * lane, tz = R.z[ti] - R.tx[ti] * lane;
    // local avoidance: steer the target away from cars just ahead
    for (const o of others) {
      if (o === ph) continue;
      const dx = o.x - ph.x, dz = o.z - ph.z, d = Math.hypot(dx, dz);
      if (d > 14 || d < 0.1) continue;
      const fwd = (dx * -Math.sin(ph.h) + dz * -Math.cos(ph.h)) / d;
      if (fwd < 0.2) continue;
      const side = dx * -Math.cos(ph.h) + dz * Math.sin(ph.h); // + = other is to our left
      const push = (1 - d / 14) * 6 * (side > 0 ? -1 : 1);
      tx += -Math.cos(ph.h) * push; tz += Math.sin(ph.h) * push;
    }
    const want = Math.atan2(-(tx - ph.x), -(tz - ph.z));
    const err = wrapA(want - ph.h);
    // velocity-direction error matters in a slide: steer where we're going
    inp.steer = clamp(-err * 2.4, -1, 1);
    // corner speed from the tightest curvature ahead
    let kmax = 0;
    for (let d = 0; d < 26 + speed * 1.6; d += 4) kmax = Math.max(kmax, Math.abs(R.k[R.idx(near.s + d)]));
    const grip = ph.p.mu * 9.81 * (this.world.surfaceAt(ph.x, ph.z).grip);
    const vCorner = Math.sqrt(grip / Math.max(kmax, 1e-3)) * (1.02 + r.skill * 0.12);
    const vTarget = Math.min(ph.p.topSpeed * (0.78 + r.skill * 0.14), vCorner + 4);
    inp.throttle = speed < vTarget ? 1 : speed < vTarget + 3 ? 0.35 : 0;
    inp.brake = speed > vTarget + 5 ? clamp((speed - vTarget - 5) / 8, 0.2, 1) : 0;
    // drift entry: flick the handbrake into tight bends
    r.hbCool -= dt; r.hbT -= dt;
    if (r.hbCool <= 0 && kmax > 1 / 42 && speed > 13 && Math.abs(err) > 0.18) { r.hbT = 0.32 + r.skill * 0.1; r.hbCool = 2.4; }
    inp.handbrake = r.hbT > 0 ? 1 : 0;
    if (r.hbT > 0) inp.throttle = 0.6;
    inp.nitro = speed > 18 && kmax < 1 / 120 && r.skill > 0.5;
  }

  update(dt: number, frozen: boolean, player: VehiclePhysics | null) {
    const all = this.list.map(r => r.ph);
    if (player) all.push(player);
    for (const r of this.list) {
      if (frozen) { r.input.throttle = 0; r.input.brake = 1; r.input.handbrake = 0; r.input.steer = 0; r.input.nitro = false; }
      else this.drive(r, dt, all);
      r.ph.update(dt, r.input, this.world);
    }
    // car-vs-car
    for (let a = 0; a < all.length; a++) for (let b = a + 1; b < all.length; b++) collideCars(all[a], all[b]);
  }

  /** Distance from (x, z) to the nearest rival. */
  nearest(x: number, z: number) {
    let d = Infinity;
    for (const r of this.list) d = Math.min(d, Math.hypot(r.ph.x - x, r.ph.z - z));
    return d;
  }
}

export function collideCars(A: VehiclePhysics, B: VehiclePhysics) {
  const dx0 = B.x - A.x, dz0 = B.z - A.z;
  if (dx0 * dx0 + dz0 * dz0 > 64) return;
  const circles = (p: VehiclePhysics) => {
    const fx = -Math.sin(p.h), fz = -Math.cos(p.h), half = p.p.wheelbase / 2 + 0.55;
    return [half, 0, -half].map(o => [p.x + fx * o, p.z + fz * o, fx * o, fz * o] as const);
  };
  const ca = circles(A), cb = circles(B), r = 0.9;
  let best: { nx: number; nz: number; depth: number; ra: readonly number[]; rb: readonly number[] } | null = null;
  for (const a of ca) for (const b of cb) {
    const dx = a[0] - b[0], dz = a[1] - b[1], d = Math.hypot(dx, dz), pen = 2 * r - d;
    if (pen > 0 && (!best || pen > best.depth)) best = { nx: d > 1e-4 ? dx / d : 1, nz: d > 1e-4 ? dz / d : 0, depth: pen, ra: a, rb: b };
  }
  if (!best) return;
  const { nx, nz, depth } = best, mA = A.p.mass, mB = B.p.mass;
  // positional split by mass
  const kA = mB / (mA + mB), kB = mA / (mA + mB);
  A.x += nx * depth * kA; A.z += nz * depth * kA;
  B.x -= nx * depth * kB; B.z -= nz * depth * kB;
  // impulse along normal (n points from B to A)
  const vn = (A.vx - B.vx) * nx + (A.vz - B.vz) * nz;
  if (vn >= 0) return;
  const e = 0.3, j = -(1 + e) * vn / (1 / mA + 1 / mB);
  A.vx += j * nx / mA; A.vz += j * nz / mA;
  B.vx -= j * nx / mB; B.vz -= j * nz / mB;
  // yaw kick from off-centre contact
  const IA = mA * A.p.a * A.p.b * A.p.inertiaK, IB = mB * B.p.a * B.p.b * B.p.inertiaK;
  const [, , rax, raz] = best.ra, [, , rbx, rbz] = best.rb;
  A.w += (raz * nx - rax * nz) * j / IA * 0.6;
  B.w -= (rbz * nx - rbx * nz) * j / IB * 0.6;
  if (-vn > 1.5) {
    const s = Math.min(1, -vn / 14), x = (best.ra[0] + best.rb[0]) / 2, z = (best.ra[1] + best.rb[1]) / 2;
    A.impacts.push({ strength: s, x, z }); B.impacts.push({ strength: s, x, z });
  }
}
