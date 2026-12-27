// Vegetation: (1) Forest — thousands of instanced trees split every few
// metres of travel into a detailed near LOD (shadow casting) and a cheap
// far LOD, culled past the tier's view radius; (2) GrassField — GPU
// golden grass + purple flowers on a tile grid that follows the car, blades
// placed on the terrain in the vertex shader (height + splat textures),
// wind sway and a distance fade so the edge of the field never pops.
import * as THREE from 'three';
import { rng } from '../core/textures';
import type { Tier, TierName } from '../core/quality';

export interface TreeFamily {
  near: THREE.BufferGeometry; far: THREE.BufferGeometry;
  material: THREE.Material;
}

interface Tree { x: number; y: number; z: number; s: number; rot: number; fam: number; c: THREE.Color }

const RADII: Record<TierName, { near: number; far: number }> = {
  ULTRA: { near: 150, far: 1400 }, HIGH: { near: 110, far: 1050 }, SMOOTH: { near: 70, far: 700 },
};

export class Forest {
  readonly group = new THREE.Group();
  private trees: Tree[] = [];
  private nearMeshes: THREE.InstancedMesh[] = [];
  private farMeshes: THREE.InstancedMesh[] = [];
  private last = new THREE.Vector2(1e9, 1e9);
  private radii = RADII.HIGH;
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private v = new THREE.Vector3(); private sc = new THREE.Vector3();
  private up = new THREE.Vector3(0, 1, 0);

  constructor(private families: TreeFamily[]) {}

  add(x: number, y: number, z: number, scale: number, fam: number, color: THREE.Color, rot = Math.random() * Math.PI * 2) {
    this.trees.push({ x, y, z, s: scale, rot, fam, c: color });
  }
  get count() { return this.trees.length; }

  /** Allocate instanced meshes once all trees are added. */
  build() {
    const per = this.families.map((_, f) => this.trees.filter(t => t.fam === f).length);
    this.families.forEach((fam, f) => {
      const near = new THREE.InstancedMesh(fam.near, fam.material, Math.max(1, per[f]));
      const far = new THREE.InstancedMesh(fam.far, fam.material, Math.max(1, per[f]));
      near.castShadow = true; near.receiveShadow = true;
      far.castShadow = false; far.receiveShadow = false;
      for (const im of [near, far]) {
        im.count = 0; im.frustumCulled = false;
        im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, per[f]) * 3), 3);
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.group.add(im);
      }
      this.nearMeshes.push(near); this.farMeshes.push(far);
    });
  }

  applyTier(t: Tier) { this.radii = RADII[t.name]; this.last.set(1e9, 1e9); }

  update(focus: THREE.Vector3) {
    if ((this.last.x - focus.x) ** 2 + (this.last.y - focus.z) ** 2 < 14 * 14) return;
    this.last.set(focus.x, focus.z);
    const n2 = this.radii.near ** 2, f2 = this.radii.far ** 2;
    const nc = this.nearMeshes.map(() => 0), fc = this.farMeshes.map(() => 0);
    for (const t of this.trees) {
      const d2 = (t.x - focus.x) ** 2 + (t.z - focus.z) ** 2;
      if (d2 > f2) continue;
      const nearLod = d2 < n2;
      const im = nearLod ? this.nearMeshes[t.fam] : this.farMeshes[t.fam];
      const i = nearLod ? nc[t.fam]++ : fc[t.fam]++;
      this.q.setFromAxisAngle(this.up, t.rot);
      this.m.compose(this.v.set(t.x, t.y - 0.3, t.z), this.q, this.sc.setScalar(t.s));
      im.setMatrixAt(i, this.m);
      im.setColorAt(i, t.c);
    }
    this.nearMeshes.forEach((im, f) => { im.count = nc[f]; im.instanceMatrix.needsUpdate = true; im.instanceColor!.needsUpdate = true; });
    this.farMeshes.forEach((im, f) => { im.count = fc[f]; im.instanceMatrix.needsUpdate = true; im.instanceColor!.needsUpdate = true; });
  }

  dispose() {
    for (const im of [...this.nearMeshes, ...this.farMeshes]) im.dispose();
    this.families.forEach(f => { f.near.dispose(); f.far.dispose(); f.material.dispose(); });
  }
}

// ---------------------------------------------------------------- grass

export interface GroundMaps {
  /** Float height grid texture (R32F, nearest) covering [-half, half]^2. */
  height: THREE.DataTexture; seg: number; half: number;
  /** Splat canvas texture: R road/dirt, G field, B forest floor. */
  splat: THREE.Texture;
}

const GRASS: Record<TierName, { blades: number; flowers: number; grid: number; tile: number }> = {
  ULTRA: { blades: 1500, flowers: 120, grid: 11, tile: 12 },
  HIGH: { blades: 1100, flowers: 90, grid: 9, tile: 12 },
  SMOOTH: { blades: 650, flowers: 50, grid: 7, tile: 12 },
};

const grassVertexHead = /* glsl */`
uniform sampler2D uHeight; uniform sampler2D uSplat;
uniform float uSeg; uniform float uHalf; uniform float uTime; uniform vec3 uFocus; uniform float uRadius;
uniform float uFlower;
attribute vec2 aTile;
attribute vec4 aBlade; // x, z offset in tile, height scale, seed
varying float vTip; varying float vSeed; varying float vDry;
float hgt(vec2 g) { return texture2D(uHeight, (g + 0.5) / (uSeg + 1.0)).r; }
float heightAt(vec2 p) {
  vec2 g = (p + uHalf) / (2.0 * uHalf) * uSeg;
  vec2 i = floor(g); vec2 f = g - i;
  float h00 = hgt(i), h10 = hgt(i + vec2(1., 0.)), h01 = hgt(i + vec2(0., 1.)), h11 = hgt(i + vec2(1., 1.));
  return f.x + f.y <= 1.0 ? h00 + (h10 - h00) * f.x + (h01 - h00) * f.y : h11 + (h01 - h11) * (1.0 - f.x) + (h10 - h11) * (1.0 - f.y);
}
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y); }
`;

const grassBegin = /* glsl */`
  vec2 wp = aTile + aBlade.xy;
  vec4 sp = texture2D(uSplat, (wp + uHalf) / (2.0 * uHalf));
  float ground = heightAt(wp);
  float dens = (1.0 - smoothstep(0.25, 0.6, sp.r)) * (1.0 - sp.b * 0.65) * smoothstep(0.5, 1.4, ground);
  float patchN = vnoise(wp * 0.035) * 0.7 + vnoise(wp * 0.11) * 0.3;
  if (uFlower > 0.5) dens *= smoothstep(0.52, 0.68, patchN) * (1.0 - sp.g);
  else dens *= 0.55 + patchN * 0.6 + sp.g * 0.4;
  float keep = step(aBlade.w, dens);
  float dist = length(wp - uFocus.xz);
  float fade = 1.0 - smoothstep(uRadius * 0.62, uRadius, dist);
  float hs = aBlade.z * (1.0 + sp.g * 0.45) * keep * fade;
  vTip = position.y; vSeed = aBlade.w; vDry = sp.g;
  vec3 transformed = vec3(position.x, position.y * hs, position.z);
  float bend = position.y * position.y;
  float w = sin(uTime * 1.6 + wp.x * 0.13 + wp.y * 0.09) * 0.5 + sin(uTime * 2.7 + wp.x * 0.31) * 0.2;
  transformed.x += w * bend * 0.22 * hs;
  transformed.z += cos(uTime * 1.3 + wp.y * 0.12) * bend * 0.12 * hs;
  transformed += vec3(wp.x, ground - 0.04, wp.y);
`;

export class GrassField {
  readonly group = new THREE.Group();
  private grass: THREE.Mesh | null = null;
  private flowers: THREE.Mesh | null = null;
  private uniforms: Record<string, THREE.IUniform>;
  private cfg = GRASS.HIGH;
  private tileAttr: THREE.InstancedBufferAttribute | null = null;
  private tileAttrF: THREE.InstancedBufferAttribute | null = null;
  private lastTile = new THREE.Vector2(1e9, 1e9);
  private disposables: { dispose(): void }[] = [];

  constructor(private maps: GroundMaps) {
    this.uniforms = {
      uHeight: { value: maps.height }, uSplat: { value: maps.splat },
      uSeg: { value: maps.seg }, uHalf: { value: maps.half },
      uTime: { value: 0 }, uFocus: { value: new THREE.Vector3() }, uRadius: { value: 50 },
    };
  }

  applyTier(t: Tier) {
    this.cfg = GRASS[t.name];
    this.rebuild();
  }

  private material(flower: boolean) {
    const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, vertexColors: false });
    const own = { uFlower: { value: flower ? 1 : 0 } };
    mat.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, this.uniforms, own);
      sh.vertexShader = grassVertexHead + sh.vertexShader
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);')
        .replace('#include <begin_vertex>', grassBegin);
      sh.fragmentShader = 'varying float vTip; varying float vSeed; varying float vDry; uniform float uFlower;\n' + sh.fragmentShader.replace('#include <color_fragment>', flower ? `
        vec3 petal = mix(vec3(0.36, 0.16, 0.62), vec3(0.62, 0.36, 0.86), vSeed);
        vec3 stem = vec3(0.30, 0.34, 0.12);
        diffuseColor.rgb = mix(stem, petal, smoothstep(0.55, 0.75, vTip));` : `
        vec3 base = mix(vec3(0.20, 0.15, 0.05), vec3(0.30, 0.22, 0.07), vSeed);
        vec3 tip = mix(vec3(0.80, 0.60, 0.22), vec3(0.95, 0.78, 0.36), fract(vSeed * 7.3));
        tip = mix(tip, vec3(0.86, 0.72, 0.38), vDry * 0.6);
        diffuseColor.rgb = mix(base, tip, smoothstep(0.0, 1.0, vTip));`);
    };
    mat.customProgramCacheKey = () => `grass${flower ? 1 : 0}`;
    return mat;
  }

  /** Patch geometry: N blades scattered in one tile, plus per-instance tile origin. */
  private patch(n: number, flower: boolean, tile: number, instances: number) {
    const r = rng(flower ? 77 : 55);
    const pos: number[] = [], blade: number[] = [], idx: number[] = [];
    for (let b = 0; b < n; b++) {
      const bx = r() * tile, bz = r() * tile, seed = r();
      const h = flower ? 0.45 + r() * 0.25 : 0.55 + r() * 0.65;
      const rot = r() * Math.PI, c = Math.cos(rot), s = Math.sin(rot);
      const base = pos.length / 3;
      if (flower) {
        // stem + two crossed petal quads at the top
        const w = 0.012, fw = 0.09;
        const verts: [number, number, number][] = [[-w, 0, 0], [w, 0, 0], [-w, 0.7, 0], [w, 0.7, 0],
          [-fw, 0.62, 0], [fw, 0.62, 0], [-fw, 0.86, 0], [fw, 0.86, 0],
          [0, 0.62, -fw], [0, 0.62, fw], [0, 0.86, -fw], [0, 0.86, fw]];
        for (const [x, y, z] of verts) { pos.push(x * c - z * s, y, x * s + z * c); blade.push(bx, bz, h, seed); }
        for (const q of [0, 4, 8]) idx.push(base + q, base + q + 1, base + q + 2, base + q + 1, base + q + 3, base + q + 2);
      } else {
        // tapered blade, 2 segments + tip, slight forward curve
        const w = 0.035 + r() * 0.025, lean = (r() - 0.5) * 0.25;
        const verts: [number, number, number][] = [[-w, 0, 0], [w, 0, 0], [-w * 0.7, 0.5, lean * 0.3], [w * 0.7, 0.5, lean * 0.3], [0, 1, lean]];
        for (const [x, y, z] of verts) { pos.push(x * c - z * s, y, x * s + z * c); blade.push(bx, bz, h, seed); }
        idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4);
      }
    }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setAttribute('aBlade', new THREE.Float32BufferAttribute(blade, 4));
    g.setIndex(idx);
    const tiles = new THREE.InstancedBufferAttribute(new Float32Array(instances * 2), 2);
    tiles.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aTile', tiles);
    g.instanceCount = instances;
    return { g, tiles };
  }

  private rebuild() {
    for (const m of [this.grass, this.flowers]) if (m) { this.group.remove(m); m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
    const c = this.cfg, inst = c.grid * c.grid;
    const a = this.patch(c.blades, false, c.tile, inst);
    const b = this.patch(c.flowers, true, c.tile, inst);
    this.grass = new THREE.Mesh(a.g, this.material(false));
    this.flowers = new THREE.Mesh(b.g, this.material(true));
    this.tileAttr = a.tiles; this.tileAttrF = b.tiles;
    for (const m of [this.grass, this.flowers]) { m.frustumCulled = false; m.receiveShadow = true; m.castShadow = false; this.group.add(m); }
    this.uniforms.uRadius.value = (c.grid / 2) * c.tile;
    this.lastTile.set(1e9, 1e9);
  }

  update(dt: number, focus: THREE.Vector3) {
    this.uniforms.uTime.value += dt;
    (this.uniforms.uFocus.value as THREE.Vector3).copy(focus);
    if (!this.tileAttr || !this.tileAttrF) return;
    const T = this.cfg.tile, g = this.cfg.grid;
    const tx = Math.floor(focus.x / T), tz = Math.floor(focus.z / T);
    if (tx === this.lastTile.x && tz === this.lastTile.y) return;
    this.lastTile.set(tx, tz);
    const h = Math.floor(g / 2);
    let i = 0;
    for (let ix = -h; ix < g - h; ix++) for (let iz = -h; iz < g - h; iz++) {
      const x = (tx + ix) * T, z = (tz + iz) * T;
      this.tileAttr.setXY(i, x, z); this.tileAttrF.setXY(i, x, z); i++;
    }
    this.tileAttr.needsUpdate = true; this.tileAttrF.needsUpdate = true;
  }

  dispose() {
    for (const m of [this.grass, this.flowers]) if (m) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
    this.disposables.forEach(d => d.dispose());
  }
}
