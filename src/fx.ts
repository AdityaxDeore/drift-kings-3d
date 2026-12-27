import * as THREE from 'three';
import { smokeSprite } from './textures';

// Particle systems (single draw call each, preallocated ring buffers):
// tyre smoke (soft alpha points), wall-scrape sparks (additive), rain,
// and fading skid-mark ribbons laid by the rear tyres.

const pointShader = (additive: boolean) => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false,
  blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  uniforms: { uTex: { value: smokeSprite() } },
  vertexShader: `
    attribute float aSize; attribute float aAlpha; attribute vec3 aColor;
    varying float vA; varying vec3 vC;
    void main(){ vA=aAlpha; vC=aColor;
      vec4 mv = modelViewMatrix * vec4(position,1.0);
      gl_PointSize = aSize * 320.0 / max(1.0,-mv.z);
      gl_Position = projectionMatrix * mv; }`,
  fragmentShader: `
    uniform sampler2D uTex; varying float vA; varying vec3 vC;
    void main(){ vec4 t = texture2D(uTex, gl_PointCoord);
      gl_FragColor = vec4(vC, t.a * vA); if (gl_FragColor.a < 0.003) discard; }`,
});

export class ParticlePool {
  points: THREE.Points;
  private pos: Float32Array; private col: Float32Array;
  private size: Float32Array; private alpha: Float32Array;
  private vel: Float32Array; private life: Float32Array; private maxLife: Float32Array;
  private grow: Float32Array; private baseAlpha: Float32Array; private drag: number; private grav: number;
  private cursor = 0; readonly capacity: number;
  activeCap: number; // quality scaling: spawn only into first N slots

  constructor(capacity: number, additive: boolean, drag = 1.2, grav = 0) {
    this.capacity = capacity; this.activeCap = capacity;
    this.drag = drag; this.grav = grav;
    this.pos = new Float32Array(capacity * 3).fill(-999);
    this.col = new Float32Array(capacity * 3);
    this.size = new Float32Array(capacity);
    this.alpha = new Float32Array(capacity);
    this.vel = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity).fill(1);
    this.grow = new Float32Array(capacity);
    this.baseAlpha = new Float32Array(capacity);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));
    this.points = new THREE.Points(geo, pointShader(additive));
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 8 : 7;
  }

  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number,
        life: number, size: number, grow: number, alpha: number,
        r: number, g: number, b: number) {
    const i = this.cursor; this.cursor = (this.cursor + 1) % Math.max(1, this.activeCap);
    this.pos.set([x, y, z], i * 3); this.vel.set([vx, vy, vz], i * 3);
    this.col.set([r, g, b], i * 3);
    this.life[i] = life; this.maxLife[i] = life;
    this.size[i] = size; this.grow[i] = grow; this.baseAlpha[i] = alpha;
  }

  update(dt: number) {
    const damp = Math.exp(-this.drag * dt);
    for (let i = 0; i < this.capacity; i++) {
      if (this.life[i] <= 0) { this.alpha[i] = 0; continue; }
      this.life[i] -= dt;
      const j = i * 3;
      this.vel[j] *= damp; this.vel[j + 2] *= damp;
      this.vel[j + 1] = this.vel[j + 1] * damp + this.grav * dt;
      this.pos[j] += this.vel[j] * dt;
      this.pos[j + 1] += this.vel[j + 1] * dt;
      this.pos[j + 2] += this.vel[j + 2] * dt;
      if (this.pos[j + 1] < 0.05) this.pos[j + 1] = 0.05;
      this.size[i] += this.grow[i] * dt;
      const t = Math.max(0, this.life[i] / this.maxLife[i]);
      this.alpha[i] = this.baseAlpha[i] * Math.min(1, t * 3) * Math.min(1, (1 - t) * 6 + 0.25);
    }
    const geo = this.points.geometry;
    geo.attributes.position.needsUpdate = true;
    geo.attributes.aAlpha.needsUpdate = true;
    geo.attributes.aSize.needsUpdate = true;
    geo.attributes.aColor.needsUpdate = true;
  }
}

/** Rain: points recycled in a box around the car. */
export class Rain {
  points: THREE.Points;
  private pos: Float32Array; readonly capacity: number;
  constructor(capacity = 5200) {
    this.capacity = capacity;
    this.pos = new Float32Array(capacity * 3);
    for (let i = 0; i < capacity; i++)
      this.pos.set([(Math.random() - .5) * 90, Math.random() * 44, (Math.random() - .5) * 90], i * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.points = new THREE.Points(geo, new THREE.PointsMaterial({
      color: 0xaaccee, size: 0.09, transparent: true, opacity: 0.34,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    this.points.frustumCulled = false;
  }
  setCount(n: number) { this.points.geometry.setDrawRange(0, Math.min(n, this.capacity)); }
  update(dt: number, cx: number, cz: number) {
    const p = this.pos;
    for (let i = 0; i < this.capacity; i++) {
      const j = i * 3;
      p[j + 1] -= dt * 36; p[j] += dt * 3.5; // wind slant
      if (p[j + 1] < 0) {
        p[j] = cx + (Math.random() - .5) * 90;
        p[j + 1] = 40 + Math.random() * 6;
        p[j + 2] = cz + (Math.random() - .5) * 90;
      }
    }
    this.points.geometry.attributes.position.needsUpdate = true;
  }
}

/** Skid ribbons: ring buffer of quads, vertex-alpha fade over ~14s. */
export class SkidMarks {
  mesh: THREE.Mesh;
  private readonly maxQuads = 2600;
  private pos: Float32Array; private alpha: Float32Array; private age: Float32Array;
  private cursor = 0; private fadeTimer = 0;
  private lastL: THREE.Vector3 | null = null;
  private lastR: THREE.Vector3 | null = null;

  constructor() {
    const verts = this.maxQuads * 6; // 2 tris per quad, non-indexed
    this.pos = new Float32Array(verts * 3).fill(-999);
    this.alpha = new Float32Array(verts);
    this.age = new Float32Array(this.maxQuads).fill(1e9);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      vertexShader: `attribute float aAlpha; varying float vA;
        void main(){ vA=aAlpha; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: `varying float vA;
        void main(){ gl_FragColor=vec4(vec3(0.015,0.015,0.02), vA); }`,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
  }

  private quad(a: THREE.Vector3, b: THREE.Vector3, width: number, dir: THREE.Vector3) {
    const px = -dir.z * width / 2, pz = dir.x * width / 2;
    const v = [
      a.x - px, 0.02, a.z - pz, a.x + px, 0.02, a.z + pz, b.x - px, 0.02, b.z - pz,
      a.x + px, 0.02, a.z + pz, b.x + px, 0.02, b.z + pz, b.x - px, 0.02, b.z - pz,
    ];
    const i = this.cursor; this.cursor = (this.cursor + 1) % this.maxQuads;
    this.pos.set(v, i * 18);
    this.alpha.fill(0.62, i * 6, i * 6 + 6);
    this.age[i] = 0;
    this.mesh.geometry.attributes.position.needsUpdate = true;
    this.mesh.geometry.attributes.aAlpha.needsUpdate = true;
  }

  /** Call each frame while rear tyres are sliding. */
  lay(left: THREE.Vector3, right: THREE.Vector3, dir: THREE.Vector3) {
    if (this.lastL && this.lastR) {
      if (left.distanceToSquared(this.lastL) > 0.16) {
        this.quad(this.lastL, left, 0.30, dir);
        this.quad(this.lastR, right, 0.30, dir);
        this.lastL = left.clone(); this.lastR = right.clone();
      }
    } else { this.lastL = left.clone(); this.lastR = right.clone(); }
  }
  lift() { this.lastL = null; this.lastR = null; }

  update(dt: number) {
    this.fadeTimer += dt;
    if (this.fadeTimer < 0.25) return;
    const step = this.fadeTimer; this.fadeTimer = 0;
    let dirty = false;
    for (let i = 0; i < this.maxQuads; i++) {
      if (this.age[i] > 16) continue;
      this.age[i] += step;
      const a = 0.62 * Math.max(0, 1 - this.age[i] / 16);
      this.alpha.fill(a, i * 6, i * 6 + 6);
      dirty = true;
    }
    if (dirty) this.mesh.geometry.attributes.aAlpha.needsUpdate = true;
  }
}
