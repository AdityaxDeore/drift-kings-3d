// Skid marks / dirt ruts / water foam: one ring buffer of ground quads per
// system, laid between successive contact points of each wheel. Fading is
// done in the shader from a per-vertex birth time, so old quads cost nothing.
import * as THREE from 'three';

const vs = /* glsl */`
attribute vec4 aCol; attribute float aBirth;
uniform float uTime; uniform float uLife;
varying vec4 vCol;
#include <fog_pars_vertex>
void main() {
  float age = uTime - aBirth;
  float fade = uLife > 0.0 ? clamp(1.0 - age / uLife, 0.0, 1.0) : 1.0;
  vCol = vec4(aCol.rgb, aCol.a * fade);
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const fs = /* glsl */`
varying vec4 vCol;
#include <fog_pars_fragment>
void main() {
  if (vCol.a < 0.004) discard;
  gl_FragColor = vCol;
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export class Skids {
  readonly mesh: THREE.Mesh;
  private geo = new THREE.BufferGeometry();
  private pos: Float32Array; private col: Float32Array; private birth: Float32Array;
  private head = 0; private filled = 0;
  private last = new Map<number, { lx: number; ly: number; lz: number; rx: number; ry: number; rz: number }>();
  private time = 0;
  readonly material: THREE.ShaderMaterial;

  constructor(private max: number, life = 0, additive = false) {
    this.pos = new Float32Array(max * 4 * 3); this.col = new Float32Array(max * 4 * 4); this.birth = new Float32Array(max * 4).fill(-1e6);
    const idx = new Uint32Array(max * 6);
    for (let q = 0; q < max; q++) { const v = q * 4; idx.set([v, v + 2, v + 1, v + 1, v + 2, v + 3], q * 6); }
    this.geo.setIndex(new THREE.BufferAttribute(idx, 1));
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aCol', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aBirth', new THREE.BufferAttribute(this.birth, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setDrawRange(0, 0);
    this.material = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uLife: { value: life } }]),
      vertexShader: vs, fragmentShader: fs, transparent: true, depthWrite: false, fog: true,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.mesh = new THREE.Mesh(this.geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }

  /** Continue (or start) the strip of wheel `id` at a contact point. */
  add(id: number, x: number, y: number, z: number, dirX: number, dirZ: number, width: number, r: number, g: number, b: number, a: number) {
    const hw = width / 2, nx = -dirZ * hw, nz = dirX * hw;
    const cur = { lx: x + nx, ly: y, lz: z + nz, rx: x - nx, ry: y, rz: z - nz };
    const prev = this.last.get(id);
    this.last.set(id, cur);
    if (!prev) return;
    const d2 = (prev.lx - cur.lx) ** 2 + (prev.lz - cur.lz) ** 2;
    if (d2 < 0.04) { this.last.set(id, prev); return; }   // too short: extend later
    if (d2 > 9) return;                                     // teleport / gap
    const q = this.head, v = q * 4;
    this.pos.set([prev.lx, prev.ly, prev.lz, prev.rx, prev.ry, prev.rz, cur.lx, cur.ly, cur.lz, cur.rx, cur.ry, cur.rz], v * 3);
    for (let k = 0; k < 4; k++) { this.col.set([r, g, b, a], (v + k) * 4); this.birth[v + k] = this.time; }
    this.head = (this.head + 1) % this.max;
    this.filled = Math.min(this.max, this.filled + 1);
    const p = this.geo.attributes.position as THREE.BufferAttribute, c = this.geo.attributes.aCol as THREE.BufferAttribute, bt = this.geo.attributes.aBirth as THREE.BufferAttribute;
    p.addUpdateRange(v * 3, 12); c.addUpdateRange(v * 4, 16); bt.addUpdateRange(v, 4);
    p.needsUpdate = c.needsUpdate = bt.needsUpdate = true;
    this.geo.setDrawRange(0, this.filled * 6);
  }

  /** Break the strip of wheel `id` (lifted / stopped sliding). */
  lift(id: number) { this.last.delete(id); }

  update(dt: number) {
    // (three clears the attribute update ranges itself after each upload)
    this.time += dt; this.material.uniforms.uTime.value = this.time;
  }

  clear() { this.head = 0; this.filled = 0; this.last.clear(); this.geo.setDrawRange(0, 0); }
  dispose() { this.geo.dispose(); this.material.dispose(); }
}
