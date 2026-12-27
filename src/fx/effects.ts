// Per-car driving effects: tire smoke + dark skids on asphalt, dust + ruts
// on dirt/grass/sand, spray + fading foam wake in water, sparks on impacts,
// nitro flame from the exhausts. One shared pool per system for all cars.
import * as THREE from 'three';
import type { CarModel } from '../assets/carModel';
import type { VehiclePhysics } from '../vehicle/physics';
import type { World } from '../world/world';
import type { Tier } from '../core/quality';
import { Particles } from './particles';
import { Skids } from './skids';
import { softSprite, sparkSprite } from '../core/proctex';

const v = new THREE.Vector3(), w = new THREE.Vector3();
const rnd = (a: number) => (Math.random() - 0.5) * a;

export class Effects {
  readonly group = new THREE.Group();
  readonly smoke = new Particles(900, softSprite(), false);
  readonly sparks = new Particles(400, sparkSprite(), true);
  readonly skids = new Skids(3200, 0);
  readonly foam = new Skids(700, 4.5);
  private acc = new Map<string, number>();
  private rate = 1;
  /** Strongest water entry this frame (audio splash cue). */
  splash = 0;

  constructor() {
    this.group.add(this.skids.mesh, this.foam.mesh, this.smoke.mesh, this.sparks.mesh);
    this.smoke.material.uniforms.uLight.value.setRGB(0.92, 0.9, 0.86);
  }

  applyTier(t: Tier) { this.rate = t.name === 'SMOOTH' ? 0.5 : t.name === 'HIGH' ? 0.8 : 1; }

  private due(key: string, perSecond: number, dt: number) {
    const a = (this.acc.get(key) ?? 0) + perSecond * this.rate * dt;
    const n = Math.floor(a);
    this.acc.set(key, a - n);
    return n;
  }

  /** Effects for one car. `tag` keeps skid strips per car apart. */
  car(dt: number, tag: number, car: CarModel, ph: VehiclePhysics, world: World) {
    if (dt <= 0) return;
    car.root.updateMatrixWorld();
    const speed = ph.speed;
    const drift = Math.abs(ph.driftAngle);
    const locked = ph.wheelspin > 0.55 && ph.kmh > 5;
    const slipR = Math.max(ph.sliding, Math.min(1, ph.wheelspin), drift > 0.16 ? Math.min(1, (drift - 0.16) * 2.6) : 0, locked ? 0.8 : 0);
    const fdx = -Math.sin(ph.h), fdz = -Math.cos(ph.h);
    const vdx = speed > 0.5 ? ph.vx / speed : fdx, vdz = speed > 0.5 ? ph.vz / speed : fdz;
    let maxWade = 0;
    for (let i = 0; i < 4; i++) {
      const hub = car.spec.hubs[i];
      v.set(hub[0], 0, hub[2]).applyMatrix4(car.root.matrixWorld);
      const id = tag * 8 + i, front = i < 2;
      const slip = front ? Math.min(1, Math.max(0, Math.abs(ph.slipF) / 0.22 - 1)) : slipR;
      const surf = world.surfaceAt(v.x, v.z);
      const y = world.heightAt(v.x, v.z) + 0.02;
      const wade = world.waterDepth(v.x, v.z);
      maxWade = Math.max(maxWade, wade);
      const tw = 0.24;
      if (wade > 0.04 && speed > 1.5) {
        this.foam.add(id, v.x, 0.03, v.z, vdx, vdz, 0.5 + Math.min(1, speed / 20), 0.92, 0.95, 0.96, 0.55);
        this.skids.lift(id);
        for (let k = this.due(`w${id}`, speed * 5, dt); k > 0; k--) this.smoke.emit({
          x: v.x + rnd(0.4), y: 0.1, z: v.z + rnd(0.4),
          vx: ph.vx * 0.35 + rnd(3) - vdz * rnd(4), vy: 2 + Math.random() * 3.5 + speed * 0.12, vz: ph.vz * 0.35 + rnd(3) + vdx * rnd(4),
          size: 0.35, grow: 1.6, life: 0.7 + Math.random() * 0.5, r: 0.9, g: 0.94, b: 0.97, alpha: 0.7, gravity: 9, drag: 1.4,
        });
        continue;
      }
      this.foam.lift(id);
      if (surf.name === 'asphalt') {
        if (slip > 0.12 && speed > 2) {
          this.skids.add(id, v.x, y, v.z, vdx, vdz, tw, 0.025, 0.025, 0.03, Math.min(0.6, 0.15 + slip * 0.6));
          for (let k = this.due(`s${id}`, slip * (front ? 18 : 55), dt); k > 0; k--) this.smoke.emit({
            x: v.x + rnd(0.3), y: y + 0.25, z: v.z + rnd(0.3),
            vx: ph.vx * 0.15 + rnd(1.6), vy: 0.5 + Math.random() * 0.8, vz: ph.vz * 0.15 + rnd(1.6),
            size: 0.8 + Math.random() * 0.5, grow: 2.2 + slip * 1.5, life: 2 + Math.random() * 1.6,
            r: 0.88, g: 0.88, b: 0.9, alpha: 0.22 + slip * 0.28, drag: 1.1,
          });
        } else this.skids.lift(id);
      } else {
        // loose surface: ruts always, darker + deeper when sliding; dust trail by speed
        const dirt = surf.name === 'dirt', sand = surf.name === 'sand';
        if (speed > 1.5) this.skids.add(id, v.x, y, v.z, vdx, vdz, tw * 1.2, dirt ? 0.22 : 0.2, dirt ? 0.16 : 0.2, dirt ? 0.1 : 0.08, Math.min(0.5, 0.14 + slip * 0.4));
        else this.skids.lift(id);
        const rate = speed > 4 ? (speed / 25) * (front ? 6 : 16) + slip * 30 : 0;
        const [r, g, b] = dirt ? [0.66, 0.54, 0.4] : sand ? [0.82, 0.74, 0.58] : [0.6, 0.54, 0.36];
        for (let k = this.due(`d${id}`, rate, dt); k > 0; k--) this.smoke.emit({
          x: v.x + rnd(0.4), y: y + 0.2, z: v.z + rnd(0.4),
          vx: ph.vx * 0.25 + rnd(2), vy: 0.6 + Math.random() * (1 + slip * 1.5), vz: ph.vz * 0.25 + rnd(2),
          size: 0.9 + Math.random() * 0.6, grow: 2.6 + slip * 2, life: 1.8 + Math.random() * 1.6,
          r, g, b, alpha: 0.2 + slip * 0.25, drag: 1.3,
        });
      }
    }
    if (tag === 0) this.splash = maxWade > 0.05 ? Math.min(1, speed / 20) : 0;
    // impacts -> sparks + a puff
    for (const hit of ph.impacts) {
      const n = Math.round(8 + hit.strength * 36 * this.rate);
      const hy = world.heightAt(hit.x, hit.z) + 0.45;
      for (let k = 0; k < n; k++) {
        const a = Math.random() * Math.PI * 2, s = 3 + Math.random() * 9 * (0.4 + hit.strength);
        this.sparks.emit({ x: hit.x, y: hy, z: hit.z, vx: Math.cos(a) * s + ph.vx * 0.3, vy: 1 + Math.random() * 5, vz: Math.sin(a) * s + ph.vz * 0.3,
          size: 0.07 + Math.random() * 0.09, grow: -0.05, life: 0.35 + Math.random() * 0.5, r: 1, g: 0.72, b: 0.32, alpha: 1, gravity: 9.8, drag: 0.6 });
      }
      for (let k = 0; k < 4; k++) this.smoke.emit({ x: hit.x + rnd(1), y: hy, z: hit.z + rnd(1), vx: rnd(2), vy: 0.8, vz: rnd(2), size: 1, grow: 2.5, life: 1.6, r: 0.8, g: 0.78, b: 0.74, alpha: 0.3 });
    }
    // nitro flame
    if (ph.nitroActive) {
      const rear = car.spec.length / 2 - 0.05;
      for (const side of [-0.32, 0.32]) {
        w.set(side, 0.33, rear).applyMatrix4(car.root.matrixWorld);
        for (let k = this.due(`n${tag}${side}`, 70, dt); k > 0; k--) {
          const core = Math.random() < 0.5;
          this.sparks.emit({ x: w.x, y: w.y, z: w.z, vx: -fdx * (6 + Math.random() * 4) + ph.vx, vy: rnd(0.4), vz: -fdz * (6 + Math.random() * 4) + ph.vz,
            size: core ? 0.16 : 0.26, grow: -0.5, life: 0.09 + Math.random() * 0.06,
            r: core ? 0.55 : 1, g: core ? 0.7 : 0.55, b: core ? 1 : 0.2, alpha: 0.9, drag: 4 });
        }
      }
    }
  }

  /** Generic debris burst (props): chips with gravity + a dust puff. */
  burst(x: number, y: number, z: number, vx: number, vz: number, rgb: [number, number, number], n: number, floor: (x: number, z: number) => number) {
    for (let k = 0; k < n * this.rate; k++) this.smoke.emit({
      x: x + rnd(0.6), y: y + Math.random() * 0.6, z: z + rnd(0.6),
      vx: vx * 0.4 + rnd(5), vy: 2 + Math.random() * 4, vz: vz * 0.4 + rnd(5),
      size: 0.16 + Math.random() * 0.18, grow: 0.1, life: 1 + Math.random() * 0.8, r: rgb[0], g: rgb[1], b: rgb[2], alpha: 0.95, gravity: 9.8, drag: 0.5,
    });
    for (let k = 0; k < 3; k++) this.smoke.emit({ x: x + rnd(1), y: floor(x, z) + 0.4, z: z + rnd(1), vx: rnd(1.5), vy: 0.6, vz: rnd(1.5), size: 1.2, grow: 2.4, life: 1.8, r: 0.78, g: 0.74, b: 0.66, alpha: 0.25 });
  }

  update(dt: number, floor: (x: number, z: number) => number) {
    this.smoke.update(dt, floor); this.sparks.update(dt, floor);
    this.skids.update(dt); this.foam.update(dt);
  }

  clear() { this.smoke.clear(); this.sparks.clear(); this.skids.clear(); this.foam.clear(); this.acc.clear(); }
  dispose() { this.smoke.dispose(); this.sparks.dispose(); this.skids.dispose(); this.foam.dispose(); }
}
