// Drive stage: owns the active world (arena / autumn), daylight rig, the
// player's physics + camera, rival AI, destructible props, gates, effects,
// audio and the 90-second run session. main.ts routes UI around it.
import * as THREE from 'three';
import { CARS, vehicleParams } from '../assets/catalog';
import { loadCar, type CarModel } from '../assets/carModel';
import { DriveCamera, type CamMode } from '../camera/driveCamera';
import { Daylight } from '../core/daylight';
import type { Tier } from '../core/quality';
import type { RenderCore } from '../core/renderer';
import type { Input } from '../input/input';
import type { Hud } from '../ui/hud';
import { VehiclePhysics, type VehicleInput } from '../vehicle/physics';
import type { BiomeId, World } from '../world/world';
import { Arena } from '../world/arena';
import { Autumn } from '../world/autumn';
import { Effects } from '../fx/effects';
import { Props, PROP_SCORE } from '../game/props';
import { Gates } from '../game/gates';
import { Rivals, makePilot, type Pilot } from '../game/rivals';
import { Session } from '../game/session';
import type { AudioEngine } from '../audio/audio';

const focus = new THREE.Vector3(), camDir = new THREE.Vector3();
const RIVALS_BY_TIER: Record<Tier['name'], number> = { ULTRA: 3, HIGH: 2, SMOOTH: 1 };
const PROP_LABEL: Record<string, string> = { cone: 'Cone', barrier: 'Barrier', crate: 'Crate', tires: 'Tire stack', hay: 'Hay bale', fence: 'Fence' };

export class DriveStage {
  readonly scene = new THREE.Scene();
  readonly cam = new DriveCamera();
  world: World | null = null;
  car: CarModel | null = null;
  physics: VehiclePhysics | null = null;
  session: Session | null = null;
  readonly fx = new Effects();
  rivals: Rivals | null = null;
  props: Props | null = null;
  gates: Gates | null = null;
  paused = false;
  onFinish: ((s: Session) => void) | null = null;
  private daylight: Daylight | null = null;
  private tier: Tier;
  private t = 0;
  private runToken = 0;
  private pilot: Pilot | null = null;
  /** AI drives the player car (headless QA screenshots, ?demo=1). */
  demo = new URLSearchParams(location.search).has('demo');

  constructor(private core: RenderCore, private input: Input, private hud: Hud, private audio: AudioEngine) {
    this.tier = core.tier;
    this.scene.add(this.fx.group);
  }

  get biome(): BiomeId | null { return this.world?.id ?? null; }

  /** (Re)build the world for a biome. Heavy: call behind the building cover. */
  setWorld(id: BiomeId) {
    if (this.world?.id === id) return;
    this.teardownWorld();
    const w = id === 'autumn' ? new Autumn(this.tier) : new Arena(this.tier);
    this.world = w;
    this.scene.add(w.group);
    this.daylight = new Daylight(this.scene, w.sun);
    this.daylight.applyTier(this.tier);
    this.daylight.bakeEnv(this.core.pmrem, this.tier.envSize);
    this.scene.fog = new THREE.Fog(w.fog.color, w.fog.near, w.fog.far);
    this.props = new Props(w, this.fx); this.scene.add(this.props.group);
    this.gates = new Gates(w); this.scene.add(this.gates.group);
    this.rivals = new Rivals(w);
    this.fx.applyTier(this.tier);
  }

  private teardownWorld() {
    if (!this.world) return;
    this.clearRivals();
    for (const o of [this.world.group, this.props?.group, this.gates?.group]) if (o) this.scene.remove(o);
    this.props?.dispose(); this.gates?.dispose(); this.daylight?.dispose(); this.world.dispose();
    this.props = null; this.gates = null; this.daylight = null; this.world = null; this.rivals = null;
    this.fx.clear();
  }

  enter(car: CarModel) {
    if (!this.world) this.setWorld('arena');
    this.car = car;
    this.scene.add(car.root);
    this.physics = new VehiclePhysics(vehicleParams(car.spec));
    this.pilot = makePilot(this.physics, this.input.state, -2.2, 0.9);
    this.core.renderer.toneMappingExposure = this.world!.exposure;
    this.applyInterior();
    this.restart();
    this.audio.setActive(true);
  }

  /** Fresh run on the current world: spawn, props, gates, rivals, timer. */
  restart() {
    const w = this.world!, ph = this.physics!, R = w.route;
    const token = ++this.runToken;
    const near = R.nearest(w.spawn.x, w.spawn.z), i = near.i, lane = -2.4;
    ph.reset(R.x[i] + R.tz[i] * lane, R.z[i] - R.tx[i] * lane, R.heading(i));
    this.fx.clear();
    this.props!.reset();
    this.gates!.reset(near.s);
    this.session = new Session(w.id === 'autumn' ? 9 : 5);
    this.paused = false;
    this.t = 0;
    this.cam.snap();
    // rivals: other cars from the garage, loaded lazily; they appear when ready
    this.clearRivals();
    const n = RIVALS_BY_TIER[this.tier.name];
    const pool = CARS.filter(c => c.id !== this.car!.spec.id);
    const pref = w.id === 'autumn' ? ['rally', 'suv', 'gt3', 'muscle', 'coupe', 'sedan'] : ['coupe', 'sedan', 'muscle', 'gt3', 'rally', 'suv'];
    pool.sort((a, b) => pref.indexOf(a.id) - pref.indexOf(b.id));
    const slots: [number, number][] = [[0, 2.4], [16, -2.6], [32, 2.6]];
    pool.slice(0, n).forEach((spec, k) => {
      loadCar(spec).then(model => {
        if (token !== this.runToken || !this.rivals || !this.car) return;
        model.setPaint(spec.swatches[1] ?? spec.swatches[0], 'metallic');
        const [ds, ln] = slots[k];
        this.rivals.add(model, near.s + ds, ln, 0.55 + k * 0.15);
        this.scene.add(model.root);
      }).catch(e => console.warn('rival load failed', spec.id, e));
    });
    this.step(0);
  }

  private clearRivals() {
    if (!this.rivals) return;
    for (const r of this.rivals.list) this.scene.remove(r.model.root);
    this.rivals.clear();
  }

  exit(): CarModel | null {
    const car = this.car;
    if (car) this.scene.remove(car.root);
    this.clearRivals();
    this.runToken++;
    this.car = null; this.physics = null; this.session = null;
    this.audio.setActive(false);
    this.core.renderer.toneMappingExposure = 1;
    return car;
  }

  /** Put the car back on the racing line, facing along it. */
  resetCar() {
    const ph = this.physics, w = this.world;
    if (!ph || !w) return;
    const n = w.route.nearest(ph.x, ph.z), R = w.route;
    ph.reset(R.x[n.i], R.z[n.i], R.heading(n.i));
    this.cam.snap();
  }

  setCam(mode: CamMode) { this.cam.setMode(mode); this.applyInterior(); }
  nextCam() { this.cam.next(); this.applyInterior(); return this.cam.label; }

  applyTier(t: Tier) {
    const envChanged = t.envSize !== this.tier.envSize;
    this.tier = t;
    this.fx.applyTier(t);
    if (!this.daylight || !this.world) return;
    this.world.applyTier(t);
    this.daylight.applyTier(t);
    if (envChanged) this.daylight.bakeEnv(this.core.pmrem, t.envSize);
    this.applyInterior();
  }

  private applyInterior() {
    this.car?.setInteriorVisible(this.tier.interior === 'always' || this.cam.mode === 'cockpit');
  }

  step(dt: number) {
    const ph = this.physics, car = this.car, world = this.world, s = this.session;
    if (!ph || !car || !world || !s) return;
    if (this.paused) dt = 0;
    this.t += dt;
    const inp: VehicleInput = this.input.state;
    if (this.demo && this.pilot && s.state === 'running') this.rivals?.drive(this.pilot, dt, [ph, ...(this.rivals?.list.map(r => r.ph) ?? [])]);
    // countdown: hold the car on the line (revving allowed)
    if (s.state === 'countdown') { inp.handbrake = 1; inp.brake = 1; inp.steer = 0; inp.nitro = false; }
    if (s.state === 'finished') { inp.throttle = 0; inp.brake = 0.4; inp.nitro = false; }
    if (dt > 0) ph.update(dt, inp, world);
    if (dt > 0) this.rivals?.update(dt, s.state === 'countdown', ph);
    for (const hit of ph.impacts) { this.cam.bump(hit.strength * 0.6); this.audio.impact(hit.strength); s.crash(hit.strength); }
    // props
    if (this.props && dt > 0) {
      this.props.collide(ph, true);
      for (const r of this.rivals?.list ?? []) this.props.collide(r.ph, false);
      this.props.update(dt);
      for (const e of this.props.events) {
        if (e.player) { s.smash(PROP_SCORE[e.kind], PROP_LABEL[e.kind]); this.cam.bump(0.15 + e.strength * 0.2); }
        this.audio.smash(e.kind);
      }
      this.props.events.length = 0;
    }
    // session + gates
    const wade = world.waterDepth(ph.x, ph.z);
    s.update(dt, {
      angleDeg: Math.abs(ph.driftAngle) * 57.3, kmh: ph.kmh, speed: ph.speed, inWater: wade > 0.15,
      nearRival: this.rivals?.nearest(ph.x, ph.z) ?? Infinity,
    });
    if (this.gates && s.running && this.gates.check(ph.x, ph.z)) { s.gate(); this.audio.gate(); }
    this.gates?.update(dt);
    for (const e of s.events) {
      if (e.type === 'tick') this.audio.tick();
      else if (e.type === 'go') this.audio.tick(true);
      else if (e.type === 'bank') this.audio.bank();
      else if (e.type === 'lost') this.audio.lost();
      else if (e.type === 'mult') this.audio.mult();
      else if (e.type === 'end') this.onFinish?.(s);
    }
    this.hud.events(s.events);
    // visuals
    car.sync(ph, inp.brake > 0.1 && !ph.reversing);
    for (const r of this.rivals?.list ?? []) r.model.sync(r.ph, r.input.brake > 0.1);
    this.cam.update(dt, car, ph);
    focus.set(ph.x, ph.groundY, ph.z);
    world.update(dt, focus, this.cam.camera);
    this.daylight!.follow(focus);
    this.fx.car(dt, 0, car, ph, world);
    this.rivals?.list.forEach((r, k) => this.fx.car(dt, k + 1, r.model, r.ph, world));
    this.fx.update(dt, (x, z) => world.heightAt(x, z));
    this.audio.update(ph, inp.throttle, world.surfaceAt(ph.x, ph.z).name, this.fx.splash);
    // HUD: compass to the armed gate relative to the camera heading
    let gate: { angle: number; dist: number } | null = null;
    if (this.gates && s.state !== 'finished') {
      const g = this.gates.target(ph.x, ph.z);
      this.cam.camera.getWorldDirection(camDir);
      const fl = Math.hypot(camDir.x, camDir.z) || 1, fx = camDir.x / fl, fz = camDir.z / fl;
      const dx = g.x - ph.x, dz = g.z - ph.z;
      gate = { angle: Math.atan2(dx * -fz + dz * fx, dx * fx + dz * fz), dist: g.dist };
    }
    this.hud.update(dt, ph, s, gate, this.core.fps, this.core.tier.name, this.core.scale);
  }
}
