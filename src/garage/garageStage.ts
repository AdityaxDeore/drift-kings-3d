// Garage studio: dark showroom, softbox-strip environment for long paint
// highlights, turntable with LED rim, glossy floor with a mirrored car
// beneath it (ULTRA/HIGH) for the showroom reflection, drag-to-orbit.
import * as THREE from 'three';
import type { CarModel } from '../assets/carModel';
import type { Tier } from '../core/quality';
import { radialFade } from '../core/textures';

const ease = (t: number) => 1 - Math.pow(1 - t, 3);

export class GarageStage {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.1, 200);
  private turntable = new THREE.Group();
  private carSlot = new THREE.Group();
  private mirrorSlot = new THREE.Group();
  private floor: THREE.Mesh<THREE.CircleGeometry, THREE.MeshStandardMaterial>;
  private key: THREE.DirectionalLight;
  private car: CarModel | null = null;
  private mirror: THREE.Object3D | null = null;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private orbit = { az: 2.3, el: 0.1, dist: 8, targetAz: 2.3, targetEl: 0.1 };
  private drag: { id: number; x: number; y: number } | null = null;
  private idle = 0;
  private spinIn = 1;
  private useMirror = true;

  constructor(private canvas: HTMLCanvasElement) {
    const s = this.scene;
    s.background = new THREE.Color(0x0b0c0e);
    s.fog = new THREE.Fog(0x0b0c0e, 16, 34);

    // backdrop: soft vertical gradient dome
    const dome = new THREE.Mesh(new THREE.SphereGeometry(60, 32, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: new THREE.Color(0x1a1d22) }, mid: { value: new THREE.Color(0x0f1013) }, bottom: { value: new THREE.Color(0x060607) } },
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
      fragmentShader: 'uniform vec3 top; uniform vec3 mid; uniform vec3 bottom; varying vec3 vP; void main(){ float h = vP.y; vec3 c = h > 0. ? mix(mid, top, smoothstep(0., .6, h)) : mix(mid, bottom, smoothstep(0., .25, -h)); gl_FragColor = vec4(c, 1.); }',
    }));
    s.add(dome);

    // floor
    this.floor = new THREE.Mesh(new THREE.CircleGeometry(16, 64).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({
      color: 0x0c0d0f, roughness: 0.46, metalness: 0.0, transparent: true, opacity: 0.82, alphaMap: radialFade(0.5), envMapIntensity: 0.35,
    }));
    this.floor.receiveShadow = true;
    this.floor.renderOrder = 1;
    s.add(this.floor);

    // turntable: brushed disc flush with floor + LED rim
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(3.5, 3.5, 0.05, 96), new THREE.MeshStandardMaterial({ color: 0x1b1d21, metalness: 0.85, roughness: 0.38, transparent: true, opacity: 0.9 }));
    disc.position.y = -0.02; disc.receiveShadow = true; disc.renderOrder = 2;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(3.52, 0.014, 6, 160).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffa865, emissiveIntensity: 1.7 }));
    rim.position.y = 0.006;
    this.turntable.add(disc, rim, this.carSlot);
    s.add(this.turntable);
    this.mirrorSlot.scale.y = -1;
    s.add(this.mirrorSlot);

    // lights: key (shadow), cool rim, warm kicker — env does the rest
    this.key = new THREE.DirectionalLight(0xffffff, 1.6);
    this.key.position.set(-3, 10, -4);
    this.key.castShadow = true;
    const sc = this.key.shadow.camera;
    sc.left = sc.bottom = -5; sc.right = sc.top = 5; sc.near = 1; sc.far = 25;
    this.key.shadow.bias = -0.0003; this.key.shadow.normalBias = 0.02;
    const rimL = new THREE.DirectionalLight(0x9cc4ff, 1.3); rimL.position.set(6, 3, -6);
    const kick = new THREE.DirectionalLight(0xffc9a0, 0.6); kick.position.set(-7, 1.5, -3);
    s.add(this.key, rimL, kick, new THREE.HemisphereLight(0x8090a0, 0x050505, 0.25));
    this.bindOrbit();
  }

  /** Studio environment: dark room with long softbox strips (paint highlights). */
  bakeEnv(pmrem: THREE.PMREMGenerator, size: number) {
    const env = new THREE.Scene();
    env.background = new THREE.Color(0x050506);
    const panel = (w: number, h: number, x: number, y: number, z: number, intensity: number, color = 0xffffff) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), side: THREE.DoubleSide }));
      m.position.set(x, y, z); m.lookAt(0, 0.5, 0); env.add(m);
    };
    for (let i = -2; i <= 2; i++) panel(1.0, 14, i * 2.6, 8, 0, 1.8);      // ceiling strips
    panel(14, 2.2, 0, 3.2, -9, 1.6, 0xcfe0ff);                               // back wall band (cool)
    panel(10, 1.6, -9, 2.4, 2, 1.4, 0xffe2c4);                               // left warm band
    panel(10, 1.6, 9, 2.2, 3, 1.1);                                         // right band
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x0c0c0d }));
    floor.position.y = -0.5; env.add(floor);
    this.envRT?.dispose();
    this.envRT = pmrem.fromScene(env, 0.035, 0.1, 100, { size });
    this.scene.environment = this.envRT.texture;
    env.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } });
  }

  applyTier(t: Tier) {
    this.useMirror = t.mirror;
    this.key.shadow.mapSize.setScalar(t.shadowMap >= 2048 ? 2048 : 1024);
    this.key.shadow.map?.dispose(); this.key.shadow.map = null as never;
    this.key.shadow.radius = t.shadowRadius + 2;
    this.floor.material.opacity = t.mirror ? 0.82 : 1;
    this.floor.material.transparent = t.mirror;
    this.floor.material.needsUpdate = true;
    this.refreshMirror();
  }

  setCar(car: CarModel, animate = true) {
    if (this.car) this.carSlot.remove(this.car.root);
    this.car = car;
    car.root.position.set(0, 0, 0); car.root.rotation.set(0, 0, 0);
    car.setInteriorVisible(true);
    this.carSlot.add(car.root);
    this.refreshMirror();
    this.orbit.dist = 4.2 + car.spec.length * 1.05;
    if (animate) this.spinIn = 0;
  }

  /** Detach the current car (it moves to the drive stage). */
  release() { if (this.car) this.carSlot.remove(this.car.root); this.car = null; this.refreshMirror(); }

  private refreshMirror() {
    if (this.mirror) { this.mirrorSlot.remove(this.mirror); this.mirror = null; }
    if (!this.car || !this.useMirror) return;
    this.mirror = this.car.cloneVisual();
    this.mirror.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) m.castShadow = false; if (o.name === 'contactShadow') o.visible = false; });
    this.mirrorSlot.add(this.mirror);
  }

  private bindOrbit() {
    const c = this.canvas;
    c.addEventListener('pointerdown', e => {
      if (!this.active) return;
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      c.setPointerCapture(e.pointerId);
    });
    c.addEventListener('pointermove', e => {
      if (!this.drag || e.pointerId !== this.drag.id) return;
      this.orbit.targetAz -= (e.clientX - this.drag.x) * 0.006;
      this.orbit.targetEl = THREE.MathUtils.clamp(this.orbit.targetEl + (e.clientY - this.drag.y) * 0.003, 0.02, 0.6);
      this.drag.x = e.clientX; this.drag.y = e.clientY; this.idle = 0;
    });
    const up = (e: PointerEvent) => { if (this.drag?.id === e.pointerId) this.drag = null; };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', e => { if (this.active) this.orbit.dist = THREE.MathUtils.clamp(this.orbit.dist + e.deltaY * 0.004, 6, 14); }, { passive: true });
  }
  active = false;

  update(dt: number) {
    const o = this.orbit;
    this.idle += dt;
    if (!this.drag && this.idle > 2.5) o.targetAz += dt * 0.16;  // slow showroom drift
    o.az += (o.targetAz - o.az) * (1 - Math.exp(-dt * 6));
    o.el += (o.targetEl - o.el) * (1 - Math.exp(-dt * 6));
    if (this.spinIn < 1) {
      this.spinIn = Math.min(1, this.spinIn + dt * 1.6);
      this.turntable.rotation.y = (1 - ease(this.spinIn)) * -0.9;
    }
    this.mirrorSlot.rotation.y = this.turntable.rotation.y;
    const portrait = innerWidth / innerHeight < 0.9;
    const dist = o.dist * (portrait ? 1.55 : 1);
    const cam = this.camera;
    cam.position.set(Math.sin(o.az) * Math.cos(o.el) * dist, 0.55 + Math.sin(o.el) * dist, Math.cos(o.az) * Math.cos(o.el) * dist);
    cam.lookAt(0, portrait ? 0.2 : 0.62, 0);
    // shift the car right of centre on wide screens (UI lives on the left)
    const off = portrait ? 0 : -Math.min(5.5, (innerWidth / innerHeight - 1) * 4.6);
    if (cam.filmOffset !== off) { cam.filmOffset = off; cam.updateProjectionMatrix(); }
  }
}
