// Heightfield terrain: one grid shared by rendering, physics and the grass
// shader (so wheels, blades and triangles agree exactly), value-noise fbm,
// and a splat-blended MeshStandardMaterial (grass / field / leaf litter /
// dirt road / rock on slopes / sand at the shore) via onBeforeCompile.
import * as THREE from 'three';
import type { TerrainSet } from '../core/proctex';

function hash(ix: number, iz: number, seed: number) {
  let h = (ix * 374761393 + iz * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export function vnoise(x: number, z: number, seed = 0) {
  const ix = Math.floor(x), iz = Math.floor(z);
  let fx = x - ix, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx); fz = fz * fz * (3 - 2 * fz);
  const a = hash(ix, iz, seed), b = hash(ix + 1, iz, seed), c = hash(ix, iz + 1, seed), d = hash(ix + 1, iz + 1, seed);
  return (a + (b - a) * fx) + ((c + (d - c) * fx) - (a + (b - a) * fx)) * fz;
}
/** fbm in roughly [-1, 1]. */
export function fbm(x: number, z: number, oct: number, seed = 0) {
  let s = 0, amp = 0.5, f = 1, norm = 0;
  for (let o = 0; o < oct; o++) { s += (vnoise(x * f, z * f, seed + o * 17) * 2 - 1) * amp; norm += amp; amp *= 0.5; f *= 2.03; }
  return s / norm;
}
export const smoothstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class HeightGrid {
  readonly h: Float32Array;
  readonly cell: number;
  constructor(readonly half: number, readonly seg: number) {
    this.h = new Float32Array((seg + 1) * (seg + 1));
    this.cell = (half * 2) / seg;
  }
  vx(ix: number) { return -this.half + ix * this.cell; }
  get(ix: number, iz: number) {
    const s = this.seg;
    ix = ix < 0 ? 0 : ix > s ? s : ix; iz = iz < 0 ? 0 : iz > s ? s : iz;
    return this.h[iz * (s + 1) + ix];
  }
  /** Exact height of the rendered triangle under (x, z). */
  at(x: number, z: number) {
    const gx = (x + this.half) / this.cell, gz = (z + this.half) / this.cell;
    const ix = Math.floor(gx), iz = Math.floor(gz), fx = gx - ix, fz = gz - iz;
    const h00 = this.get(ix, iz), h10 = this.get(ix + 1, iz), h01 = this.get(ix, iz + 1), h11 = this.get(ix + 1, iz + 1);
    return fx + fz <= 1 ? h00 + (h10 - h00) * fx + (h01 - h00) * fz : h11 + (h01 - h11) * (1 - fx) + (h10 - h11) * (1 - fz);
  }
  texture() {
    const t = new THREE.DataTexture(this.h, this.seg + 1, this.seg + 1, THREE.RedFormat, THREE.FloatType);
    t.magFilter = t.minFilter = THREE.NearestFilter;
    t.needsUpdate = true;
    return t;
  }
  geometry() {
    const g = new THREE.PlaneGeometry(this.half * 2, this.half * 2, this.seg, this.seg).rotateX(-Math.PI / 2);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) p.setY(i, this.h[i]);
    g.computeVertexNormals();
    g.deleteAttribute('uv');
    return g;
  }
}

/** Splat-blended terrain material; splat texture must have flipY = false. */
export function terrainMaterial(tex: TerrainSet, splat: THREE.Texture, half: number) {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94, metalness: 0, envMapIntensity: 0.6 });
  const uniforms = {
    uSplat: { value: splat }, uHalf: { value: half },
    tGrass: { value: tex.grass }, tDirt: { value: tex.dirt }, tLitter: { value: tex.litter },
    tRock: { value: tex.rock }, tSand: { value: tex.sand }, tField: { value: tex.field },
  };
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = 'varying vec3 vWP; varying vec3 vWN;\n' + sh.vertexShader.replace('#include <worldpos_vertex>',
      '#include <worldpos_vertex>\n vWP = (modelMatrix * vec4(transformed, 1.0)).xyz; vWN = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = `varying vec3 vWP; varying vec3 vWN;
      uniform sampler2D uSplat; uniform float uHalf;
      uniform sampler2D tGrass; uniform sampler2D tDirt; uniform sampler2D tLitter; uniform sampler2D tRock; uniform sampler2D tSand; uniform sampler2D tField;
      ` + sh.fragmentShader.replace('#include <map_fragment>', /* glsl */`
      vec3 sp = texture2D(uSplat, vWP.xz / (2.0 * uHalf) + 0.5).rgb;
      vec2 tuv = vWP.xz / 6.0;
      vec3 cg = mix(texture2D(tGrass, tuv).rgb, texture2D(tGrass, vWP.xz / 41.0).rgb, 0.4);
      vec3 cf = texture2D(tField, vWP.xz / 9.0).rgb;
      vec3 cl = texture2D(tLitter, tuv * 0.8).rgb;
      vec3 cd = mix(texture2D(tDirt, tuv * 1.3).rgb, texture2D(tDirt, vWP.xz / 31.0).rgb, 0.3);
      vec3 cr = texture2D(tRock, vWP.xz / 11.0).rgb;
      vec3 cs = texture2D(tSand, tuv).rgb;
      vec3 col = cg;
      col = mix(col, cf, sp.g);
      col = mix(col, cl, sp.b);
      col = mix(col, cd, smoothstep(0.12, 0.65, sp.r));
      float slope = 1.0 - vWN.y;
      col = mix(col, cr, smoothstep(0.22, 0.4, slope) * (1.0 - sp.r));
      float shore = 1.0 - smoothstep(0.5, 1.8, vWP.y);
      col = mix(col, cs, shore * (1.0 - sp.r * 0.6));
      col *= mix(vec3(1.0), vec3(0.42, 0.5, 0.48), 1.0 - smoothstep(-1.8, -0.05, vWP.y));
      float mv = texture2D(tGrass, vWP.xz / 173.0).g;
      col *= 0.82 + mv * 0.36;
      diffuseColor.rgb *= col;
      `).replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      roughnessFactor = mix(roughnessFactor, 0.35, 1.0 - smoothstep(-0.4, 0.25, vWP.y));`);
  };
  mat.customProgramCacheKey = () => 'terrain-splat';
  return mat;
}
