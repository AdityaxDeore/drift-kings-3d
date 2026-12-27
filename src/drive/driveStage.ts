// Drive stage: owns the world scene, daylight rig, vehicle physics and
// driving camera. Worlds are swappable via the World contract (chunk 4).
import * as THREE from 'three';
import type { CarModel } from '../assets/carModel';
import { vehicleParams } from '../assets/catalog';
import { DriveCamera, type CamMode } from '../camera/driveCamera';
import { Daylight } from '../core/daylight';
import type { Tier } from '../core/quality';
import type { RenderCore } from '../core/renderer';
import type { Input } from '../input/input';
import type { Hud } from '../ui/hud';
import { VehiclePhysics, type VehicleInput } from '../vehicle/physics';
import type { World } from '../world/world';

const focus = new THREE.Vector3();

export class DriveStage {
  readonly scene = new THREE.Scene();
  readonly cam = new DriveCamera();
  world: World | null = null;
  car: CarModel | null = null;
  physics: VehiclePhysics | null = null;
  private daylight: Daylight | null = null;
  private tier: Tier;
  private t = 0;
  /** Scripted drift pattern for headless QA screenshots (?demo=1). */
  demo = new URLSearchParams(location.search).has('demo');

  constructor(private core: RenderCore, private input: Input, private hud: Hud, private makeWorld: (t: Tier) => World) {
    this.tier = core.tier;
  }

  private ensureWorld() {
    if (this.world) return;
    this.world = this.makeWorld(this.tier);
    this.scene.add(this.world.group);
    this.daylight = new Daylight(this.scene, this.world.sun);
    this.daylight.applyTier(this.tier);
    this.daylight.bakeEnv(this.core.pmrem, this.tier.envSize);
    const fogColor = new THREE.Color(0xb9c9d8);
    this.scene.fog = new THREE.Fog(fogColor, 260, 1800);
  }

  enter(car: CarModel) {
    this.ensureWorld();
    this.car = car;
    this.scene.add(car.root);
    this.physics = new VehiclePhysics(vehicleParams(car.spec));
    const s = this.world!.spawn;
    this.physics.reset(s.x, s.z, s.heading);
    this.t = 0;
    this.applyInterior();
    this.cam.snap();
    this.step(0);
  }

  exit(): CarModel | null {
    const car = this.car;
    if (car) this.scene.remove(car.root);
    this.car = null; this.physics = null;
    return car;
  }

  resetCar() {
    if (!this.physics) return;
    const p = this.physics;
    // respawn in place, upright, stopped
    p.reset(p.x, p.z, p.h);
    this.cam.snap();
  }

  setCam(mode: CamMode) { this.cam.setMode(mode); this.applyInterior(); }
  nextCam() { this.cam.next(); this.applyInterior(); return this.cam.label; }

  applyTier(t: Tier) {
    const envChanged = t.envSize !== this.tier.envSize;
    this.tier = t;
    if (!this.daylight) return;
    this.daylight.applyTier(t);
    if (envChanged) this.daylight.bakeEnv(this.core.pmrem, t.envSize);
    this.applyInterior();
  }

  private applyInterior() {
    this.car?.setInteriorVisible(this.tier.interior === 'always' || this.cam.mode === 'cockpit');
  }

  private demoInput(inp: VehicleInput) {
    const t = this.t % 9;
    inp.nitro = false; inp.brake = 0;
    if (t < 2.6) { inp.throttle = 1; inp.steer = 0; inp.handbrake = 0; }
    else if (t < 2.95) { inp.throttle = 0.3; inp.steer = 1; inp.handbrake = 1; }
    else if (t < 7) { inp.throttle = 0.8; inp.steer = 0.45; inp.handbrake = 0; }
    else { inp.throttle = 0.4; inp.steer = 0; inp.handbrake = 0; }
  }

  step(dt: number) {
    const ph = this.physics, car = this.car, world = this.world;
    if (!ph || !car || !world) return;
    this.t += dt;
    const inp = this.input.state;
    if (this.demo) this.demoInput(inp);
    ph.update(dt, inp, world);
    for (const hit of ph.impacts) this.cam.bump(hit.strength * 0.6);
    car.sync(ph, inp.brake > 0.1 && !ph.reversing);
    this.cam.update(dt, car, ph);
    focus.set(ph.x, ph.groundY, ph.z);
    world.update(dt, focus);
    this.daylight!.follow(focus);
    this.hud.update(dt, ph, this.core.fps, this.core.tier.name, this.core.scale);
  }
}
