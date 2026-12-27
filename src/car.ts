import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { carbonTexture, glowSprite } from './textures';

// Hero drift car = Blender-authored GLB (blender/build_assets.py, subdiv
// level 3 baked, 100k+ tris). Parts are merged by material at load for a
// handful of draw calls; wheels stay separate per corner (name suffix
// _FL/_FR/_RL/_RR) so they can spin + steer. A level-1 subdiv GLB serves
// as LOD / Performance-tier car. If the GLB ever fails to load, a
// procedural fallback car with the same rig keeps the game playable.
// Model space: front = +X, up = +Y, left = -Z, ground = y0.

export interface CarRig {
  group: THREE.Group;          // heading + position (set by game)
  tilt: THREE.Group;           // body lean / pitch / roll
  wheels: THREE.Group[];       // spin groups (rotation.z)
  frontWheels: THREE.Group[];  // steer pivots (rotation.y)
  paintMats: THREE.MeshStandardMaterial[];
  brakeMats: THREE.MeshStandardMaterial[];
  tris: number;
  setPaint(color: number): void;
  setBrake(on: boolean): void;
}

const CORNERS: Record<string, [number, number, number]> = {
  FL: [1.55, 0.40, -0.88], FR: [1.55, 0.40, 0.88],
  RL: [-1.55, 0.40, -0.88], RR: [-1.55, 0.40, 0.88],
};
const cornerOf = (name: string) => name.match(/_(FL|FR|RL|RR)(_|$)/)?.[1] ?? null;

function enhance(mat: THREE.Material): THREE.Material {
  const m = mat.clone() as THREE.MeshStandardMaterial;
  m.envMapIntensity = 1.35;
  if (m.name === 'Paint_Clearcoat') {
    const p = m as unknown as THREE.MeshPhysicalMaterial;
    p.metalness = 0.25; p.roughness = 0.28;
    p.clearcoat = 1; p.clearcoatRoughness = 0.08; p.envMapIntensity = 1.6;
  }
  if (m.name === 'Glass') { m.transparent = true; m.opacity = 0.42; m.depthWrite = false; m.envMapIntensity = 2.2; }
  if (m.name === 'Carbon') { m.map = carbonTexture(); }
  if (m.name === 'Headlight') m.emissiveIntensity = 4.5;
  if (m.name === 'Taillight') m.emissiveIntensity = 3.2;
  if (m.name === 'LiveryNeon') m.emissiveIntensity = 2.2;
  return m;
}

/** Merge a loaded GLB scene by (bucket, material). Bucket = wheel corner
 *  or 'static'. Returns merged meshes per bucket + total triangles. */
function mergeScene(root: THREE.Object3D, bucketOf: (name: string) => string) {
  root.updateMatrixWorld(true);
  const groups = new Map<string, { geos: THREE.BufferGeometry[]; mat: THREE.Material }>();
  let tris = 0;
  root.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    const geo = (o.geometry as THREE.BufferGeometry).clone().applyMatrix4(o.matrixWorld);
    // normalize attributes so mergeGeometries succeeds: shared-mesh cubes
    // exported from Blender have no UVs; keep position/normal/uv only.
    for (const name of Object.keys(geo.attributes))
      if (!['position', 'normal', 'uv'].includes(name)) geo.deleteAttribute(name);
    if (!geo.attributes.uv) {
      const count = geo.attributes.position.count;
      geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    if (!geo.attributes.normal) geo.computeVertexNormals();
    if (!geo.index) { // mergeGeometries needs uniform indexing
      const count = geo.attributes.position.count;
      const idx = count > 65535 ? new Uint32Array(count) : new Uint16Array(count);
      for (let i = 0; i < count; i++) idx[i] = i;
      geo.setIndex(new THREE.BufferAttribute(idx, 1));
    }
    tris += (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
    const mat = Array.isArray(o.material) ? o.material[0] : o.material;
    const key = `${bucketOf(o.name)}|${mat.name}`;
    if (!groups.has(key)) groups.set(key, { geos: [], mat: enhance(mat) });
    groups.get(key)!.geos.push(geo);
  });
  const out = new Map<string, THREE.Mesh[]>();
  for (const [key, { geos, mat }] of groups) {
    const bucket = key.split('|')[0];
    const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
    const meshes = merged
      ? [new THREE.Mesh(merged, mat)]
      : geos.map(g => new THREE.Mesh(g, mat));
    for (const mesh of meshes) {
      // only chunky parts cast (shadow pass would re-render the whole car)
      mesh.geometry.computeBoundingSphere();
      mesh.castShadow = (mesh.geometry.boundingSphere?.radius ?? 0) > 0.55;
      mesh.receiveShadow = true;
      if (!out.has(bucket)) out.set(bucket, []);
      out.get(bucket)!.push(mesh);
    }
  }
  return { buckets: out, tris: Math.round(tris) };
}

function rigFromBuckets(buckets: Map<string, THREE.Mesh[]>, tris: number): CarRig {
  const group = new THREE.Group();
  const tilt = new THREE.Group(); group.add(tilt);
  const paintMats: THREE.MeshStandardMaterial[] = [];
  const brakeMats: THREE.MeshStandardMaterial[] = [];
  const collect = (mesh: THREE.Mesh) => {
    const m = mesh.material as THREE.MeshStandardMaterial;
    if (m.name === 'Paint_Clearcoat') paintMats.push(m);
    if (m.name === 'Taillight') brakeMats.push(m);
  };
  for (const mesh of buckets.get('static') ?? []) { collect(mesh); tilt.add(mesh); }
  const wheels: THREE.Group[] = [], frontWheels: THREE.Group[] = [];
  for (const [corner, center] of Object.entries(CORNERS)) {
    const pivot = new THREE.Group(); pivot.position.set(...center);
    const spin = new THREE.Group(); pivot.add(spin);
    for (const mesh of buckets.get(corner) ?? []) {
      collect(mesh);
      mesh.position.set(-center[0], -center[1], -center[2]);
      spin.add(mesh);
    }
    tilt.add(pivot); wheels.push(spin);
    if (corner.startsWith('F')) frontWheels.push(pivot);
  }
  addGlowSprites(tilt);
  return makeRig(group, tilt, wheels, frontWheels, paintMats, brakeMats, tris);
}

function addGlowSprites(parent: THREE.Group) {
  const mk = (color: string, x: number, y: number, z: number, s: number, op = 0.5) => {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowSprite(color), transparent: true, opacity: op,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    sp.position.set(x, y, z); sp.scale.setScalar(s); parent.add(sp);
  };
  mk('#bfe9ff', 2.62, 0.73, -0.57, 0.5, 0.38); mk('#bfe9ff', 2.62, 0.73, 0.57, 0.5, 0.38);
  mk('#ff2040', -2.62, 0.86, 0, 0.78, 0.36);
  const under = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 2.7),
    new THREE.MeshBasicMaterial({ map: glowSprite('#ff2d95'), transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false }));
  under.rotation.x = -Math.PI / 2; under.position.y = 0.03; parent.add(under);
}

function makeRig(group: THREE.Group, tilt: THREE.Group, wheels: THREE.Group[],
                 frontWheels: THREE.Group[], paintMats: THREE.MeshStandardMaterial[],
                 brakeMats: THREE.MeshStandardMaterial[], tris: number): CarRig {
  return {
    group, tilt, wheels, frontWheels, paintMats, brakeMats, tris,
    setPaint(color: number) { for (const m of paintMats) m.color.set(color); },
    setBrake(on: boolean) { for (const m of brakeMats) m.emissiveIntensity = on ? 7.5 : 3.2; },
  };
}

const loader = new GLTFLoader();
export async function loadCar(url: string): Promise<CarRig> {
  const gltf = await loader.loadAsync(url);
  const { buckets, tris } = mergeScene(gltf.scene, n => cornerOf(n) ?? 'static');
  return rigFromBuckets(buckets, tris);
}

export interface ArenaParts {
  stand: THREE.Group; flood: THREE.Group; sky: THREE.Group;
  gate: THREE.Group; props: THREE.Group; tris: number;
}
const arenaBucket = (name: string): string => {
  if (/^(Stand|Seat|Roof|Fascia|VipBox)/.test(name)) return 'stand';
  if (/^Flood/.test(name)) return 'flood';
  if (/^(Tower|Window|NeonSlab|Beacon|Antenna)/.test(name)) return 'sky';
  if (/^Gate/.test(name)) return 'gate';
  return 'props'; // barriers + cones
};
export async function loadArena(url: string): Promise<ArenaParts> {
  const gltf = await loader.loadAsync(url);
  const { buckets, tris } = mergeScene(gltf.scene, arenaBucket);
  const parts = {} as Record<string, THREE.Group>;
  for (const key of ['stand', 'flood', 'sky', 'gate', 'props']) {
    const group = new THREE.Group();
    for (const mesh of buckets.get(key) ?? []) {
      mesh.castShadow = false; mesh.receiveShadow = true;
      const m = mesh.material as THREE.MeshStandardMaterial;
      if (m.name.startsWith('Neon') || m.name === 'FloodLamp') m.emissiveIntensity = 3.4;
      if (m.name.startsWith('Window')) m.emissiveIntensity = 1.15;
      group.add(mesh);
    }
    parts[key] = group;
  }
  // gate geometry is authored at Blender y=18 -> glTF z=-18; recentre it
  for (const mesh of parts.gate.children) mesh.position.z += 18;
  return { ...(parts as Omit<ArenaParts, 'tris'>), tris };
}

/** Procedural fallback (only if GLB load fails): extruded widebody coupe. */
export function fallbackCar(paintColor: number): CarRig {
  const group = new THREE.Group(); const tilt = new THREE.Group(); group.add(tilt);
  const paint = new THREE.MeshPhysicalMaterial({
    name: 'Paint_Clearcoat', color: paintColor, metalness: .25, roughness: .3,
    clearcoat: 1, clearcoatRoughness: .08, envMapIntensity: 1.5,
  });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x0a1626, roughness: .06, transparent: true, opacity: .5, envMapIntensity: 2 });
  const carbon = new THREE.MeshStandardMaterial({ map: carbonTexture(), roughness: .42, metalness: .55 });
  const black = new THREE.MeshStandardMaterial({ color: 0x0c0d10, roughness: .55, metalness: .4 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xd6dee9, roughness: .14, metalness: 1 });
  const brake = new THREE.MeshStandardMaterial({ name: 'Taillight', color: 0x55000d, emissive: 0xff1030, emissiveIntensity: 3.2 });
  const head = new THREE.MeshStandardMaterial({ color: 0xdff4ff, emissive: 0xbfe9ff, emissiveIntensity: 4 });
  const livery = new THREE.MeshStandardMaterial({ color: 0x330011, emissive: 0xff2d95, emissiveIntensity: 2.2 });
  const shell = (pts: [number, number][], depth: number, mat: THREE.Material) => {
    const s = new THREE.Shape(); s.moveTo(pts[0][0], pts[0][1]);
    for (const [px, py] of pts.slice(1)) s.lineTo(px, py);
    const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: .18, bevelSize: .16, bevelSegments: 6, curveSegments: 24 });
    g.translate(0, 0, -depth / 2);
    const mesh = new THREE.Mesh(g, mat); mesh.castShadow = true; tilt.add(mesh); return mesh;
  };
  shell([[-2.4, .3], [-2.45, .75], [-1.7, .98], [.4, 1.02], [1.9, .84], [2.45, .55], [2.35, .28]], 1.5, paint);
  shell([[-1.3, .92], [-.8, 1.38], [.2, 1.45], [1.0, 1.0], [.95, .92]], 1.14, glass);
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, rz = 0) => {
    const mesh = new THREE.Mesh(geo, mat); mesh.position.set(x, y, z); mesh.rotation.z = rz;
    mesh.castShadow = true; tilt.add(mesh); return mesh;
  };
  add(new RoundedBoxGeometry(.7, .07, 1.92, 3, .03), carbon, 2.38, .16, 0);
  add(new RoundedBoxGeometry(.54, .055, 1.88, 3, .02), carbon, -2.26, 1.48, 0, .16);
  add(new THREE.BoxGeometry(3.1, .13, .02), livery, -.15, .62, -.96);
  add(new THREE.BoxGeometry(3.1, .13, .02), livery, -.15, .62, .96);
  add(new RoundedBoxGeometry(.08, .11, 1.56, 3, .035), brake, -2.46, .86, 0);
  for (const side of [1, -1]) {
    add(new RoundedBoxGeometry(.36, .18, .56, 3, .05), black, 2.34, .73, side * .57);
    add(new THREE.BoxGeometry(.05, .035, .5), head, 2.5, .84, side * .57);
    add(new THREE.TorusGeometry(.485, .075, 16, 48, Math.PI), carbon, 1.55, .42, side * .93);
    add(new THREE.TorusGeometry(.485, .075, 16, 48, Math.PI), carbon, -1.55, .42, side * .93);
    for (const off of [.42, .62]) {
      const pipe = add(new THREE.CylinderGeometry(.058, .058, .26, 24), chrome, -2.52, .36, side * off);
      pipe.rotation.z = Math.PI / 2;
    }
  }
  const wheels: THREE.Group[] = [], frontWheels: THREE.Group[] = [];
  const tyreMat = new THREE.MeshStandardMaterial({ color: 0x0b0b0d, roughness: .92 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0x2a2e36, roughness: .28, metalness: .95 });
  for (const [corner, center] of Object.entries(CORNERS)) {
    const pivot = new THREE.Group(); pivot.position.set(...center);
    const spin = new THREE.Group(); pivot.add(spin);
    const tyre = new THREE.Mesh(new THREE.TorusGeometry(.285, .115, 24, 64), tyreMat);
    tyre.castShadow = true; spin.add(tyre);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(.265, .265, .2, 40), rimMat);
    barrel.rotation.x = Math.PI / 2; spin.add(barrel);
    for (let i = 0; i < 10; i++) {
      const a = i / 10 * Math.PI * 2;
      const sp = new THREE.Mesh(new RoundedBoxGeometry(.05, .24, .05, 2, .014), rimMat);
      sp.position.set(Math.cos(a) * .135, Math.sin(a) * .135, center[2] < 0 ? -.1 : .1);
      sp.rotation.z = a - Math.PI / 2; spin.add(sp);
    }
    tilt.add(pivot); wheels.push(spin);
    if (corner.startsWith('F')) frontWheels.push(pivot);
  }
  addGlowSprites(tilt);
  let tris = 0;
  group.traverse(o => {
    if (o instanceof THREE.Mesh) {
      const g = o.geometry as THREE.BufferGeometry;
      tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
    }
  });
  return makeRig(group, tilt, wheels, frontWheels, [paint], [brake], Math.round(tris));
}
