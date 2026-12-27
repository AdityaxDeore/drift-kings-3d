// Autumn offroad world: 2.4 km heightfield valley ringed by mountains, a
// ~5 km dirt route that fords a river twice, runs the lake shore, crosses
// golden fields and a village and climbs through a faceted "paper" forest.
// A 1 km peak crowned by a lighthouse spire sits beyond the north rim so
// the player is always oriented; trees are 12-30 m so the car feels small.
import * as THREE from 'three';
import { Colliders } from './colliders';
import { Route } from './route';
import { SURFACES, type PropSpawn, type World } from './world';
import { Disposer, broadleafGeometry, clean, lighthouseSpire, mountainRing, pineGeometry, tint } from './kit';
import { Forest, GrassField } from './vegetation';
import { HeightGrid, fbm, smoothstep, terrainMaterial } from './terrain';
import { canvasTexture, rng } from '../core/textures';
import { rippleNormal, terrainSet } from '../core/proctex';
import type { Tier } from '../core/quality';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const HALF = 1200, SEG = 240, ROAD_W = 10;
const LAKE = { x: 520, z: 380, rx: 230, rz: 150 };
const LANDMARK = new THREE.Vector3(-150, 0, -2350);
const RIVERS: [number, number][][] = [
  [[-1300, -430], [-950, -330], [-700, -300], [-480, -360], [-300, -380], [-100, -300], [50, -200], [180, -40], [260, 80], [380, 260], [480, 340]],
  [[700, 330], [760, 290], [820, 220], [1000, 120], [1300, 80]],
];
const ROUTE: [number, number][] = [
  [0, 320], [220, 420], [330, 560], [520, 600], [720, 600], [880, 430], [820, 250], [700, 120], [560, 40], [520, -200],
  [600, -450], [450, -680], [180, -700], [0, -520], [60, -260], [-120, -100], [-350, -150], [-520, -60], [-700, 120],
  [-620, 330], [-450, 460], [-250, 520], [-120, 420],
];
const TOWN = { x: -450, z: 460, r: 190 };
interface Field { x: number; z: number; w: number; d: number; a: number; tone: number }
const FIELDS: Field[] = [
  { x: -560, z: 10, w: 150, d: 110, a: 0.5, tone: 0 }, { x: -690, z: -120, w: 140, d: 120, a: 0.3, tone: 1 },
  { x: -420, z: -20, w: 120, d: 90, a: -0.2, tone: 1 }, { x: -760, z: 230, w: 130, d: 150, a: 0.9, tone: 0 },
  { x: -470, z: -220, w: 160, d: 70, a: 0.15, tone: 0 }, { x: -280, z: 260, w: 140, d: 100, a: -0.4, tone: 1 },
];

function segDist(px: number, pz: number, a: [number, number], b: [number, number]) {
  const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz;
  const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / l2));
  return Math.hypot(px - a[0] - dx * t, pz - a[1] - dz * t);
}
function riverDist(x: number, z: number) {
  let d = Infinity;
  for (const r of RIVERS) for (let i = 0; i < r.length - 1; i++) d = Math.min(d, segDist(x, z, r[i], r[i + 1]));
  return d;
}
function inField(x: number, z: number, pad = 0): Field | null {
  for (const f of FIELDS) {
    const dx = x - f.x, dz = z - f.z, c = Math.cos(f.a), s = Math.sin(f.a);
    const lx = c * dx + s * dz, lz = -s * dx + c * dz;
    if (Math.abs(lx) < f.w / 2 + pad && Math.abs(lz) < f.d / 2 + pad) return f;
  }
  return null;
}

function natural(x: number, z: number) {
  let h = 6 + fbm(x / 560, z / 560, 5, 3) * 30 + fbm(x / 170 + 7, z / 170 - 3, 3, 9) * 5;
  const d = Math.max(Math.abs(x), Math.abs(z));
  h += smoothstep(880, 1190, d) * (130 + 70 * fbm(x / 260, z / 260, 4, 5));
  // lake basin
  const lx = (x - LAKE.x) / LAKE.rx, lz = (z - LAKE.z) / LAKE.rz, ld = Math.hypot(lx, lz) + fbm(x / 90, z / 90, 2, 4) * 0.12;
  h = THREE.MathUtils.lerp(-7 + ld * 4.5, h, smoothstep(0.7, 1.5, ld));
  // river valley + channel
  const dr = riverDist(x, z) + fbm(x / 60, z / 60, 2, 8) * 4;
  h = THREE.MathUtils.lerp(Math.min(h, 1.6 + h * 0.22), h, smoothstep(30, 190, dr));
  h = THREE.MathUtils.lerp(-2.4, h, smoothstep(6, 24, dr));
  // village plateau
  const dt = Math.hypot(x - TOWN.x, z - TOWN.z);
  h = THREE.MathUtils.lerp(9, h, smoothstep(TOWN.r * 0.6, TOWN.r * 1.2, dt));
  return h;
}

export class Autumn implements World {
  readonly id = 'autumn' as const;
  readonly name = 'Amber Valley';
  readonly group = new THREE.Group();
  readonly colliders = new Colliders();
  readonly sun = { dir: new THREE.Vector3(-0.5, 0.5, -0.7).normalize(), color: 0xffe2bc, intensity: 3.2, skyIntensity: 0.3, turbidity: 3.4, envIntensity: 0.72, hemiSky: 0xb4c8e4, hemiGround: 0x7a6440, hemiIntensity: 0.32 };
  readonly fog = { color: 0xa9b9c6, near: 380, far: 4200 };
  readonly exposure = 0.92;
  readonly route = new Route(ROUTE, ROAD_W);
  readonly gates: number[];
  readonly gateWidth = ROAD_W + 8;
  readonly props: PropSpawn[] = [];
  readonly spawn: { x: number; z: number; heading: number };
  private grid = new HeightGrid(HALF, SEG);
  private splatData: Uint8ClampedArray;
  private splatSize = 2048;
  private D = new Disposer();
  private forest: Forest;
  private grass: GrassField;
  private water: THREE.Mesh;
  private waterNormal: THREE.Texture;
  private beacon: THREE.MeshStandardMaterial;
  private t = 0;

  constructor(tier: Tier) {
    const R = this.route, D = this.D, g = this.group;
    this.buildHeights();

    // spawn on the straightest stretch that faces the landmark
    let best = 0, bestScore = -Infinity;
    for (let i = 0; i < R.n; i++) {
      const dx = LANDMARK.x - R.x[i], dz = LANDMARK.z - R.z[i], l = Math.hypot(dx, dz);
      let kk = 0; for (let j = -15; j <= 15; j++) kk = Math.max(kk, Math.abs(R.k[(i + j + R.n) % R.n]));
      const score = (R.tx[i] * dx + R.tz[i] * dz) / l - kk * 60 - (riverDist(R.x[i], R.z[i]) < 80 ? 2 : 0);
      if (score > bestScore) { bestScore = score; best = i; }
    }
    this.spawn = { x: R.x[best], z: R.z[best], heading: R.heading(best) };
    this.gates = Array.from({ length: 12 }, (_, i) => R.wrap(best * R.step + R.length * (i + 0.5) / 12));

    // ---------------- vegetation placement (before splat so the forest floor follows trees)
    const pineMat = D.add(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, flatShading: true }));
    this.forest = new Forest([
      { near: pineGeometry('near', 3), far: pineGeometry('far', 3), material: pineMat },
      { near: broadleafGeometry('near', 4), far: broadleafGeometry('far', 4), material: pineMat },
      { near: broadleafGeometry('near', 8), far: broadleafGeometry('far', 8), material: pineMat },
    ]);
    const autumnCols = [0xd9822b, 0xc0461e, 0xe8b030, 0xa8321a, 0xdaa040, 0xe86a20, 0x9aa03a].map(c => new THREE.Color(c));
    const r = rng(2026);
    const treeSpots: [number, number, number][] = [];
    const step = tier.name === 'SMOOTH' ? 17 : 14;
    for (let x = -HALF + 20; x < HALF - 20; x += step) for (let z = -HALF + 20; z < HALF - 20; z += step) {
      const px = x + (r() - 0.5) * step * 0.9, pz = z + (r() - 0.5) * step * 0.9;
      const h = this.grid.at(px, pz);
      if (h < 1.2) continue;
      const near = R.nearest(px, pz);
      if (near.dist < ROAD_W / 2 + 7) continue;
      if (inField(px, pz, 6) || Math.hypot(px - TOWN.x, pz - TOWN.z) < TOWN.r * 0.75) continue;
      // forest density: noise + the named paper forests + thinning on the rim slopes
      let dens = fbm(px / 320, pz / 320, 3, 11) * 0.9 + 0.12;
      if (px > 150 && px < 800 && pz > -850 && pz < -280) dens += 0.55;          // north-east paper forest
      if (px > -900 && px < -500 && pz > 350 && pz < 800) dens += 0.35;          // south-west woods
      if (Math.hypot(px - this.spawn.x, pz - this.spawn.z) < 140) dens -= 0.5;   // open start meadow
      dens -= smoothstep(900, 1150, Math.max(Math.abs(px), Math.abs(pz))) * 0.25;
      if (near.dist < 40) dens -= 0.15;
      if (r() > dens) continue;
      const fam = r() < 0.42 ? 0 : r() < 0.5 ? 1 : 2;
      const scale = fam === 0 ? 20 + r() * 12 : 13 + r() * 8;
      this.forest.add(px, h, pz, scale, fam, fam === 0 ? new THREE.Color(0.9 + r() * 0.2, 0.9 + r() * 0.2, 0.9) : autumnCols[(r() * autumnCols.length) | 0]);
      treeSpots.push([px, pz, scale]);
      if (near.dist < 22) this.colliders.addCircle(px, pz, 0.35 + scale * 0.012);
    }
    this.forest.build();
    g.add(this.forest.group);

    // ---------------- splat (R road/dirt, G field, B forest floor)
    const S = this.splatSize, k = S / (HALF * 2), cx = (x: number) => (x + HALF) * k;
    const splatCanvas = document.createElement('canvas'); splatCanvas.width = splatCanvas.height = S;
    const sx = splatCanvas.getContext('2d', { willReadFrequently: true })!;
    sx.fillStyle = '#000'; sx.fillRect(0, 0, S, S);
    sx.fillStyle = 'rgba(0,0,255,0.35)';
    for (const [px, pz, sc] of treeSpots) { sx.beginPath(); sx.arc(cx(px), cx(pz), sc * 0.55 * k, 0, Math.PI * 2); sx.fill(); }
    for (const f of FIELDS) {
      sx.save(); sx.translate(cx(f.x), cx(f.z)); sx.rotate(f.a);
      sx.fillStyle = f.tone ? 'rgb(0,235,0)' : 'rgb(0,190,0)'; sx.fillRect(-f.w / 2 * k, -f.d / 2 * k, f.w * k, f.d * k);
      sx.restore();
    }
    // village gravel
    const tg = sx.createRadialGradient(cx(TOWN.x), cx(TOWN.z), 0, cx(TOWN.x), cx(TOWN.z), TOWN.r * 0.55 * k);
    tg.addColorStop(0, 'rgba(120,0,0,0.9)'); tg.addColorStop(1, 'rgba(120,0,0,0)');
    sx.fillStyle = tg; sx.fillRect(0, 0, S, S);
    // the dirt route: soft verge, then the packed track, then darker wheel ruts
    const routePath = (off = 0) => {
      sx.beginPath();
      for (let i = 0; i <= R.n; i++) { const j = i % R.n; const x = R.x[j] + R.tz[j] * off, z = R.z[j] - R.tx[j] * off; if (i === 0) sx.moveTo(cx(x), cx(z)); else sx.lineTo(cx(x), cx(z)); }
    };
    sx.lineJoin = 'round'; sx.lineCap = 'round';
    sx.strokeStyle = 'rgba(150,0,0,0.6)'; sx.lineWidth = (ROAD_W + 6) * k; routePath(); sx.stroke();
    sx.strokeStyle = 'rgb(255,0,0)'; sx.lineWidth = ROAD_W * k; routePath(); sx.stroke();
    this.splatData = sx.getImageData(0, 0, S, S).data;
    const splat = D.add(new THREE.CanvasTexture(splatCanvas));
    splat.flipY = false; splat.anisotropy = tier.anisotropy; splat.generateMipmaps = true;

    // ---------------- terrain
    const terrain = new THREE.Mesh(D.add(this.grid.geometry()), D.add(terrainMaterial(terrainSet(tier.anisotropy), splat, HALF)));
    terrain.receiveShadow = true; terrain.castShadow = false;
    terrain.matrixAutoUpdate = false; terrain.updateMatrix();
    g.add(terrain);
    this.colliders.addBounds(-HALF + 60, HALF - 60, -HALF + 60, HALF - 60);

    // ---------------- water (one plane at y = 0, visible wherever the ground dips under it)
    this.waterNormal = rippleNormal().clone(); this.waterNormal.repeat.set(160, 160); this.waterNormal.needsUpdate = true; D.add(this.waterNormal);
    this.water = new THREE.Mesh(D.add(new THREE.PlaneGeometry(HALF * 2, HALF * 2).rotateX(-Math.PI / 2)),
      D.add(new THREE.MeshStandardMaterial({ color: 0x24525c, roughness: 0.05, metalness: 0.15, transparent: true, opacity: 0.8, normalMap: this.waterNormal, normalScale: new THREE.Vector2(0.25, 0.25), envMapIntensity: 1.1 })));
    this.water.position.y = 0; this.water.renderOrder = 2; g.add(this.water);

    // ---------------- grass + flowers
    this.grass = new GrassField({ height: D.add(this.grid.texture()), seg: SEG, half: HALF, splat });
    g.add(this.grass.group);

    // ---------------- far mountains + landmark peak with the spire
    g.add(mountainRing(1250, 4600, 520, 0x6a6650, 12));
    const peak = this.landmarkPeak();
    g.add(peak);
    const spire = lighthouseSpire(2.2);
    spire.group.position.set(LANDMARK.x, 985, LANDMARK.z); // cone tip hides inside the spire base
    this.beacon = spire.beacon;
    g.add(spire.group);

    this.buildRocks();
    this.buildTown();
    this.buildFieldsAndProps();
    this.applyTier(tier);
    D.track(g);
  }

  // ---------------------------------------------------------------- heights
  private buildHeights() {
    const G = this.grid, R = this.route, N = G.seg + 1;
    for (let iz = 0; iz < N; iz++) for (let ix = 0; ix < N; ix++) G.h[iz * N + ix] = natural(G.vx(ix), G.vx(iz));
    // road profile: natural height along the route, smoothed, kept dry except at the two fords
    const hs = new Float32Array(R.n);
    for (let i = 0; i < R.n; i++) hs[i] = G.at(R.x[i], R.z[i]);
    for (let pass = 0; pass < 3; pass++) {
      const src = hs.slice();
      for (let i = 0; i < R.n; i++) { let s = 0; for (let j = -18; j <= 18; j++) s += src[(i + j + R.n) % R.n]; hs[i] = s / 37; }
    }
    for (let i = 0; i < R.n; i++) {
      const dr = riverDist(R.x[i], R.z[i]);
      hs[i] = THREE.MathUtils.lerp(-0.42, Math.max(1.1, hs[i]), smoothstep(10, 48, dr));
    }
    // rasterise the road bed into the grid
    const best = new Float32Array(N * N).fill(1e9), bh = new Float32Array(N * N);
    const reach = 30, cr = Math.ceil(reach / G.cell);
    for (let i = 0; i < R.n; i++) {
      const gx = Math.round((R.x[i] + HALF) / G.cell), gz = Math.round((R.z[i] + HALF) / G.cell);
      for (let iz = Math.max(0, gz - cr); iz <= Math.min(N - 1, gz + cr); iz++) for (let ix = Math.max(0, gx - cr); ix <= Math.min(N - 1, gx + cr); ix++) {
        const d = Math.hypot(G.vx(ix) - R.x[i], G.vx(iz) - R.z[i]), id = iz * N + ix;
        if (d < best[id]) { best[id] = d; bh[id] = hs[i]; }
      }
    }
    for (let id = 0; id < N * N; id++) {
      if (best[id] > reach) continue;
      const w = 1 - smoothstep(ROAD_W / 2 + 1.5, reach, best[id]);
      G.h[id] = THREE.MathUtils.lerp(G.h[id], bh[id], w);
    }
  }

  // ---------------------------------------------------------------- landmark
  private landmarkPeak() {
    const geo = new THREE.ConeGeometry(1500, 1050, 72, 24, true);
    const p = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(p.count * 3);
    const rock = new THREE.Color(0x6e6a60), snow = new THREE.Color(0xf4f4f0), forest = new THREE.Color(0x6a5a30), c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const t = (y + 525) / 1050;
      const n = fbm(x / 260 + 3, z / 260, 4, 21);
      const ridge = 1 + n * 0.35 * (1 - t * 0.5);
      p.setXYZ(i, x * ridge, y + n * 60 * (1 - t), z * ridge);
      c.copy(forest).lerp(rock, smoothstep(0.25, 0.55, t + n * 0.1)).lerp(snow, smoothstep(0.7, 0.82, t + n * 0.08));
      colors.set([c.r, c.g, c.b], i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true }));
    m.position.set(LANDMARK.x, 1050 / 2 - 40, LANDMARK.z);
    return m;
  }

  // ---------------------------------------------------------------- rocks
  private buildRocks() {
    const D = this.D, r = rng(5);
    let geo = clean(new THREE.DodecahedronGeometry(1, 1));
    const p = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) { const f = 1 + (Math.sin(p.getX(i) * 5.1) * Math.cos(p.getZ(i) * 4.3)) * 0.18; p.setXYZ(i, p.getX(i) * f, p.getY(i) * f * 0.75, p.getZ(i) * f); }
    geo.computeVertexNormals();
    geo = tint(geo, 0xffffff);
    const spots: THREE.Matrix4[] = [];
    const add = (x: number, z: number, s: number, collide: boolean) => {
      const y = this.grid.at(x, z);
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(r() * 0.4, r() * 6.3, r() * 0.4));
      spots.push(new THREE.Matrix4().compose(new THREE.Vector3(x, y + s * 0.15, z), q, new THREE.Vector3(s * (1 + r() * 0.5), s, s * (1 + r() * 0.4))));
      if (collide) this.colliders.addCircle(x, z, s * 0.9);
    };
    // coastal rocks around the lake shore
    for (let i = 0; i < 160; i++) {
      const a = r() * Math.PI * 2, ld = 0.92 + r() * 0.22;
      const x = LAKE.x + Math.cos(a) * LAKE.rx * ld, z = LAKE.z + Math.sin(a) * LAKE.rz * ld;
      if (this.route.nearest(x, z).dist < ROAD_W) continue;
      add(x, z, 1.2 + r() * 3.8, this.route.nearest(x, z).dist < 30);
    }
    // meadow boulders + rim scree
    for (let i = 0; i < 260; i++) {
      const x = (r() - 0.5) * HALF * 1.9, z = (r() - 0.5) * HALF * 1.9;
      const d = this.route.nearest(x, z).dist;
      if (d < ROAD_W + 3 || this.grid.at(x, z) < 0.5) continue;
      add(x, z, 0.8 + r() * (d > 60 ? 6 : 2.5), d < 30);
    }
    const im = new THREE.InstancedMesh(geo, D.add(new THREE.MeshStandardMaterial({ color: 0x8a857a, roughness: 0.9, flatShading: true })), spots.length);
    spots.forEach((m, i) => im.setMatrixAt(i, m));
    im.castShadow = true; im.receiveShadow = true;
    this.group.add(im);
  }

  // ---------------------------------------------------------------- village
  private buildTown() {
    const D = this.D, R = this.route, r = rng(31);
    const wallTex = D.add(canvasTexture(128, (x, s) => {
      x.fillStyle = '#f2ece0'; x.fillRect(0, 0, s, s);
      x.fillStyle = '#3a4048';
      for (const [wx, wy] of [[0.16, 0.22], [0.62, 0.22], [0.16, 0.6], [0.62, 0.6]]) { x.fillRect(wx * s, wy * s, s * 0.22, s * 0.2); }
      x.fillStyle = '#6a4a30'; x.fillRect(s * 0.42, s * 0.62, s * 0.16, s * 0.38);
      x.strokeStyle = '#ffffff'; x.lineWidth = 3;
      for (const [wx, wy] of [[0.16, 0.22], [0.62, 0.22], [0.16, 0.6], [0.62, 0.6]]) x.strokeRect(wx * s, wy * s, s * 0.22, s * 0.2);
    }, { srgb: true }));
    const wallGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    const roofShape = new THREE.Shape(); roofShape.moveTo(-0.6, 0); roofShape.lineTo(0.6, 0); roofShape.lineTo(0, 0.55); roofShape.closePath();
    const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: 1.1, bevelEnabled: false }).translate(0, 0, -0.55);
    const chimGeo = new THREE.BoxGeometry(0.1, 0.4, 0.1).translate(0.25, 0.9, 0.2);
    const houses: { m: THREE.Matrix4; c: THREE.Color; rc: THREE.Color }[] = [];
    const wallCols = [0xf4ead8, 0xe8d2b0, 0xd8e0e4, 0xf0d8c8, 0xe0e4cc].map(c => new THREE.Color(c));
    const roofCols = [0x8a3424, 0x5a3a2a, 0x4a5058, 0xa04a2a].map(c => new THREE.Color(c));
    const near = R.nearest(TOWN.x, TOWN.z);
    for (let s = -170; s <= 170; s += 17) {
      const i = R.idx(near.s + s);
      for (const side of [-1, 1]) {
        if (r() < 0.15) continue;
        const off = side * (ROAD_W / 2 + 9 + r() * 4);
        const x = R.x[i] + R.tz[i] * off, z = R.z[i] - R.tx[i] * off;
        if (R.nearest(x, z).dist < ROAD_W / 2 + 6) continue;
        const w = 8 + r() * 3, d = 7 + r() * 3, h = 5 + r() * 3.5;
        const yaw = R.heading(i) + (side > 0 ? 0 : Math.PI);
        const y = this.grid.at(x, z) - 0.3;
        const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), new THREE.Vector3(w, h, d));
        houses.push({ m, c: wallCols[(r() * wallCols.length) | 0], rc: roofCols[(r() * roofCols.length) | 0] });
        this.colliders.addBox(x, z, w / 2, d / 2, yaw);
      }
    }
    const walls = new THREE.InstancedMesh(D.add(wallGeo), D.add(new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.85 })), houses.length);
    const roofs = new THREE.InstancedMesh(D.add(mergeGeometries([clean(roofGeo), clean(chimGeo.translate(0, -0.6, 0))])!), D.add(new THREE.MeshStandardMaterial({ roughness: 0.7 })), houses.length);
    const roofM = new THREE.Matrix4();
    houses.forEach((h, i) => {
      walls.setMatrixAt(i, h.m); walls.setColorAt(i, h.c);
      roofM.copy(h.m).multiply(new THREE.Matrix4().makeTranslation(0, 1, 0));
      roofs.setMatrixAt(i, roofM); roofs.setColorAt(i, h.rc);
    });
    for (const im of [walls, roofs]) { im.castShadow = im.receiveShadow = true; this.group.add(im); }
    roofGeo.dispose(); chimGeo.dispose();
    // church with spire + water tower: local landmarks
    const stone = D.add(new THREE.MeshStandardMaterial({ color: 0xd8d0c0, roughness: 0.8 }));
    const slate = D.add(new THREE.MeshStandardMaterial({ color: 0x4a5058, roughness: 0.6 }));
    const ci = R.idx(near.s + 40), coff = ROAD_W / 2 + 26;
    const chx = R.x[ci] + R.tz[ci] * coff, chz = R.z[ci] - R.tx[ci] * coff, chy = this.grid.at(chx, chz);
    const nave = new THREE.Mesh(D.add(new THREE.BoxGeometry(10, 9, 22)), stone); nave.position.set(chx, chy + 4.5, chz); nave.rotation.y = R.heading(ci);
    const tower = new THREE.Mesh(D.add(new THREE.BoxGeometry(6, 22, 6)), stone); tower.position.set(chx, chy + 11, chz); tower.rotation.y = R.heading(ci);
    tower.translateZ(-12);
    const spire = new THREE.Mesh(D.add(new THREE.ConeGeometry(4.2, 16, 4)), slate); spire.position.copy(tower.position).setY(chy + 30); spire.rotation.y = R.heading(ci) + Math.PI / 4;
    for (const m of [nave, tower, spire]) { m.castShadow = m.receiveShadow = true; this.group.add(m); }
    this.colliders.addCircle(chx, chz, 9);
    const wi = R.idx(near.s - 90), woff = -(ROAD_W / 2 + 22);
    const wx = R.x[wi] + R.tz[wi] * woff, wz = R.z[wi] - R.tx[wi] * woff, wy = this.grid.at(wx, wz);
    const steel = D.add(new THREE.MeshStandardMaterial({ color: 0x9a3a2a, roughness: 0.5, metalness: 0.4 }));
    const tank = new THREE.Mesh(D.add(new THREE.CylinderGeometry(6, 6, 7, 24)), steel); tank.position.set(wx, wy + 24, wz);
    const cap = new THREE.Mesh(D.add(new THREE.ConeGeometry(6.4, 3, 24)), steel); cap.position.set(wx, wy + 29, wz);
    this.group.add(tank, cap);
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + 0.5, leg = new THREE.Mesh(D.add(new THREE.CylinderGeometry(0.35, 0.45, 21, 8)), steel);
      leg.position.set(wx + Math.cos(a) * 4.5, wy + 10.5, wz + Math.sin(a) * 4.5); leg.castShadow = true; this.group.add(leg);
      this.colliders.addCircle(leg.position.x, leg.position.z, 0.6);
    }
    tank.castShadow = true;
    // crates + barriers along the high street
    for (let i = 0; i < 8; i++) {
      const id = R.idx(near.s - 60 + i * 15), off = (i % 2 ? 1 : -1) * (ROAD_W / 2 + 2.5);
      this.props.push({ kind: 'crate', x: R.x[id] + R.tz[id] * off, z: R.z[id] - R.tx[id] * off, yaw: r() * 3 });
      if (i % 3 === 0) this.props.push({ kind: 'crate', x: R.x[id] + R.tz[id] * off + 1.2, z: R.z[id] - R.tx[id] * off + 0.4, yaw: r() * 3 });
    }
  }

  // ---------------------------------------------------------------- props
  private buildFieldsAndProps() {
    const R = this.route, P = this.props, r = rng(41);
    const at = (s: number, off: number) => { const i = R.idx(s); return { x: R.x[i] + R.tz[i] * off, z: R.z[i] - R.tx[i] * off, yaw: R.heading(i) }; };
    // walk the route: hay bales beside fields, fences along field edges, cones at fords
    let fenceSide = 1;
    for (let s = 0; s < R.length; s += 4) {
      const i = R.idx(s), x = R.x[i], z = R.z[i];
      const fl = inField(x + R.tz[i] * 12, z - R.tx[i] * 12) ? 1 : inField(x - R.tz[i] * 12, z + R.tx[i] * 12) ? -1 : 0;
      if (fl) {
        fenceSide = fl;
        { const p = at(s, fenceSide * (ROAD_W / 2 + 2.6)); P.push({ kind: 'fence', ...p }); }
        if (r() < 0.12) { const p = at(s, fenceSide * (ROAD_W / 2 + 6 + r() * 8)); P.push({ kind: 'hay', x: p.x, z: p.z, yaw: r() * 3 }); }
      }
      if (riverDist(x, z) < 22 && s % 6 === 0) for (const side of [-1, 1]) { const p = at(s, side * (ROAD_W / 2 + 0.6)); P.push({ kind: 'cone', ...p }); }
    }
    // start line: tire stacks + barriers
    const s0 = R.nearest(this.spawn.x, this.spawn.z).s;
    for (let j = 0; j < 4; j++) for (const side of [-1, 1]) { const p = at(s0 + 14 + j * 9, side * (ROAD_W / 2 + 1.5)); P.push({ kind: j % 2 ? 'tires' : 'barrier', ...p }); }
    // lakeside: crate piles at the jetty
    for (let i = 0; i < 6; i++) { const p = at(R.nearest(LAKE.x, LAKE.z + LAKE.rz + 40).s + i * 3, -(ROAD_W / 2 + 2)); P.push({ kind: 'crate', ...p }); }
    // corner markers on sharp bends
    for (let i = 0; i < R.n; i += 3) if (Math.abs(R.k[i]) > 1 / 45 && r() < 0.35) {
      const off = (R.k[i] > 0 ? -1 : 1) * (ROAD_W / 2 + 1.4);
      P.push({ kind: r() < 0.5 ? 'barrier' : 'tires', ...at(i * R.step, off) });
    }
  }

  applyTier(t: Tier) { this.forest.applyTier(t); this.grass.applyTier(t); }

  heightAt(x: number, z: number) { return this.grid.at(x, z); }
  waterDepth(x: number, z: number) { return Math.max(0, -this.grid.at(x, z)); }
  surfaceAt(x: number, z: number) {
    const h = this.grid.at(x, z);
    if (h < -0.08) return SURFACES.water;
    const S = this.splatSize, ix = Math.min(S - 1, Math.max(0, ((x + HALF) / (HALF * 2) * S) | 0)), iz = Math.min(S - 1, Math.max(0, ((z + HALF) / (HALF * 2) * S) | 0));
    const o = (iz * S + ix) * 4, d = this.splatData;
    if (d[o] > 110) return SURFACES.dirt;
    if (h < 0.9) return SURFACES.sand;
    return SURFACES.grass;
  }
  update(dt: number, focus: THREE.Vector3) {
    this.t += dt;
    this.forest.update(focus);
    this.grass.update(dt, focus);
    this.waterNormal.offset.set(this.t * 0.004, this.t * 0.0027);
    this.beacon.emissiveIntensity = 3.5 + Math.sin(this.t * 2.2) * 2.5;
  }
  dispose() { this.forest.dispose(); this.grass.dispose(); this.D.dispose(); }
}
