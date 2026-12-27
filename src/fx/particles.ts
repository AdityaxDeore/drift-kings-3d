// Pooled camera-facing particle system on one instanced quad: tire smoke,
// dust, water spray (normal blend) and sparks / nitro flame (additive).
// CPU integrates (gravity, drag, growth, fade); one buffer upload per frame.
import * as THREE from 'three';

export interface Emit {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  size: number; grow: number; life: number;
  r: number; g: number; b: number; alpha: number;
  gravity?: number; drag?: number; spin?: number;
}

const vs = /* glsl */`
attribute vec4 iPos;   // xyz, rotation
attribute vec4 iCol;   // rgb, alpha
attribute float iSize;
uniform float uStretch;
varying vec2 vUv; varying vec4 vCol;
#include <fog_pars_vertex>
void main() {
  vUv = uv; vCol = iCol;
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  float c = cos(iPos.w), s = sin(iPos.w);
  vec2 p = vec2(c * position.x - s * position.y, s * position.x + c * position.y) * iSize;
  vec3 wp = iPos.xyz + right * p.x + up * p.y;
  vec4 mvPosition = viewMatrix * vec4(wp, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const fs = /* glsl */`
uniform sampler2D uMap; uniform vec3 uLight;
varying vec2 vUv; varying vec4 vCol;
#include <fog_pars_fragment>
void main() {
  vec4 t = texture2D(uMap, vUv);
  gl_FragColor = vec4(vCol.rgb * uLight, t.a * vCol.a);
  if (gl_FragColor.a < 0.003) discard;
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export class Particles {
  readonly mesh: THREE.Mesh;
  private n = 0;
  private pos: Float32Array; private col: Float32Array; private size: Float32Array;
  private vel: Float32Array; private life: Float32Array; private age: Float32Array;
  private meta: Float32Array; // grow, gravity, drag, spin, alpha0
  private aPos: THREE.InstancedBufferAttribute; private aCol: THREE.InstancedBufferAttribute; private aSize: THREE.InstancedBufferAttribute;
  private geo: THREE.InstancedBufferGeometry;
  readonly material: THREE.ShaderMaterial;

  constructor(readonly max: number, map: THREE.Texture, additive: boolean) {
    const base = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = base.index; g.setAttribute('position', base.attributes.position); g.setAttribute('uv', base.attributes.uv);
    this.pos = new Float32Array(max * 4); this.col = new Float32Array(max * 4); this.size = new Float32Array(max);
    this.vel = new Float32Array(max * 3); this.life = new Float32Array(max); this.age = new Float32Array(max); this.meta = new Float32Array(max * 5);
    this.aPos = new THREE.InstancedBufferAttribute(this.pos, 4).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.InstancedBufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.InstancedBufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iPos', this.aPos); g.setAttribute('iCol', this.aCol); g.setAttribute('iSize', this.aSize);
    g.instanceCount = 0;
    this.geo = g;
    this.material = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uMap: { value: map }, uLight: { value: new THREE.Color(1, 1, 1) }, uStretch: { value: 0 } }]),
      vertexShader: vs, fragmentShader: fs, transparent: true, depthWrite: false, fog: true,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.material.uniforms.uMap.value = map;
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 4 : 3;
  }

  get count() { return this.n; }

  emit(e: Emit) {
    let i: number;
    if (this.n < this.max) i = this.n++;
    else { // recycle the oldest-relative particle
      i = 0; let best = -1;
      for (let k = 0; k < this.n; k += 7) { const f = this.age[k] / this.life[k]; if (f > best) { best = f; i = k; } }
    }
    this.pos[i * 4] = e.x; this.pos[i * 4 + 1] = e.y; this.pos[i * 4 + 2] = e.z; this.pos[i * 4 + 3] = Math.random() * 6.28;
    this.vel[i * 3] = e.vx; this.vel[i * 3 + 1] = e.vy; this.vel[i * 3 + 2] = e.vz;
    this.col[i * 4] = e.r; this.col[i * 4 + 1] = e.g; this.col[i * 4 + 2] = e.b; this.col[i * 4 + 3] = 0;
    this.size[i] = e.size; this.life[i] = e.life; this.age[i] = 0;
    const m = i * 5;
    this.meta[m] = e.grow; this.meta[m + 1] = e.gravity ?? 0; this.meta[m + 2] = e.drag ?? 1.2; this.meta[m + 3] = e.spin ?? (Math.random() - 0.5) * 1.2; this.meta[m + 4] = e.alpha;
  }

  update(dt: number, floor?: (x: number, z: number) => number) {
    let i = 0;
    while (i < this.n) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) { this.kill(i); continue; }
      const m = i * 5, f = this.age[i] / this.life[i];
      const drag = Math.exp(-this.meta[m + 2] * dt);
      this.vel[i * 3] *= drag; this.vel[i * 3 + 2] *= drag;
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * drag - this.meta[m + 1] * dt;
      this.pos[i * 4] += this.vel[i * 3] * dt;
      this.pos[i * 4 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 4 + 2] += this.vel[i * 3 + 2] * dt;
      this.pos[i * 4 + 3] += this.meta[m + 3] * dt;
      if (floor && this.meta[m + 1] > 0) {
        const fy = floor(this.pos[i * 4], this.pos[i * 4 + 2]);
        if (this.pos[i * 4 + 1] < fy) { this.pos[i * 4 + 1] = fy; this.vel[i * 3 + 1] *= -0.3; this.vel[i * 3] *= 0.6; this.vel[i * 3 + 2] *= 0.6; }
      }
      this.size[i] += this.meta[m] * dt;
      // quick fade-in, long fade-out
      const a = f < 0.12 ? f / 0.12 : 1 - (f - 0.12) / 0.88;
      this.col[i * 4 + 3] = this.meta[m + 4] * a * a;
      i++;
    }
    this.geo.instanceCount = this.n;
    if (this.n) {
      this.aPos.clearUpdateRanges(); this.aPos.addUpdateRange(0, this.n * 4); this.aPos.needsUpdate = true;
      this.aCol.clearUpdateRanges(); this.aCol.addUpdateRange(0, this.n * 4); this.aCol.needsUpdate = true;
      this.aSize.clearUpdateRanges(); this.aSize.addUpdateRange(0, this.n); this.aSize.needsUpdate = true;
    }
  }

  private kill(i: number) {
    const j = --this.n;
    if (i === j) return;
    this.pos.copyWithin(i * 4, j * 4, j * 4 + 4); this.col.copyWithin(i * 4, j * 4, j * 4 + 4);
    this.vel.copyWithin(i * 3, j * 3, j * 3 + 3); this.meta.copyWithin(i * 5, j * 5, j * 5 + 5);
    this.size[i] = this.size[j]; this.life[i] = this.life[j]; this.age[i] = this.age[j];
  }

  clear() { this.n = 0; this.geo.instanceCount = 0; }
  dispose() { this.geo.dispose(); this.material.dispose(); }
}
