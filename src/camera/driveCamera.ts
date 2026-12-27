// Driving cameras. Chase keeps the car large in frame and swings towards
// the travel direction in a drift (you see the car's flank, not just its
// bumper); hood and cockpit ride on the sprung chassis anchors.
import * as THREE from 'three';
import type { CarModel } from '../assets/carModel';
import type { VehiclePhysics } from '../vehicle/physics';

export type CamMode = 'chase' | 'hood' | 'cockpit';
export const CAM_MODES: CamMode[] = ['chase', 'hood', 'cockpit'];
const CAM_LABEL: Record<CamMode, string> = { chase: 'Chase', hood: 'Hood', cockpit: 'Cockpit' };

const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), q = new THREE.Quaternion();

export class DriveCamera {
  readonly camera = new THREE.PerspectiveCamera(52, 16 / 9, 0.08, 6000);
  mode: CamMode = 'chase';
  private yaw = 0;
  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private fov = 52;
  private shake = 0;
  private first = true;

  get label() { return CAM_LABEL[this.mode]; }

  setMode(m: CamMode) { this.mode = m; this.first = true; }
  next() { this.setMode(CAM_MODES[(CAM_MODES.indexOf(this.mode) + 1) % CAM_MODES.length]); return this.mode; }
  snap() { this.first = true; }
  bump(strength: number) { this.shake = Math.min(1, this.shake + strength); }

  update(dt: number, car: CarModel, ph: VehiclePhysics) {
    const cam = this.camera;
    const speed = ph.speed;
    const kmh = speed * 3.6;
    car.root.updateMatrixWorld(true);
    if (this.mode === 'chase') {
      const spec = car.spec;
      // blend heading with velocity direction while sliding
      const velYaw = speed > 3 ? Math.atan2(-ph.vx, -ph.vz) : ph.h;
      let dv = velYaw - ph.h; dv = Math.atan2(Math.sin(dv), Math.cos(dv));
      const reversing = ph.u < -1;
      const targetYaw = reversing ? ph.h : ph.h + dv * 0.55;
      let dy = targetYaw - this.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      this.yaw += this.first ? dy : dy * (1 - Math.exp(-dt * 5));
      const dist = 3.1 + spec.length * 0.52 + Math.min(1.2, kmh / 160);
      const height = 1.05 + spec.roof * 0.42;
      const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
      const target = v1.set(ph.x - fx * dist, ph.groundY + height, ph.z - fz * dist);
      const k = this.first ? 1 : 1 - Math.exp(-dt * 10);
      this.pos.lerp(target, k);
      const lookAt = v2.set(ph.x + fx * 2.4, ph.groundY + spec.roof * 0.62, ph.z + fz * 2.4);
      this.look.lerp(lookAt, this.first ? 1 : 1 - Math.exp(-dt * 14));
      cam.position.copy(this.pos);
      cam.near = 0.1;
      this.fov = 50 + Math.min(16, kmh * 0.07) + (ph.nitroActive ? 5 : 0);
      cam.lookAt(this.look);
    } else {
      const anchor = this.mode === 'hood' ? car.hood : car.eye;
      anchor.getWorldPosition(cam.position);
      // ride with the chassis but keep the horizon calmer than the body
      anchor.getWorldQuaternion(q);
      const e = new THREE.Euler().setFromQuaternion(q, 'YXZ');
      e.x *= 0.5; e.z *= 0.5;
      e.y += (this.mode === 'cockpit' ? 0.12 : 0.05) * ph.driftAngle;
      cam.quaternion.setFromEuler(e);
      cam.near = this.mode === 'cockpit' ? 0.02 : 0.05;
      this.fov = (this.mode === 'cockpit' ? 66 : 62) + Math.min(10, kmh * 0.045) + (ph.nitroActive ? 4 : 0);
    }
    // impact shake + high-speed buzz
    this.shake = Math.max(0, this.shake - dt * 2.2);
    const buzz = Math.min(1, kmh / 260) * 0.0035 + this.shake * 0.05;
    if (buzz > 0) {
      const t = performance.now() * 0.001;
      cam.position.x += Math.sin(t * 61) * buzz; cam.position.y += Math.sin(t * 47 + 1) * buzz;
    }
    if (Math.abs(cam.fov - this.fov) > 0.01 || this.first) {
      cam.fov += (this.fov - cam.fov) * (this.first ? 1 : 1 - Math.exp(-dt * 4));
      cam.updateProjectionMatrix();
    }
    this.first = false;
  }
}
