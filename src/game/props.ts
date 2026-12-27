// Destructible props: cones, water barriers, crates, tire stacks, hay bales,
// fence panels. One InstancedMesh per kind; a hit turns a prop into a simple
// rigid body (velocity, spin, gravity, ground bounce, wall push-out). Crates
// and fences break into pooled debris planks. Hits slow the car by the mass
// ratio and are reported for scoring + audio.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PropKind, PropSpawn, World } from '../world/world';
import type { VehiclePhysics } from '../vehicle/physics';
import type { Effects } from '../fx/effects';
import { canvasTexture } from '../core/textures';
import { crateTexture, hayTexture, stripeTexture } from '../core/proctex';

interface KindDef { mass: number; r: number; half: number; score: number; breaks: boolean; chip: [number, number, number] }
const DEF: Record<PropKind, KindDef> = {
  cone: { mass: 4, r: 0.25, half: 0.38, score: 50, breaks: false, chip: [0.95, 0.4, 0.1] },
  barrier: { mass: 45, r: 0.75, half: 0.42, score: 80, breaks: false, chip: [0.85, 0.2, 0.18] },
  crate: { mass: 25, r: 0.55, half: 0.5, score: 120, breaks: true, chip: [0.62, 0.45, 0.25] },
  tires: { mass: 32, r: 0.45, half: 0.42, score: 100, breaks: false, chip: [0.1, 0.1, 0.1] },
  hay: { mass: 70, r: 0.8, half: 0.75, score: 90, breaks: false, chip: [0.86, 0.72, 0.36] },
  fence: { mass: 14, r: 0.6, half: 0.55, score: 60, breaks: true, chip: [0.5, 0.36, 0.22] },
};
export const PROP_SCORE = Object.fromEntries(Object.entries(DEF).map(([k, d]) => [k, d.score])) as Record<PropKind, number>;

interface Prop {
  kind: PropKind; i: number; spawn: PropSpawn;
  p: THREE.Vector3; v: THREE.Vector3; q: THREE.Quaternion; w: THREE.Vector3;
  state: 0 | 1 | 2; // idle, flying, resting
  hidden: boolean;
  struck: boolean;
}
interface Debris { p: THREE.Vector3; v: THREE.Vector3; q: THREE.Quaternion; w: THREE.Vector3; t: number; s: THREE.Vector3; live: boolean }

export interface SmashEvent { kind: PropKind; strength: number; player: boolean; x: number; z: number }

function vcolor(g: THREE.BufferGeometry, c: number) {
  const col = new THREE.Color(c), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([col.r, col.g, col.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g;
}
const prep = (g: THREE.BufferGeometry, c = 0xffffff) => { for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k); return vcolor(g, c); };

function geometryFor(kind: PropKind): THREE.BufferGeometry {
  switch (kind) {
    case 'cone': {
      const pts = [new THREE.Vector2(0.17, 0), new THREE.Vector2(0.165, 0.06), new THREE.Vector2(0.03, 0.74), new THREE.Vector2(0.0, 0.75)];
      const body = prep(new THREE.LatheGeometry(pts, 18));
      const plate = prep(new THREE.BoxGeometry(0.4, 0.04, 0.4).translate(0, 0.02, 0), 0x9a3a10);
      return mergeGeometries([body, plate])!.translate(0, -0.38, 0);
    }
    case 'barrier': {
      const g = new THREE.BoxGeometry(0.56, 0.84, 1.9, 1, 2, 1);
      const p = g.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) if (p.getY(i) > 0.1) p.setX(i, p.getX(i) * 0.55);
      g.computeVertexNormals();
      return prep(g);
    }
    case 'crate': return prep(new THREE.BoxGeometry(1, 1, 1));
    case 'tires': {
      const parts = [0, 1, 2].map(k => prep(new THREE.TorusGeometry(0.31, 0.13, 10, 22).rotateX(Math.PI / 2).translate(0, 0.13 + k * 0.27 - 0.42, 0), k === 2 ? 0xd8d4cc : 0x18191b));
      return mergeGeometries(parts)!;
    }
    case 'hay': return prep(new THREE.CylinderGeometry(0.75, 0.75, 1.25, 22).rotateZ(Math.PI / 2));
    case 'fence': {
      const parts = [
        prep(new THREE.BoxGeometry(0.12, 1.1, 0.12).translate(-1.7, 0, 0), 0x6a4a30), prep(new THREE.BoxGeometry(0.12, 1.1, 0.12).translate(1.7, 0, 0), 0x6a4a30),
        prep(new THREE.BoxGeometry(3.6, 0.14, 0.05).translate(0, 0.3, 0), 0x8a6a46), prep(new THREE.BoxGeometry(3.6, 0.14, 0.05).translate(0, -0.1, 0), 0x8a6a46),
      ];
      return mergeGeometries(parts)!;
    }
  }
}

function materialFor(kind: PropKind): THREE.Material {
  switch (kind) {
    case 'cone': {
      const t = canvasTexture(64, (x, s) => { x.fillStyle = '#f0581c'; x.fillRect(0, 0, s, s); x.fillStyle = '#f4f4f0'; x.fillRect(0, s * 0.28, s, s * 0.14); x.fillRect(0, s * 0.56, s, s * 0.1); }, { srgb: true });
      return new THREE.MeshStandardMaterial({ map: t, vertexColors: true, roughness: 0.5 });
    }
    case 'barrier': return new THREE.MeshStandardMaterial({ map: stripeTexture('#e8e8e4', '#c62a22', 3), vertexColors: true, roughness: 0.45 });
    case 'crate': return new THREE.MeshStandardMaterial({ map: crateTexture(), vertexColors: true, roughness: 0.85 });
    case 'tires': return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 });
    case 'hay': return new THREE.MeshStandardMaterial({ map: hayTexture(), vertexColors: true, roughness: 0.95 });
    case 'fence': return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  }
}

const m4 = new THREE.Matrix4(), one = new THREE.Vector3(1, 1, 1), zero = new THREE.Vector3(0, 0, 0), dq = new THREE.Quaternion(), ax = new THREE.Vector3();

export class Props {
  readonly group = new THREE.Group();
  private meshes = new Map<PropKind, THREE.InstancedMesh>();
  private props: Prop[] = [];
  private debris: Debris[] = [];
  private debrisMesh: THREE.InstancedMesh;
  private dirty = new Set<PropKind>();
  events: SmashEvent[] = [];
  smashed = 0;

  constructor(private world: World, private fx: Effects) {
    const byKind = new Map<PropKind, PropSpawn[]>();
    for (const s of world.props) { let a = byKind.get(s.kind); if (!a) byKind.set(s.kind, a = []); a.push(s); }
    for (const [kind, list] of byKind) {
      const im = new THREE.InstancedMesh(geometryFor(kind), materialFor(kind), list.length);
      im.castShadow = true; im.receiveShadow = true;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.meshes.set(kind, im); this.group.add(im);
      list.forEach((spawn, i) => this.props.push({ kind, i, spawn, p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(), w: new THREE.Vector3(), state: 0, hidden: false, struck: false }));
    }
    const dg = prep(new THREE.BoxGeometry(0.9, 0.12, 0.2), 0xb08048);
    this.debrisMesh = new THREE.InstancedMesh(dg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, map: crateTexture() }), 140);
    this.debrisMesh.count = 0; this.debrisMesh.castShadow = true;
    this.debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.debrisMesh);
    this.reset();
  }

  reset() {
    for (const pr of this.props) {
      const d = DEF[pr.kind], s = pr.spawn;
      pr.p.set(s.x, this.world.heightAt(s.x, s.z) + d.half, s.z);
      pr.q.setFromAxisAngle(ax.set(0, 1, 0), s.yaw);
      pr.v.set(0, 0, 0); pr.w.set(0, 0, 0); pr.state = 0; pr.hidden = false; pr.struck = false;
      this.write(pr);
    }
    for (const db of this.debris) db.live = false;
    this.debrisMesh.count = 0;
    this.smashed = 0; this.events.length = 0;
    this.flush();
  }

  private write(pr: Prop) {
    const im = this.meshes.get(pr.kind)!;
    im.setMatrixAt(pr.i, m4.compose(pr.p, pr.q, pr.hidden ? zero : one));
    this.dirty.add(pr.kind);
  }
  private flush() {
    for (const k of this.dirty) this.meshes.get(k)!.instanceMatrix.needsUpdate = true;
    this.dirty.clear();
  }

  /** Test a car's body circles against every resting / idle prop. */
  collide(ph: VehiclePhysics, player: boolean) {
    const fx = -Math.sin(ph.h), fz = -Math.cos(ph.h), half = ph.p.wheelbase / 2 + 0.6;
    const speed = ph.speed;
    for (const pr of this.props) {
      if (pr.state === 1 || pr.hidden) continue;
      const dx0 = pr.p.x - ph.x, dz0 = pr.p.z - ph.z;
      if (dx0 * dx0 + dz0 * dz0 > 16) continue;
      const d = DEF[pr.kind];
      for (const off of [half, 0, -half]) {
        const cx = ph.x + fx * off, cz = ph.z + fz * off;
        const dx = pr.p.x - cx, dz = pr.p.z - cz, dist = Math.hypot(dx, dz);
        if (dist > 0.95 + d.r) continue;
        const nx = dist > 1e-3 ? dx / dist : fx, nz = dist > 1e-3 ? dz / dist : fz;
        this.hit(pr, ph, nx, nz, speed, player);
        break;
      }
    }
  }

  private hit(pr: Prop, ph: VehiclePhysics, nx: number, nz: number, speed: number, player: boolean) {
    const d = DEF[pr.kind];
    const lift = Math.pow(30 / d.mass, 0.35);
    if (speed < 2.5) { // nudge
      pr.v.set(nx * (speed + 0.8), 0.6, nz * (speed + 0.8)); pr.w.set(Math.random() - 0.5, 0, Math.random() - 0.5);
      pr.state = 1;
      return;
    }
    const k = 1.05 + Math.random() * 0.35;
    pr.v.set(ph.vx * k + nx * speed * 0.35, (1.2 + speed * 0.16 * (0.5 + Math.random())) * lift, ph.vz * k + nz * speed * 0.35);
    pr.w.set((Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2).normalize().multiplyScalar(speed * 0.9 * lift);
    pr.state = 1;
    // momentum given to the prop slows the car
    const frac = d.mass / (d.mass + ph.p.mass) * 1.4;
    ph.vx -= ph.vx * frac; ph.vz -= ph.vz * frac;
    const first = !pr.struck;
    pr.struck = true;
    if (d.breaks) this.shatter(pr, ph);
    this.fx.burst(pr.p.x, pr.p.y, pr.p.z, ph.vx, ph.vz, d.chip, pr.kind === 'hay' ? 26 : 10, (x, z) => this.world.heightAt(x, z));
    if (first) {
      this.smashed++;
      this.events.push({ kind: pr.kind, strength: Math.min(1, speed / 25), player, x: pr.p.x, z: pr.p.z });
    }
  }

  private shatter(pr: Prop, ph: VehiclePhysics) {
    pr.hidden = true; pr.state = 2; this.write(pr);
    const n = pr.kind === 'crate' ? 7 : 4;
    for (let k = 0; k < n; k++) {
      let db = this.debris.find(x => !x.live);
      if (!db) {
        if (this.debris.length >= 140) db = this.debris.reduce((a, b) => (a.t > b.t ? a : b));
        else { db = { p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(), w: new THREE.Vector3(), t: 0, s: new THREE.Vector3(), live: false }; this.debris.push(db); }
      }
      db.live = true; db.t = 0;
      db.p.copy(pr.p).add(ax.set((Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.8));
      db.v.set(ph.vx * (0.9 + Math.random() * 0.5) + (Math.random() - 0.5) * 6, 2 + Math.random() * 5, ph.vz * (0.9 + Math.random() * 0.5) + (Math.random() - 0.5) * 6);
      db.q.setFromEuler(new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6));
      db.w.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(14);
      db.s.set(pr.kind === 'fence' ? 2 : 0.6 + Math.random() * 0.5, 1, 1);
    }
  }

  private integrate(p: THREE.Vector3, v: THREE.Vector3, q: THREE.Quaternion, w: THREE.Vector3, rest: number, dt: number, r: number): boolean {
    v.y -= 9.8 * dt;
    p.addScaledVector(v, dt);
    const wl = w.length();
    if (wl > 1e-4) { dq.setFromAxisAngle(ax.copy(w).divideScalar(wl), wl * dt); q.premultiply(dq); }
    const floor = Math.max(this.world.heightAt(p.x, p.z), -this.world.waterDepth(p.x, p.z) * 0.6) + rest;
    if (p.y < floor) {
      p.y = floor;
      if (v.y < 0) v.y *= -0.32;
      v.x *= 0.72; v.z *= 0.72; w.multiplyScalar(0.7);
      if (v.lengthSq() < 0.5 && Math.abs(v.y) < 0.9) return true;
    }
    const c = this.world.colliders.test(p.x, p.z, r);
    if (c) { p.x += c.nx * c.depth; p.z += c.nz * c.depth; const vn = v.x * c.nx + v.z * c.nz; if (vn < 0) { v.x -= 1.5 * vn * c.nx; v.z -= 1.5 * vn * c.nz; } }
    return false;
  }

  update(dt: number) {
    if (dt <= 0) return;
    for (const pr of this.props) {
      if (pr.state !== 1 || pr.hidden) continue;
      const d = DEF[pr.kind];
      if (this.integrate(pr.p, pr.v, pr.q, pr.w, d.half * 0.8, dt, d.r)) { pr.state = 2; pr.v.set(0, 0, 0); pr.w.set(0, 0, 0); }
      this.write(pr);
    }
    let n = 0;
    for (const db of this.debris) {
      if (!db.live) continue;
      db.t += dt;
      if (db.t > 9) { db.live = false; continue; }
      this.integrate(db.p, db.v, db.q, db.w, 0.06, dt, 0.2);
      const fade = db.t > 7.5 ? 1 - (db.t - 7.5) / 1.5 : 1;
      this.debrisMesh.setMatrixAt(n++, m4.compose(db.p, db.q, ax.copy(db.s).multiplyScalar(fade)));
    }
    this.debrisMesh.count = n;
    if (n) this.debrisMesh.instanceMatrix.needsUpdate = true;
    this.flush();
  }

  dispose() {
    for (const im of this.meshes.values()) { im.geometry.dispose(); (im.material as THREE.Material).dispose(); im.dispose(); }
    this.debrisMesh.geometry.dispose(); (this.debrisMesh.material as THREE.Material).dispose(); this.debrisMesh.dispose();
  }
}
