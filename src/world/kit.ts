// Shared world-building kit: disposal tracking, faceted "paper" tree
// geometries (near + far LOD), distant mountain ring, city skyline and the
// landmark towers that keep the player oriented in both biomes.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rng } from '../core/textures';
import { facadeTexture } from '../core/proctex';

export class Disposer {
  private items = new Set<{ dispose(): void }>();
  add<T extends { dispose(): void }>(d: T): T { this.items.add(d); return d; }
  /** Track every geometry + material under a root. */
  track(root: THREE.Object3D) {
    root.traverse(o => {
      const m = o as THREE.Mesh;
      if (!m.isMesh && !(o as THREE.Points).isPoints) return;
      this.items.add(m.geometry);
      const mat = m.material as THREE.Material | THREE.Material[];
      (Array.isArray(mat) ? mat : [mat]).forEach(x => x && this.items.add(x));
    });
  }
  dispose() { this.items.forEach(d => d.dispose()); this.items.clear(); }
}

/** Paint a vertex colour over a whole geometry. */
export function tint(g: THREE.BufferGeometry, color: THREE.ColorRepresentation) {
  const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}

/** Strip to position/normal/color so merges never mismatch. */
export function clean(g: THREE.BufferGeometry) {
  const out = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(out.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'color' && k !== 'uv') out.deleteAttribute(k);
  if (!out.attributes.uv) out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(out.attributes.position.count * 2), 2));
  out.computeVertexNormals();
  return out;
}

function jitter(g: THREE.BufferGeometry, amt: number, seed: number) {
  const r = rng(seed), p = g.attributes.position as THREE.BufferAttribute;
  const map = new Map<string, [number, number, number]>();
  for (let i = 0; i < p.count; i++) {
    const k = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    let d = map.get(k);
    if (!d) map.set(k, d = [(r() - 0.5) * amt, (r() - 0.5) * amt * 0.6, (r() - 0.5) * amt]);
    p.setXYZ(i, p.getX(i) + d[0], p.getY(i) + d[1], p.getZ(i) + d[2]);
  }
  return g;
}

/** Folded-paper conifer, ~1 unit tall scale reference 20 m (scaled at instance). Vertex colours. */
export function pineGeometry(lod: 'near' | 'far', seed = 1) {
  const parts: THREE.BufferGeometry[] = [];
  const trunkH = lod === 'near' ? 0.2 : 0.16;
  parts.push(tint(clean(new THREE.CylinderGeometry(0.018, 0.03, trunkH, lod === 'near' ? 7 : 5).translate(0, trunkH / 2, 0)), 0x4a3424));
  const tiers = lod === 'near' ? 6 : 2, seg = lod === 'near' ? 9 : 6;
  for (let i = 0; i < tiers; i++) {
    const f = i / tiers;
    const r = (0.26 - f * 0.19) * (lod === 'near' ? 1 : 1.05), h = lod === 'near' ? 0.3 - f * 0.1 : 0.5;
    const y = 0.12 + f * (lod === 'near' ? 0.7 : 0.4);
    let cone: THREE.BufferGeometry = new THREE.ConeGeometry(r, h, seg, lod === "near" ? 2 : 1, true);
    cone.rotateY(i * 0.7);
    cone = clean(cone);
    if (lod === 'near') jitter(cone, 0.025, seed * 31 + i);
    cone.translate(0, y + h / 2, 0);
    const shade = new THREE.Color(0x2f4a2a).lerp(new THREE.Color(0x56703a), f * 0.8);
    parts.push(tint(cone, shade));
  }
  return mergeGeometries(parts)!;
}

/** Autumn broadleaf: trunk + faceted crown blobs (white foliage -> instanceColor tints). */
export function broadleafGeometry(lod: 'near' | 'far', seed = 2) {
  const r = rng(seed);
  const parts: THREE.BufferGeometry[] = [];
  const trunkH = 0.42;
  parts.push(tint(clean(new THREE.CylinderGeometry(0.022, 0.04, trunkH, lod === 'near' ? 7 : 5).translate(0, trunkH / 2, 0)), 0x5a4330));
  if (lod === 'near') {
    for (let i = 0; i < 3; i++) { // branches
      const b = clean(new THREE.CylinderGeometry(0.008, 0.014, 0.2, 5).translate(0, 0.1, 0));
      b.rotateZ(0.7 * (i % 2 ? 1 : -1)).rotateY(i * 2.1).translate(0, 0.3 + i * 0.04, 0);
      parts.push(tint(b, 0x5a4330));
    }
  }
  const blobs = lod === 'near' ? 5 : 2;
  for (let i = 0; i < blobs; i++) {
    let s = clean(new THREE.IcosahedronGeometry(lod === 'near' ? 0.2 + r() * 0.08 : 0.3, lod === 'near' ? 1 : 0));
    if (lod === 'near') jitter(s, 0.06, seed * 13 + i);
    const a = (i / blobs) * Math.PI * 2;
    const off = i === 0 ? 0 : (lod === 'near' ? 0.14 : 0.1);
    s = s.translate(Math.cos(a) * off, 0.62 + (i === 0 ? 0.12 : r() * 0.1), Math.sin(a) * off);
    parts.push(tint(s, new THREE.Color(1, 1, 1).multiplyScalar(0.82 + r() * 0.18)));
  }
  return mergeGeometries(parts)!;
}

/** Low-res mountain ring beyond the playable area. */
export function mountainRing(inner: number, outer: number, height: number, color: number, seed: number) {
  const seg = 96, rings = 10, r = rng(seed);
  const peaks = Array.from({ length: 24 }, () => 0.4 + r() * 0.6);
  const g = new THREE.RingGeometry(inner, outer, seg, rings).rotateX(-Math.PI / 2);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), d = Math.hypot(x, z), a = Math.atan2(z, x);
    const t = (d - inner) / (outer - inner);
    const pk = peaks[Math.floor(((a + Math.PI) / (Math.PI * 2)) * 24) % 24];
    const pk2 = peaks[(Math.floor(((a + Math.PI) / (Math.PI * 2)) * 24) + 1) % 24];
    const f = ((a + Math.PI) / (Math.PI * 2)) * 24 % 1;
    const prof = Math.sin(Math.min(1, t * 1.6) * Math.PI) * (pk * (1 - f) + pk2 * f);
    p.setY(i, prof * height * (0.75 + 0.25 * Math.sin(a * 17 + d * 0.01)) - 4);
  }
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color, roughness: 1, flatShading: true }));
  m.matrixAutoUpdate = false; m.updateMatrix();
  return m;
}

/** Instanced city blocks with window facades, in an arc. */
export function skyline(center: THREE.Vector2, rMin: number, rMax: number, a0: number, a1: number, count: number, seed: number) {
  const r = rng(seed);
  const group = new THREE.Group();
  const geo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const tints = ['#5a6470', '#6e6a64', '#48525e'];
  tints.forEach((t, k) => {
    const tex = facadeTexture(seed + k, t);
    const mat = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0x6a5a40, emissiveIntensity: 0.25, roughness: 0.55, metalness: 0.3 });
    const n = Math.ceil(count / tints.length);
    const im = new THREE.InstancedMesh(geo, mat, n);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), pos = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const a = a0 + r() * (a1 - a0), d = rMin + r() * (rMax - rMin);
      const near = 1 - (d - rMin) / (rMax - rMin);
      const h = 25 + Math.pow(r(), 2.2) * 150 * (0.5 + near * 0.7);
      s.set(18 + r() * 26, h, 18 + r() * 26);
      pos.set(center.x + Math.cos(a) * d, 0, center.y + Math.sin(a) * d);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r() * Math.PI);
      im.setMatrixAt(i, m.compose(pos, q, s));
    }
    im.computeBoundingSphere();
    group.add(im);
  });
  return group;
}

/** Observation tower (arena skyline landmark), ~430 m tall. */
export function observationTower() {
  const g = new THREE.Group();
  const concrete = new THREE.MeshStandardMaterial({ color: 0xd9d6cf, roughness: 0.6 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x1c2a38, roughness: 0.1, metalness: 0.8, emissive: 0x2a3a4a, emissiveIntensity: 0.2 });
  const red = new THREE.MeshStandardMaterial({ color: 0xc8321e, roughness: 0.5, emissive: 0xff2a10, emissiveIntensity: 0.6 });
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(7, 15, 300, 24, 1), concrete); shaft.position.y = 150;
  const legs = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(3, 6, 90, 10), concrete);
    const a = (i / 3) * Math.PI * 2;
    leg.position.set(Math.cos(a) * 16, 40, Math.sin(a) * 16); leg.rotation.set(Math.sin(a) * 0.18, 0, -Math.cos(a) * 0.18);
    legs.add(leg);
  }
  const pod = new THREE.Mesh(new THREE.SphereGeometry(26, 32, 18), glass); pod.position.y = 300; pod.scale.y = 0.7;
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(30, 30, 6, 40), concrete); ring.position.y = 300;
  const pod2 = new THREE.Mesh(new THREE.SphereGeometry(11, 24, 12), glass); pod2.position.y = 352;
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 4, 90, 10), concrete); mast.position.y = 380;
  const tip = new THREE.Mesh(new THREE.SphereGeometry(2.5, 12, 8), red); tip.position.y = 428;
  g.add(shaft, legs, pod, ring, pod2, mast, tip);
  for (let i = 0; i < 4; i++) { const band = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 6, 10), red); band.position.y = 340 + i * 22; g.add(band); }
  return g;
}

/** Red/white lighthouse spire with a glowing beacon (autumn landmark). */
export function lighthouseSpire(scale = 1) {
  const g = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: 0xf2efe6, roughness: 0.5 });
  const red = new THREE.MeshStandardMaterial({ color: 0xb8281c, roughness: 0.5 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x24262a, roughness: 0.4, metalness: 0.6 });
  const beacon = new THREE.MeshStandardMaterial({ color: 0xfff2c8, emissive: 0xffd27a, emissiveIntensity: 5 });
  const H = 120, bands = 6;
  for (let i = 0; i < bands; i++) {
    const r0 = 16 - (i / bands) * 7, r1 = 16 - ((i + 1) / bands) * 7;
    const seg = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, H / bands, 32), i % 2 ? red : white);
    seg.position.y = (i + 0.5) * H / bands; g.add(seg);
  }
  const gallery = new THREE.Mesh(new THREE.CylinderGeometry(12, 12, 2.5, 32), dark); gallery.position.y = H + 1;
  const lamp = new THREE.Mesh(new THREE.CylinderGeometry(7, 7, 12, 24), beacon); lamp.position.y = H + 8;
  const cap = new THREE.Mesh(new THREE.ConeGeometry(9, 12, 24), red); cap.position.y = H + 20;
  g.add(gallery, lamp, cap);
  g.scale.setScalar(scale);
  return { group: g, beacon };
}
