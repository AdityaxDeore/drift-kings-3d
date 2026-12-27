// Runtime car rig. Loads a Draco GLB lazily, then collapses its ~260 nodes
// into a handful of merged meshes per material (body, interior, steering
// wheel, 4 wheels) so a 160k-tri car costs ~60 draw calls instead of ~300.
// Hierarchy:  root (world pose)  ->  chassis (pitch/roll/heave about CG)
//               -> body meshes, interior, steering wheel, eye/hood anchors
//             root -> wheel steer pivots -> spin -> merged wheel meshes
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CarSpec } from './catalog';
import { contactShadowTexture, flakeTexture } from '../core/textures';
import type { VehiclePhysics } from '../vehicle/physics';

const BASE = import.meta.env.BASE_URL;
// three r188 bundles the Draco WASM decoder via import.meta.url (hashed asset)
const draco = new DRACOLoader();
const loader = new GLTFLoader().setDRACOLoader(draco);
const cache = new Map<string, Promise<CarModel>>();

export type Finish = 'gloss' | 'metallic' | 'matte';
const WHEELS = ['Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR'] as const;
const INTERIOR_NAME = /^(seat|dash|cage|harness|gauge|aux_gauge|pedal|console|tunnel|door_card|door_pull|shift|hydro|hb_grip|cockpit|binnacle|extinguisher|rv_mirror|visor|bench|rear_seat|cluster|headliner|net|glovebox|speaker)/i;
const INTERIOR_MAT = /^(Interior|Seat|SeatAccent|Gauge|Screen)/;
const STEER_NAME = /^(steer|steering_wheel)/i;
const PIVOT_Y = 0.5; // chassis pitch/roll pivot height (m)

export interface WheelRig { steer: THREE.Group; spin: THREE.Group; front: boolean }

export class CarModel {
  readonly root = new THREE.Group();
  readonly chassis = new THREE.Group();
  readonly interior = new THREE.Group();
  readonly steeringWheel = new THREE.Group();
  readonly eye = new THREE.Object3D();
  readonly hood = new THREE.Object3D();
  readonly wheels: WheelRig[] = [];
  readonly paint: THREE.MeshPhysicalMaterial;
  readonly rearLights: THREE.MeshStandardMaterial[] = [];
  readonly materials = new Map<string, THREE.Material>();
  tris = 0;
  drawCalls = 0;
  private steerAxis = new THREE.Vector3(0, 0, 1);
  private steerBase = new THREE.Quaternion();
  finish: Finish = 'metallic';

  constructor(readonly spec: CarSpec, gltfScene: THREE.Object3D) {
    this.root.name = `car_${spec.id}`;
    const pivot = new THREE.Group();
    pivot.position.y = PIVOT_Y;
    this.chassis.position.y = -PIVOT_Y;
    pivot.add(this.chassis);
    this.root.add(pivot);
    this.chassis.add(this.interior);
    this.root.userData.pivot = pivot;

    gltfScene.updateMatrixWorld(true);
    const toGame = new THREE.Matrix4().makeRotationY(Math.PI / 2); // model +X front -> game -Z
    type Bucket = { mat: THREE.Material; geos: THREE.BufferGeometry[] };
    const body = new Map<string, Bucket>(), inner = new Map<string, Bucket>(), steer = new Map<string, Bucket>();
    const wheelBuckets = WHEELS.map(() => new Map<string, Bucket>());
    const wheelNodes = WHEELS.map(n => gltfScene.getObjectByName(n)!);
    const m = new THREE.Matrix4();

    gltfScene.traverse(o => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mat = this.material(mesh.material as THREE.Material);
      // find owning wheel / top-level part name
      let wi = -1, top: THREE.Object3D = mesh;
      for (let p: THREE.Object3D | null = mesh; p; p = p.parent) {
        const k = wheelNodes.indexOf(p);
        if (k >= 0) { wi = k; break; }
        if (p.parent && p.parent.parent === gltfScene) top = p;
      }
      let bucket: Map<string, Bucket>;
      if (wi >= 0) {
        // wheel-local: strip node translation, keep orientation in game axes
        m.copy(toGame).multiply(new THREE.Matrix4().copy(wheelNodes[wi].matrixWorld).invert()).multiply(mesh.matrixWorld);
        bucket = wheelBuckets[wi];
      } else {
        m.copy(toGame).multiply(mesh.matrixWorld);
        const nm = top.name || mesh.name;
        bucket = STEER_NAME.test(nm) ? steer : (INTERIOR_NAME.test(nm) || INTERIOR_MAT.test(mat.name)) ? inner : body;
      }
      const g = normalizeGeometry(mesh.geometry, m);
      const key = mat.name;
      let b = bucket.get(key);
      if (!b) bucket.set(key, b = { mat, geos: [] });
      b.geos.push(g);
    });

    const emit = (buckets: Map<string, Bucket>, parent: THREE.Object3D, interior: boolean) => {
      for (const { mat, geos } of buckets.values()) {
        const g = mergeGeometries(geos, false);
        geos.forEach(x => x.dispose());
        if (!g) continue;
        const mesh = new THREE.Mesh(g, mat);
        const transparent = (mat as THREE.MeshStandardMaterial).transparent;
        mesh.castShadow = !interior && !transparent;
        mesh.receiveShadow = !transparent;
        parent.add(mesh);
        this.tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
        this.drawCalls++;
      }
    };
    emit(body, this.chassis, false);
    emit(inner, this.interior, true);

    // steering wheel: pivot at its centre, axis roughly towards the driver's eye
    const sw = new THREE.Group();
    emit(steer, sw, true);
    const box = new THREE.Box3().setFromObject(sw);
    if (!box.isEmpty()) {
      const c = box.getCenter(new THREE.Vector3());
      sw.children.forEach(ch => (ch as THREE.Mesh).geometry.translate(-c.x, -c.y, -c.z));
      this.steeringWheel.position.copy(c);
      this.steerAxis.set(spec.eye[0], spec.eye[1], spec.eye[2]).sub(c).normalize();
    }
    this.steeringWheel.add(sw);
    this.interior.add(this.steeringWheel);

    // wheels
    spec.hubs.forEach((hub, i) => {
      const steerG = new THREE.Group(), spinG = new THREE.Group();
      steerG.position.set(hub[0], hub[1], hub[2]);
      steerG.add(spinG);
      emit(wheelBuckets[i], spinG, false);
      this.root.add(steerG);
      this.wheels.push({ steer: steerG, spin: spinG, front: i < 2 });
    });

    // anchors
    // cockpit: a touch lower + forward of the report eye so the dash and
    // wheel fill the lower frame; hood cam sits forward on the bonnet
    this.eye.position.set(spec.eye[0], spec.eye[1] - 0.035, spec.eye[2] - 0.1);
    this.eye.rotation.x = -0.05;
    this.hood.position.set(spec.hood[0], spec.hood[1] + 0.1, spec.hood[2] - spec.length * 0.09);
    this.chassis.add(this.eye, this.hood);

    // soft contact shadow (grounds the car on every tier)
    const blob = new THREE.Mesh(
      new THREE.PlaneGeometry(spec.width * 1.25, spec.length * 1.12).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: contactShadowTexture(), transparent: true, depthWrite: false, opacity: 0.85, color: 0x000000, polygonOffset: true, polygonOffsetFactor: -2 }));
    blob.name = 'contactShadow';
    blob.position.y = 0.012; blob.renderOrder = -1;
    this.root.add(blob);

    this.paint = this.materials.get(`Paint_${spec.id}`) as THREE.MeshPhysicalMaterial;
    this.root.traverse(o => { if ((o as THREE.Mesh).isMesh) o.frustumCulled = true; });
  }

  /** Upgrade/collect GLB materials once per name. */
  private material(src: THREE.Material): THREE.Material {
    const hit = this.materials.get(src.name);
    if (hit) return hit;
    const s = src as THREE.MeshPhysicalMaterial;
    let out: THREE.Material = s;
    const n = s.name;
    if (n.startsWith('Paint')) {
      const p = new THREE.MeshPhysicalMaterial({ name: n, color: s.color.clone(), clearcoat: 1, clearcoatRoughness: 0.035, roughnessMap: flakeTexture(), envMapIntensity: 1.15 });
      out = p;
    } else if (n === 'Glass') {
      // tinted, strongly reflective glazing so cabins read closed, not open-top
      out = new THREE.MeshPhysicalMaterial({ name: n, color: 0x0a0f14, metalness: 0, roughness: 0.02, transparent: true, opacity: 0.68,
        depthWrite: false, envMapIntensity: 2.2, clearcoat: 1, clearcoatRoughness: 0.02, specularIntensity: 1, side: THREE.DoubleSide });
    } else if (n === 'LensClear') {
      Object.assign(s, { depthWrite: false, envMapIntensity: 1.5 });
    } else if (n.startsWith('LightRear')) {
      this.rearLights.push(s);
    } else if (n === 'Tire') {
      s.color.setRGB(0.028, 0.028, 0.03); s.roughness = 0.88; s.envMapIntensity = 0.5;
    } else if (n === 'Chrome' || n.startsWith('Rim') || n === 'Exhaust') {
      s.envMapIntensity = 1.4;
    }
    this.materials.set(n, out);
    return out;
  }

  setPaint(hex: string, finish: Finish = this.finish) {
    this.finish = finish;
    const p = this.paint;
    if (!p) return;
    p.color.set(hex);
    if (finish === 'gloss') { p.metalness = 0.08; p.roughness = 0.2; p.clearcoat = 1; p.clearcoatRoughness = 0.03; p.roughnessMap = null; }
    if (finish === 'metallic') { p.metalness = 0.62; p.roughness = 0.34; p.clearcoat = 1; p.clearcoatRoughness = 0.04; p.roughnessMap = flakeTexture(); }
    if (finish === 'matte') { p.metalness = 0.05; p.roughness = 0.62; p.clearcoat = 0; p.roughnessMap = null; }
    p.needsUpdate = true;
  }

  setInteriorVisible(v: boolean) { this.interior.visible = v; }

  /** Pose the rig from the physics state. */
  sync(ph: VehiclePhysics, braking: boolean) {
    this.root.position.set(ph.x, ph.groundY, ph.z);
    this.root.rotation.set(ph.groundPitch, ph.h, ph.groundRoll, 'YXZ');
    const pivot = this.root.userData.pivot as THREE.Group;
    pivot.rotation.set(ph.pitch, 0, ph.roll);
    pivot.position.y = PIVOT_Y + ph.heave;
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      if (w.front) w.steer.rotation.y = ph.steerAngle;
      w.spin.rotation.x = -ph.wheelSpin[i];
    }
    this.steeringWheel.quaternion.setFromAxisAngle(this.steerAxis, -ph.steerAngle * 7).multiply(this.steerBase);
    for (const l of this.rearLights) l.emissiveIntensity = braking ? 7 : 1.8;
  }

  /** Clone sharing geometry + materials (garage reflection, AI cars later). */
  cloneVisual(): THREE.Group { return this.root.clone(true); }

  dispose() {
    this.root.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); });
    this.materials.forEach(m => m.dispose());
  }
}

/** Clone + bake transform, reduce to position/normal/uv, always indexed. */
function normalizeGeometry(src: THREE.BufferGeometry, m: THREE.Matrix4) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', src.attributes.position.clone());
  if (src.attributes.normal) g.setAttribute('normal', src.attributes.normal.clone());
  const n = g.attributes.position.count;
  g.setAttribute('uv', src.attributes.uv ? src.attributes.uv.clone() : new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  if (src.index) g.setIndex(src.index.clone());
  else g.setIndex([...Array(n).keys()]);
  if (!g.attributes.normal) g.computeVertexNormals();
  // quantised Draco attributes may be normalized ints: convert to float for merging
  for (const k of ['position', 'normal', 'uv']) {
    const a = g.attributes[k] as THREE.BufferAttribute;
    if (!(a.array instanceof Float32Array) || a.normalized) {
      const f = new Float32Array(a.count * a.itemSize);
      for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) f[i * a.itemSize + c] = a.getComponent(i, c);
      g.setAttribute(k, new THREE.BufferAttribute(f, a.itemSize));
    }
  }
  g.applyMatrix4(m);
  return g;
}

export function loadCar(spec: CarSpec, onProgress?: (f: number) => void): Promise<CarModel> {
  const hit = cache.get(spec.id);
  if (hit) return hit;
  const p = loader.loadAsync(`${BASE}models/${spec.file}`, e => {
    if (onProgress && e.total) onProgress(e.loaded / e.total);
  }).then(gltf => {
    const model = new CarModel(spec, gltf.scene);
    model.setPaint(spec.swatches[0], 'metallic');
    return model;
  });
  p.catch(() => cache.delete(spec.id));
  cache.set(spec.id, p);
  return p;
}

export const isCarCached = (id: string) => cache.has(id);
