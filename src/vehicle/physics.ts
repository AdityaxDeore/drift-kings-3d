// Vehicle dynamics — planar bicycle model with per-wheel loads.
//  * per-axle slip angles -> lateral force from a peak/slide tire curve
//  * load-sensitive grip from longitudinal + lateral weight transfer
//  * friction circle per axle: wheelspin / braking eats lateral grip
//    (power-oversteer, lift/brake rotation)
//  * handbrake locks the rear: sliding force opposes the contact velocity
//  * counter-steer assist aligns the fronts with the travel direction
//  * spring-damper body pitch / roll / heave for the visual rig
//  * circle-vs-world collisions with impulse response
// No three.js imports: runs headless in tests (scripts/sim-physics.ts).
// Frame: world Y up, heading h (0 = facing -Z, + = turning left / CCW from above).
// Body frame ISO: u forward, v left, yaw rate w CCW.
import type { Colliders } from '../world/colliders';

export interface VehicleParams {
  mass: number; wheelbase: number; a: number; b: number; cgHeight: number;
  trackF: number; trackR: number; tireR: number;
  powerW: number; topSpeed: number; drag: number;
  mu: number; peakF: number; peakR: number; slideF: number; slideR: number;
  /** Share of drive torque on the rear axle (1 = RWD). */
  rearDrive: number;
  /** Rear/front grip ratio (>1 = stable setup). */
  rearBias: number;
  maxSteer: number; inertiaK: number;
}

export interface VehicleInput {
  throttle: number; brake: number; handbrake: number;
  /** -1 left .. +1 right */
  steer: number;
  nitro: boolean;
}

export interface GroundQuery {
  heightAt(x: number, z: number): number;
  surfaceAt(x: number, z: number): { grip: number; roll: number };
  colliders: Colliders;
}

const G = 9.81;
const GEARS = [3.4, 2.36, 1.78, 1.38, 1.1, 0.9];
const FINAL = 3.9;
const IDLE = 900, REDLINE = 7800;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

export interface ImpactEvent { strength: number; x: number; z: number }

export class VehiclePhysics {
  // pose / motion (world)
  x = 0; z = 0; h = 0; vx = 0; vz = 0; w = 0;
  // body-frame cached
  u = 0; v = 0;
  steerAngle = 0;
  ax = 0; ay = 0;                       // filtered body accelerations (m/s^2)
  loads: [number, number, number, number] = [0, 0, 0, 0]; // FL FR RL RR (N)
  slipF = 0; slipR = 0;                 // slip angles (rad)
  wheelspin = 0;                        // 0..1+ rear spin intensity
  sliding = 0;                          // 0..1 how far past peak the rear is
  driftAngle = 0;                       // body slip angle (rad), + = sliding left
  // drivetrain
  gear = 1; rpm = IDLE; private shiftT = 0;
  nitro = 1;                            // tank 0..1
  nitroActive = false;
  // wheels
  wheelSpin = [0, 0, 0, 0];             // accumulated angle (rad)
  // body motion (visual)
  pitch = 0; roll = 0; heave = 0;
  private pv = 0; private rv = 0; private hv = 0;
  groundY = 0; groundPitch = 0; groundRoll = 0;
  impacts: ImpactEvent[] = [];
  reversing = false;
  /** Drift stability assist 0..1 (settings). */
  assist = 1;

  constructor(public p: VehicleParams) {}

  reset(x: number, z: number, h: number) {
    this.x = x; this.z = z; this.h = h;
    this.vx = this.vz = this.w = this.u = this.v = 0;
    this.steerAngle = 0; this.ax = this.ay = 0; this.gear = 1; this.rpm = IDLE;
    this.pitch = this.roll = this.heave = this.pv = this.rv = this.hv = 0;
    this.nitro = 1;
  }

  get speed() { return Math.hypot(this.vx, this.vz); }
  get kmh() { return Math.abs(this.u) * 3.6; }

  /** Advance by dt using fixed sub-steps. */
  update(dt: number, input: VehicleInput, ground: GroundQuery) {
    this.impacts.length = 0;
    const step = 1 / 120;
    let n = Math.ceil(Math.min(dt, 0.1) / step);
    const h = Math.min(dt, 0.1) / Math.max(1, n);
    while (n-- > 0) this.substep(h, input, ground);
    this.updateGround(ground);
    this.updateBody(dt);
  }

  private substep(dt: number, inp: VehicleInput, ground: GroundQuery) {
    const p = this.p, m = p.mass, L = p.wheelbase;
    const sh = Math.sin(this.h), ch = Math.cos(this.h);
    const fx = -sh, fz = -ch;                // forward
    const lx = -ch, lz = sh;                 // left
    let u = this.vx * fx + this.vz * fz;
    let v = this.vx * lx + this.vz * lz;
    const speed = Math.hypot(u, v);

    // ---- steering: speed-sensitive lock + counter-steer assist
    const beta = speed > 1 ? Math.atan2(v, Math.abs(u)) : 0;
    const lock = p.maxSteer / (1 + (u / 28) * (u / 28) * 1.4);
    const assist = clamp((speed - 3) / 6, 0, 1) * 0.8;
    const target = clamp(-inp.steer * lock + assist * beta, -p.maxSteer, p.maxSteer);
    const rate = 4.2;
    this.steerAngle += clamp(target - this.steerAngle, -rate * dt, rate * dt);
    const d = this.steerAngle;

    // ---- loads (weight transfer from last step's filtered accelerations)
    const surfF = ground.surfaceAt(this.x + fx * p.a, this.z + fz * p.a);
    const surfR = ground.surfaceAt(this.x - fx * p.b, this.z - fz * p.b);
    const W = m * G;
    let FzF = W * p.b / L - m * this.ax * p.cgHeight / L;
    let FzR = W * p.a / L + m * this.ax * p.cgHeight / L;
    FzF = clamp(FzF, W * 0.12, W * 0.88); FzR = W - FzF;
    const dF = m * this.ay * p.cgHeight / p.trackF * (p.b / L);
    const dR = m * this.ay * p.cgHeight / p.trackR * (p.a / L);
    const L4 = this.loads;
    L4[0] = Math.max(0, FzF / 2 - dF); L4[1] = Math.max(0, FzF / 2 + dF);
    L4[2] = Math.max(0, FzR / 2 - dR); L4[3] = Math.max(0, FzR / 2 + dR);
    // tire load sensitivity: grip per newton drops as load rises
    const Fz0 = W / 4, ks = 0.11;
    const cap = (fz: number) => p.mu * fz * Math.max(0.55, 1 - ks * (fz / Fz0 - 1));
    const capF = (cap(L4[0]) + cap(L4[1])) * surfF.grip;
    const capR = (cap(L4[2]) + cap(L4[3])) * surfR.grip * p.rearBias;

    // ---- slip angles (unified forward / reverse)
    const uu = Math.max(Math.abs(u), 3);
    const su = Math.sign(u) || 1;
    const alphaF = Math.atan((v + p.a * this.w) / uu - d * su);
    const alphaR = Math.atan((v - p.b * this.w) / uu);
    this.slipF = alphaF; this.slipR = alphaR;
    const curve = (alpha: number, peak: number, slide: number) => {
      const x = Math.abs(alpha) / peak;
      const f = x < 1 ? x * (2 - x) : slide + (1 - slide) * Math.exp(-(x - 1) * 1.3);
      return -Math.sign(alpha) * f;
    };

    // ---- drivetrain
    const nitroOn = inp.nitro && this.nitro > 0.01 && inp.throttle > 0.1;
    this.nitroActive = nitroOn;
    if (nitroOn) this.nitro = Math.max(0, this.nitro - dt * 0.22);
    else this.nitro = Math.min(1, this.nitro + dt * 0.04);
    // reverse when braking from (near) standstill
    if (inp.brake > 0.1 && inp.throttle < 0.1 && u < 0.6) this.reversing = true;
    if (inp.throttle > 0.1 || u > 1) this.reversing = false;
    const absU = Math.abs(u);
    const wheelOmega = absU / p.tireR;
    const ratio = GEARS[this.gear - 1] * FINAL;
    this.rpm = clamp(wheelOmega * ratio * 60 / (2 * Math.PI), IDLE, REDLINE + 200);
    if (this.shiftT > 0) this.shiftT -= dt;
    else if (!this.reversing) {
      if (this.rpm > REDLINE - 250 && this.gear < GEARS.length) { this.gear++; this.shiftT = 0.12; }
      else if (this.gear > 1 && this.rpm < 3600) {
        const down = absU / p.tireR * GEARS[this.gear - 2] * FINAL * 60 / (2 * Math.PI);
        if (down < REDLINE - 900) { this.gear--; this.shiftT = 0.1; }
      }
    }
    const rn = (this.rpm - IDLE) / (REDLINE - IDLE);
    const torqueShape = 0.72 + 0.28 * Math.sin(clamp(rn, 0, 1) * Math.PI * 0.95);
    const P = p.powerW * (nitroOn ? 1.45 : 1) * torqueShape;
    let throttle = this.shiftT > 0 ? 0.25 * inp.throttle : inp.throttle;
    if (inp.handbrake > 0.5) throttle *= 0.45;       // clutch-kick style: keep revs, less drive
    let Fdrive = 0;
    if (this.reversing) Fdrive = -inp.brake * Math.min(6000, p.powerW / 8) * (u > -8 ? 1 : 0);
    else Fdrive = throttle * P / Math.max(absU, 5);
    const overRev = !this.reversing && this.gear === GEARS.length && absU > p.topSpeed * (nitroOn ? 1.1 : 1);
    if (overRev) Fdrive = 0;

    // brakes (not while reversing on the brake key)
    const Fbrake = this.reversing ? 0 : inp.brake * W * 1.15;
    const brakeDir = -su;

    // ---- rear axle
    // AWD: active centre diff shifts torque rearward in a slide / on handbrake
    const rd = p.rearDrive + (1 - p.rearDrive) * Math.max(clamp((Math.abs(beta) - 0.06) / 0.2, 0, 1) * 0.65, inp.handbrake > 0.5 ? 0.6 : 0);
    const FxR_req = Fdrive * rd + brakeDir * Fbrake * 0.34 * (absU > 0.3 ? 1 : absU / 0.3);
    let FxR = clamp(FxR_req, -capR, capR);
    const spinRatio = Math.abs(FxR_req) / Math.max(capR, 1);
    this.wheelspin = Math.max(0, spinRatio - 0.92) * 2;
    let latCapR = capR * Math.sqrt(Math.max(0, 1 - (FxR / capR) * (FxR / capR) * 0.7));
    if (spinRatio > 1) latCapR *= 1 / (1 + (spinRatio - 1) * 0.55);
    let FyR = latCapR * curve(alphaR, p.peakR, p.slideR);
    // handbrake: locked rear slides against its contact velocity
    const hb = clamp(inp.handbrake, 0, 1);
    if (hb > 0 && absU > 0.5) {
      const cu = u, cv = v - p.b * this.w, cm = Math.hypot(cu, cv) || 1;
      const lockF = capR * 0.78;
      FxR = FxR * (1 - hb) + (-cu / cm) * lockF * hb;
      FyR = FyR * (1 - hb) + (-cv / cm) * lockF * hb;
      this.wheelspin = Math.max(this.wheelspin, hb * 0.6);
    }
    this.sliding = clamp((Math.abs(alphaR) / p.peakR - 1) / 2, 0, 1);

    // ---- front axle (wheel frame), friction circle
    let FxFw = Fdrive * (1 - rd) + brakeDir * Fbrake * 0.66 * (absU > 0.3 ? 1 : absU / 0.3);
    let FyFw = capF * curve(alphaF, p.peakF, p.slideF);
    const mag = Math.hypot(FxFw, FyFw);
    if (mag > capF) { FxFw *= capF / mag; FyFw *= capF / mag; }
    const cd = Math.cos(d), sd = Math.sin(d);
    const FxF = FxFw * cd - FyFw * sd;
    const FyF = FxFw * sd + FyFw * cd;

    // ---- resistances
    const rollRes = 0.014 * W * (surfF.roll + surfR.roll) * 0.5;
    const Fx = FxF + FxR - p.drag * u * Math.abs(u) - rollRes * clamp(u / 0.5, -1, 1);
    const Fy = FyF + FyR - v * 18; // tiny lateral scrub damping
    const Iz = m * p.a * p.b * p.inertiaK;
    let Mz = p.a * FyF - p.b * FyR;

    // ---- drift stability assist (only while sliding): caps yaw rate and
    // drift angle so a slide is holdable on keyboard instead of a coin-flip spin
    if (this.assist > 0 && speed > 4) {
      const slideAmt = clamp((Math.abs(beta) - 0.07) / 0.22, 0, 1) * this.assist;
      const wMax = p.mu * G / Math.max(speed, 4) + 0.55;
      if (Math.abs(this.w) > wMax) Mz -= Math.sign(this.w) * (Math.abs(this.w) - wMax) * Iz * 7 * slideAmt;
      const betaLim = 0.72 + this.p.slideR * 0.25;
      if (Math.abs(beta) > betaLim * 0.8 && this.w * beta < 0) {
        const over = clamp((Math.abs(beta) - betaLim * 0.8) / (betaLim * 0.35), 0, 2.5);
        Mz -= this.w * Iz * 9 * over * this.assist;
      }
    }

    // ---- integrate in world frame
    const axB = Fx / m, ayB = Fy / m;
    this.vx += (axB * fx + ayB * lx) * dt;
    this.vz += (axB * fz + ayB * lz) * dt;
    this.w += (Mz / Iz) * dt;
    this.w *= Math.exp(-dt * 0.35);

    // low-speed kinematic blend (slip angles are meaningless near 0)
    u = this.vx * fx + this.vz * fz; v = this.vx * lx + this.vz * lz;
    const k = clamp(1 - Math.hypot(u, v) / 2.5, 0, 1) * Math.min(1, dt * 12);
    if (k > 0) {
      v *= 1 - k;
      this.w += (u * Math.tan(d) / L - this.w) * k;
      if (inp.throttle < 0.05 && Math.abs(u) < 0.25 && !this.reversing) u *= 1 - k;
      this.vx = u * fx + v * lx; this.vz = u * fz + v * lz;
    }
    this.h += this.w * dt;
    this.x += this.vx * dt; this.z += this.vz * dt;

    // filtered accelerations for weight transfer (body frame)
    const tau = 1 - Math.exp(-dt / 0.09);
    this.ax += (clamp(axB, -14, 14) - this.ax) * tau;
    this.ay += (clamp(ayB, -16, 16) - this.ay) * tau;
    this.u = u; this.v = v;
    this.driftAngle = Math.hypot(u, v) > 3 ? Math.atan2(v, Math.abs(u)) : 0;

    // wheel spin angles (rear spins faster under wheelspin, locked on handbrake)
    const roll = u / p.tireR * dt;
    this.wheelSpin[0] += roll; this.wheelSpin[1] += roll;
    const rear = hb > 0.5 ? 0 : roll * (1 + this.wheelspin * 1.5);
    this.wheelSpin[2] += rear; this.wheelSpin[3] += rear;

    this.collide(ground.colliders);
  }

  /** Three body circles along the car axis against static colliders. */
  private collide(col: Colliders) {
    const p = this.p, m = this.p.mass, Iz = m * p.a * p.b * p.inertiaK;
    const half = (p.wheelbase / 2 + 0.75), r = 0.92;
    const fx = -Math.sin(this.h), fz = -Math.cos(this.h);
    for (const off of [half - 0.2, 0, -half + 0.2]) {
      const cx = this.x + fx * off, cz = this.z + fz * off;
      const c = col.test(cx, cz, r);
      if (!c) continue;
      this.x += c.nx * c.depth; this.z += c.nz * c.depth;
      const rx = fx * off, rz = fz * off;
      // contact point velocity: v + w x r  (w about +Y): (w*rz, -w*rx)
      const pvx = this.vx + this.w * rz, pvz = this.vz - this.w * rx;
      const vn = pvx * c.nx + pvz * c.nz;
      if (vn >= 0) continue;
      const rxn = rz * c.nx - rx * c.nz;            // (r x n)_y
      const e = 0.25;
      const j = -(1 + e) * vn / (1 / m + rxn * rxn / Iz);
      this.vx += j * c.nx / m; this.vz += j * c.nz / m;
      this.w += rxn * j / Iz;
      // tangential scrub
      const tx = -c.nz, tz = c.nx, vt = pvx * tx + pvz * tz;
      const jt = clamp(-vt / (1 / m), -j * 0.35, j * 0.35);
      this.vx += jt * tx / m; this.vz += jt * tz / m;
      if (-vn > 1.2) this.impacts.push({ strength: clamp(-vn / 14, 0, 1), x: cx - c.nx * r, z: cz - c.nz * r });
    }
  }

  private updateGround(g: GroundQuery) {
    const p = this.p, sh = Math.sin(this.h), ch = Math.cos(this.h);
    const fx = -sh, fz = -ch, rx = ch, rz = -sh;
    const hw = (p.trackF + p.trackR) / 4;
    const hf = g.heightAt(this.x + fx * p.a, this.z + fz * p.a);
    const hr = g.heightAt(this.x - fx * p.b, this.z - fz * p.b);
    const hR = g.heightAt(this.x + rx * hw, this.z + rz * hw);
    const hL = g.heightAt(this.x - rx * hw, this.z - rz * hw);
    this.groundY = (hf + hr + hR + hL) / 4;
    this.groundPitch = Math.atan2(hf - hr, p.wheelbase);
    this.groundRoll = Math.atan2(hL - hR, hw * 2);
  }

  private updateBody(dt: number) {
    const spring = (cur: number, vel: number, target: number, k: number, c: number): [number, number] => {
      const n = Math.max(1, Math.ceil(dt / (1 / 120))), h = dt / n;
      for (let i = 0; i < n; i++) { vel += ((target - cur) * k - vel * c) * h; cur += vel * h; }
      return [cur, vel];
    };
    const pitchT = clamp(this.ax * 0.0045, -0.05, 0.04);
    const rollT = clamp(-this.ay * 0.0062, -0.07, 0.07);
    [this.pitch, this.pv] = spring(this.pitch, this.pv, pitchT, 55, 9);
    [this.roll, this.rv] = spring(this.roll, this.rv, rollT, 60, 9.5);
    const bump = Math.min(1, this.speed / 30) * 0.004 * Math.sin(performance.now() * 0.021);
    [this.heave, this.hv] = spring(this.heave, this.hv, bump - Math.abs(this.ax) * 0.0012, 90, 12);
  }
}
