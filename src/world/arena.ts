// Daylight drift arena: 340 x 230 m asphalt lot with a ~780 m technical
// drift course (painted edges, rubbered racing line, clipping zones,
// red/white curbs), jersey-wall perimeter, a 14-tier grandstand with an
// instanced crowd, pit building + control tower, floodlight towers, tree
// belt, distant city skyline with a 430 m observation tower as landmark,
// and wet patches that mirror the scene through a masked planar reflector
// (ULTRA/HIGH).
import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { Colliders } from './colliders';
import { Route } from './route';
import { SURFACES, type PropSpawn, type World } from './world';
import { Disposer, mountainRing, observationTower, pineGeometry, broadleafGeometry, skyline } from './kit';
import { Forest } from './vegetation';
import { asphaltTextures, canvasTexture, rng } from '../core/textures';
import { concreteTexture, stripeTexture, facadeTexture } from '../core/proctex';
import type { Tier } from '../core/quality';

const HX = 170, HZ = 115;          // pad half extents
const WALL_X = 162, WALL_Z = 108;  // jersey wall line
const W = 20;                      // course width

const COURSE: [number, number][] = [
  [-118, 72], [-20, 80], [70, 74], [128, 52], [140, 2], [120, -44], [72, -42], [42, -12], [2, -22],
  [-30, -64], [-80, -86], [-128, -62], [-142, 0],
];

const reflectorShader = {
  name: 'WetPatchReflector',
  uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null }, tMask: { value: null }, uStrength: { value: 0.55 } },
  vertexShader: /* glsl */`
    uniform mat4 textureMatrix; varying vec4 vUv; varying vec2 vMaskUv;
    void main() { vUv = textureMatrix * vec4(position, 1.0); vMaskUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform vec3 color; uniform sampler2D tDiffuse; uniform sampler2D tMask; uniform float uStrength;
    varying vec4 vUv; varying vec2 vMaskUv;
    void main() {
      float m = texture2D(tMask, vMaskUv).r;
      if (m < 0.02) discard;
      vec3 refl = texture2DProj(tDiffuse, vUv).rgb;
      gl_FragColor = vec4(refl * color, m * uStrength);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};

export class Arena implements World {
  readonly id = 'arena' as const;
  readonly name = 'Harbor Drift Arena';
  readonly group = new THREE.Group();
  readonly colliders = new Colliders();
  readonly sun = { dir: new THREE.Vector3(0.42, 0.6, 0.68).normalize(), color: 0xfff0dc, intensity: 3.3, skyIntensity: 0.3, turbidity: 2.6, envIntensity: 0.7, hemiGround: 0x5e5a52 };
  readonly fog = { color: 0x9cb2c9, near: 420, far: 3600 };
  readonly exposure = 0.92;
  readonly route = new Route(COURSE, W);
  readonly gates: number[];
  readonly gateWidth = W + 4;
  readonly props: PropSpawn[] = [];
  readonly spawn: { x: number; z: number; heading: number };
  private dispose_ = new Disposer();
  private reflector: Reflector | null = null;
  private maskTex: THREE.Texture;
  private forest: Forest;

  constructor(tier: Tier) {
    const g = this.group, D = this.dispose_;
    const R = this.route;
    this.spawn = { x: R.x[0], z: R.z[0], heading: R.heading(0) };
    this.gates = Array.from({ length: 6 }, (_, i) => R.length * (i + 0.5) / 6);

    // ---------------- ground
    const tex = asphaltTextures(70, tier.anisotropy);
    Object.values(tex).forEach(t => D.add(t));
    const asphalt = D.add(new THREE.MeshStandardMaterial({ ...tex, color: 0xe6e6e6, roughness: 0.9, metalness: 0, normalScale: new THREE.Vector2(0.35, 0.35), envMapIntensity: 0.55 }));
    const pad = new THREE.Mesh(D.add(new THREE.PlaneGeometry(HX * 2, HZ * 2).rotateX(-Math.PI / 2)), asphalt);
    pad.receiveShadow = true; g.add(pad);

    // puddle mask (shared by the paint darkening and the reflector)
    const puddles = (x: CanvasRenderingContext2D, k: number, rgb: string) => {
      const r = rng(21);
      for (let i = 0; i < 26; i++) {
        const s = R.length * r(), id = R.idx(s), off = (r() - 0.5) * W * 1.6;
        const px = (R.x[id] + R.tz[id] * off + HX) * k, pz = (R.z[id] - R.tx[id] * off + HZ) * k;
        for (let j = 0; j < 5; j++) {
          const cx = px + (r() - 0.5) * 30 * k, cz = pz + (r() - 0.5) * 30 * k, rad = (3 + r() * 9) * k * 1.4, rot = r() * 3;
          const gr = x.createRadialGradient(cx, cz, rad * 0.2, cx, cz, rad * 1.5);
          gr.addColorStop(0, `rgba(${rgb},0.95)`); gr.addColorStop(0.55, `rgba(${rgb},0.6)`); gr.addColorStop(1, `rgba(${rgb},0)`);
          x.fillStyle = gr; x.beginPath(); x.ellipse(cx, cz, rad * 1.5, rad, rot, 0, Math.PI * 2); x.fill();
        }
      }
    };
    const maskCanvas = document.createElement('canvas'); maskCanvas.width = 512; maskCanvas.height = Math.round(512 * HZ / HX);
    {
      const x = maskCanvas.getContext('2d')!;
      x.fillStyle = '#000'; x.fillRect(0, 0, maskCanvas.width, maskCanvas.height);
      puddles(x, 512 / (HX * 2), '255,255,255');
    }
    this.maskTex = D.add(new THREE.CanvasTexture(maskCanvas));

    // paint overlay: course lines, rubber, clipping zones, start grid, wet darkening
    const PW = 2048, PH = Math.round(PW * HZ / HX), k = PW / (HX * 2);
    const px = (x: number) => (x + HX) * k, pz = (z: number) => (z + HZ) * k;
    const paintTex = D.add(canvasTexture(PW, (x) => {
      x.canvas.height = PH;
      x.clearRect(0, 0, PW, PH);
      const pathAt = (off: number) => {
        x.beginPath();
        for (let i = 0; i <= R.n; i++) {
          const j = i % R.n, lx = R.x[j] + R.tz[j] * off, lz = R.z[j] - R.tx[j] * off;
          if (i === 0) x.moveTo(px(lx), pz(lz)); else x.lineTo(px(lx), pz(lz));
        }
      };
      // wet darkening under the puddles
      x.globalAlpha = 0.55; puddles(x, k, '12,12,14'); x.globalAlpha = 1;
      // rubber: many faint dark strokes around the racing line
      const r = rng(5);
      x.lineCap = 'round'; x.lineJoin = 'round';
      for (let i = 0; i < 40; i++) {
        x.strokeStyle = `rgba(8,8,10,${0.05 + r() * 0.06})`; x.lineWidth = (0.6 + r() * 1.6) * k;
        pathAt((r() - 0.5) * W * 0.7); x.stroke();
      }
      // drift arcs (donut marks) in the open areas
      for (let i = 0; i < 26; i++) {
        const cx = -150 + r() * 300, cz = -95 + r() * 190, rad = 6 + r() * 10;
        x.strokeStyle = `rgba(10,10,12,${0.08 + r() * 0.1})`; x.lineWidth = 0.35 * k;
        for (const o of [0, 1.6]) { x.beginPath(); x.arc(px(cx), pz(cz), (rad + o) * k, r() * 6, r() * 6 + 2 + r() * 3); x.stroke(); }
      }
      // course edge lines
      x.strokeStyle = 'rgba(244,244,238,0.92)'; x.lineWidth = 0.3 * k;
      for (const off of [-W / 2, W / 2]) { pathAt(off); x.stroke(); }
      x.setLineDash([3 * k, 4 * k]); x.strokeStyle = 'rgba(244,244,238,0.4)'; x.lineWidth = 0.18 * k;
      pathAt(0); x.stroke(); x.setLineDash([]);
      // clipping zones: red/white boxes on the outside of the tightest corners
      const zones = this.clipZones();
      for (const { i, side } of zones) {
        for (let b = -6; b <= 6; b++) {
          const j = (i + b + R.n) % R.n, off = side * (W / 2 + 1.2);
          const cx = R.x[j] + R.tz[j] * off, cz = R.z[j] - R.tx[j] * off;
          x.save(); x.translate(px(cx), pz(cz)); x.rotate(Math.atan2(R.tz[j], R.tx[j]));
          x.fillStyle = b % 2 ? 'rgba(200,30,30,0.9)' : 'rgba(245,245,240,0.92)';
          x.fillRect(-1 * k, -1.2 * k, 2 * k, 2.4 * k); x.restore();
        }
      }
      // start/finish checker
      {
        const j = 0;
        x.save(); x.translate(px(R.x[j]), pz(R.z[j])); x.rotate(Math.atan2(R.tz[j], R.tx[j]));
        for (let a = 0; a < 2; a++) for (let b = 0; b < 20; b++) {
          x.fillStyle = (a + b) % 2 ? '#111' : '#f2f2ee';
          x.fillRect((a - 1) * 1.1 * k, (b - 10) * 1 * k, 1.1 * k, 1 * k);
        }
        x.restore();
      }
      // pit lane line + box
      x.strokeStyle = 'rgba(255,196,0,0.85)'; x.lineWidth = 0.3 * k;
      x.beginPath(); x.moveTo(px(-120), pz(98)); x.lineTo(px(80), pz(98)); x.stroke();
    }, { repeat: 1, aniso: tier.anisotropy }));
    paintTex.wrapS = paintTex.wrapT = THREE.ClampToEdgeWrapping;
    const paint = new THREE.Mesh(D.add(new THREE.PlaneGeometry(HX * 2, HZ * 2).rotateX(-Math.PI / 2)),
      D.add(new THREE.MeshStandardMaterial({ map: paintTex, transparent: true, roughness: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 })));
    paint.position.y = 0.004; paint.receiveShadow = true; g.add(paint);

    // apron: concrete ring then grass to the horizon
    const conc = concreteTexture(tier.anisotropy);
    const apronTex = conc.clone(); apronTex.repeat.set(60, 60); apronTex.needsUpdate = true; D.add(apronTex);
    const apron = new THREE.Mesh(D.add(new THREE.PlaneGeometry(520, 420).rotateX(-Math.PI / 2)),
      D.add(new THREE.MeshStandardMaterial({ map: apronTex, color: 0x9a978f, roughness: 0.95 })));
    apron.position.y = -0.03; apron.receiveShadow = true; g.add(apron);
    const grassTex = D.add(canvasTexture(256, (x, s) => {
      const r = rng(31); x.fillStyle = '#5b6a38'; x.fillRect(0, 0, s, s);
      for (let i = 0; i < 9000; i++) { const v = r(); x.fillStyle = v > 0.6 ? '#73823f' : v > 0.3 ? '#4b5830' : '#8a8a4a'; x.fillRect(r() * s, r() * s, 1.5, 3); }
    }, { srgb: true, repeat: 220, aniso: tier.anisotropy }));
    const grass = new THREE.Mesh(D.add(new THREE.CircleGeometry(3200, 64).rotateX(-Math.PI / 2)), D.add(new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1 })));
    grass.position.y = -0.08; grass.receiveShadow = true; g.add(grass);

    this.buildCurbs();
    this.buildWalls(conc);
    this.buildGrandstand(conc);
    this.buildPits(conc);
    this.buildFloodlights();
    this.forest = this.buildTrees();
    g.add(this.forest.group);

    // skyline + landmark + far hills
    g.add(skyline(new THREE.Vector2(0, 0), 700, 1500, -2.6, -0.4, 120, 3));
    g.add(skyline(new THREE.Vector2(0, 0), 900, 1700, 0.3, 1.2, 40, 9));
    const tower = observationTower(); tower.position.set(380, 0, -1250); g.add(tower);
    g.add(mountainRing(2200, 4200, 420, 0x6f7f8c, 5));

    this.buildProps();
    this.applyTier(tier);
    D.track(g);
  }

  /** The four tightest corners get clipping zones + tire stacks on the outside. */
  private clipZones() {
    const R = this.route, out: { i: number; side: number }[] = [];
    const cand = Array.from({ length: R.n }, (_, i) => i).sort((a, b) => Math.abs(R.k[b]) - Math.abs(R.k[a]));
    for (const i of cand) {
      if (out.length >= 4) break;
      if (out.some(o => Math.min(Math.abs(o.i - i), R.n - Math.abs(o.i - i)) < 40)) continue;
      out.push({ i, side: R.k[i] > 0 ? -1 : 1 }); // outside of a left turn is the right side
    }
    return out;
  }

  private buildCurbs() {
    const R = this.route, D = this.dispose_;
    const pos: number[] = [], col: number[] = [], idx: number[] = [];
    const red = new THREE.Color(0xc4241c), white = new THREE.Color(0xf0efe8);
    const prof = [[W / 2 - 0.1, 0.0], [W / 2 + 0.5, 0.09], [W / 2 + 1.1, 0.0]] as const;
    for (const side of [-1, 1]) {
      for (let i = 0; i < R.n; i++) {
        const j0 = i, j1 = (i + 1) % R.n;
        // curbs on the inside of corners only; each 2 m segment is its own quad strip for hard stripes
        if (R.k[j0] * side <= 1 / 70 || R.k[j1] * side <= 1 / 70) continue;
        const c = i % 2 ? red : white, base = pos.length / 3;
        for (const j of [j0, j1]) for (const [o, h] of prof) {
          const off = side * o;
          pos.push(R.x[j] + R.tz[j] * off, h + 0.01, R.z[j] - R.tx[j] * off); col.push(c.r, c.g, c.b);
        }
        for (let q = 0; q < 2; q++) {
          const a = base + q, b = base + 3 + q;
          if (side > 0) idx.push(a, b, a + 1, b, b + 1, a + 1); else idx.push(a, a + 1, b, b, a + 1, b + 1);
        }
      }
    }
    const geo = D.add(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx); geo.computeVertexNormals();
    const curbs = new THREE.Mesh(geo, D.add(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 })));
    curbs.receiveShadow = true; this.group.add(curbs);
  }

  private buildWalls(conc: THREE.Texture) {
    const D = this.dispose_;
    // jersey profile extruded 4 m
    const sh = new THREE.Shape();
    sh.moveTo(-0.32, 0); sh.lineTo(0.32, 0); sh.lineTo(0.3, 0.08); sh.lineTo(0.12, 0.3); sh.lineTo(0.09, 0.82); sh.lineTo(-0.09, 0.82); sh.lineTo(-0.12, 0.3); sh.lineTo(-0.3, 0.08); sh.closePath();
    const geo = D.add(new THREE.ExtrudeGeometry(sh, { depth: 3.96, bevelEnabled: false }).translate(0, 0, -1.98));
    const t = conc.clone(); t.repeat.set(1, 1); t.needsUpdate = true; D.add(t);
    const mat = D.add(new THREE.MeshStandardMaterial({ map: t, color: 0xd8d5cc, roughness: 0.85 }));
    const segs: [number, number, number][] = [];
    for (let x = -WALL_X + 2; x <= WALL_X - 2; x += 4) { segs.push([x, -WALL_Z, 0]); segs.push([x, WALL_Z, 0]); }
    for (let z = -WALL_Z + 2; z <= WALL_Z - 2; z += 4) { segs.push([-WALL_X, z, Math.PI / 2]); segs.push([WALL_X, z, Math.PI / 2]); }
    const im = new THREE.InstancedMesh(geo, mat, segs.length);
    const m = new THREE.Matrix4();
    segs.forEach(([x, z, yaw], i) => im.setMatrixAt(i, m.makeRotationY(yaw).setPosition(x, 0, z)));
    im.castShadow = im.receiveShadow = true; this.group.add(im);
    // red/white top band
    const band = new THREE.InstancedMesh(D.add(new THREE.BoxGeometry(0.2, 0.12, 3.96)), D.add(new THREE.MeshStandardMaterial({ map: stripeTexture('#f0efe8', '#c4241c', 2), roughness: 0.5 })), segs.length);
    segs.forEach(([x, z, yaw], i) => band.setMatrixAt(i, m.makeRotationY(yaw).setPosition(x, 0.84, z)));
    this.group.add(band);
    this.colliders.addBounds(-WALL_X + 0.4, WALL_X - 0.4, -WALL_Z + 0.4, WALL_Z - 0.4);
    // static tire walls on the outside of clipping corners
    const tireGeo = D.add(new THREE.CylinderGeometry(0.42, 0.42, 0.3, 16));
    const tires: THREE.Matrix4[] = [];
    for (const { i, side } of this.clipZones()) {
      const R = this.route;
      for (let b = -10; b <= 10; b += 1) {
        const j = (i + b + R.n) % R.n, off = side * (W / 2 + 6.5);
        const cx = R.x[j] + R.tz[j] * off, cz = R.z[j] - R.tx[j] * off;
        if (Math.abs(cx) > WALL_X - 2 || Math.abs(cz) > WALL_Z - 2) continue;
        for (let lvl = 0; lvl < 3; lvl++) tires.push(new THREE.Matrix4().makeTranslation(cx, 0.16 + lvl * 0.31, cz));
        if (b % 2 === 0) this.colliders.addCircle(cx, cz, 0.9);
      }
    }
    const tim = new THREE.InstancedMesh(tireGeo, D.add(new THREE.MeshStandardMaterial({ color: 0x151618, roughness: 0.88 })), Math.max(1, tires.length));
    tires.forEach((mm, i) => tim.setMatrixAt(i, mm)); tim.count = tires.length;
    tim.castShadow = tim.receiveShadow = true; this.group.add(tim);
  }

  private buildGrandstand(conc: THREE.Texture) {
    const D = this.dispose_, g = new THREE.Group();
    const X0 = -120, X1 = 100, Z0 = -WALL_Z - 8, tiers = 14, depth = 0.95, rise = 0.48;
    const len = X1 - X0;
    const t = conc.clone(); t.repeat.set(len / 6, 1); t.needsUpdate = true; D.add(t);
    const cMat = D.add(new THREE.MeshStandardMaterial({ map: t, color: 0xc9c5bc, roughness: 0.85 }));
    // stepped concrete body
    for (let i = 0; i < tiers; i++) {
      const step = new THREE.Mesh(D.add(new THREE.BoxGeometry(len, rise * (i + 1) + 1.2, depth)), cMat);
      step.position.set((X0 + X1) / 2, (rise * (i + 1) + 1.2) / 2, Z0 - i * depth - depth / 2);
      step.castShadow = step.receiveShadow = true; g.add(step);
    }
    // seat rows: one strip per tier with a seat texture
    const seatTex = D.add(canvasTexture(256, (x, s) => {
      x.fillStyle = '#20242a'; x.fillRect(0, 0, s, s);
      for (let i = 0; i < 8; i++) { x.fillStyle = i % 4 === 0 ? '#d8d4ca' : '#2c5a9a'; x.fillRect(i * s / 8 + 3, 10, s / 8 - 6, s - 20); }
    }, { srgb: true }));
    seatTex.repeat.set(len / 4, 1);
    const seatMat = D.add(new THREE.MeshStandardMaterial({ map: seatTex, roughness: 0.6 }));
    const seatGeo = D.add(new THREE.BoxGeometry(len, 0.42, 0.45));
    for (let i = 0; i < tiers; i++) {
      const row = new THREE.Mesh(seatGeo, seatMat);
      row.position.set((X0 + X1) / 2, rise * (i + 1) + 1.2 + 0.21, Z0 - i * depth - depth * 0.62);
      row.receiveShadow = true; g.add(row);
    }
    // crowd: instanced bodies + heads, random gaps
    const r = rng(12);
    // low-poly figures: ~32 tris each so 3k spectators stay under 100k tris
    const bodyGeo = D.add(new THREE.CylinderGeometry(0.17, 0.22, 0.62, 6, 1).translate(0, 0.42, 0));
    const headGeo = D.add(new THREE.IcosahedronGeometry(0.12, 0).translate(0, 0.86, 0));
    const spots: THREE.Vector3[] = [];
    for (let i = 0; i < tiers; i++) for (let x = X0 + 1; x < X1 - 1; x += 0.62) {
      if (r() < 0.38) continue;
      spots.push(new THREE.Vector3(x + (r() - 0.5) * 0.15, rise * (i + 1) + 1.2 + 0.25, Z0 - i * depth - depth * 0.55));
    }
    const bodies = new THREE.InstancedMesh(bodyGeo, D.add(new THREE.MeshStandardMaterial({ roughness: 0.8 })), spots.length);
    const heads = new THREE.InstancedMesh(headGeo, D.add(new THREE.MeshStandardMaterial({ roughness: 0.7 })), spots.length);
    const shirts = [0xd23c2c, 0xf2f2ee, 0x2a4f9a, 0xf0b428, 0x1d1f22, 0x3c8a5a, 0xff7a2f, 0x7a4aa8, 0x5a6470];
    const skins = [0xe8c4a0, 0xc89a72, 0x8e5e3c, 0x5e3c26, 0xf2d6b8];
    const m = new THREE.Matrix4(), c = new THREE.Color();
    spots.forEach((p, i) => {
      const s = 0.9 + r() * 0.2;
      m.makeScale(s, s, s).setPosition(p);
      bodies.setMatrixAt(i, m); heads.setMatrixAt(i, m);
      bodies.setColorAt(i, c.set(shirts[(r() * shirts.length) | 0]));
      heads.setColorAt(i, c.set(skins[(r() * skins.length) | 0]));
    });
    g.add(bodies, heads);
    // roof canopy on columns
    const steel = D.add(new THREE.MeshStandardMaterial({ color: 0x8c939a, metalness: 0.75, roughness: 0.35 }));
    const roofY = rise * tiers + 9;
    const roof = new THREE.Mesh(D.add(new THREE.BoxGeometry(len + 6, 0.5, tiers * depth + 6)), D.add(new THREE.MeshStandardMaterial({ color: 0xe8e6e0, roughness: 0.5, metalness: 0.2 })));
    roof.position.set((X0 + X1) / 2, roofY, Z0 - tiers * depth / 2 + 1); roof.rotation.x = -0.06; roof.castShadow = true; g.add(roof);
    for (let x = X0; x <= X1; x += 22) {
      const col = new THREE.Mesh(D.add(new THREE.CylinderGeometry(0.35, 0.45, roofY, 10)), steel);
      col.position.set(x, roofY / 2, Z0 - tiers * depth - 0.5); col.castShadow = true; g.add(col);
      const brace = new THREE.Mesh(D.add(new THREE.BoxGeometry(0.4, 0.6, tiers * depth + 4)), steel);
      brace.position.set(x, roofY - 0.6, Z0 - tiers * depth / 2 + 1); g.add(brace);
    }
    // big screen
    const scr = new THREE.Mesh(D.add(new THREE.BoxGeometry(22, 9, 0.8)), D.add(new THREE.MeshStandardMaterial({ color: 0x101214, emissive: 0x1a3a6a, emissiveIntensity: 0.9, roughness: 0.3 })));
    scr.position.set(X1 + 18, 14, Z0 - 6); scr.rotation.y = -0.4; g.add(scr);
    const scrPole = new THREE.Mesh(D.add(new THREE.CylinderGeometry(0.6, 0.8, 10, 10)), steel); scrPole.position.set(X1 + 18, 5, Z0 - 6); g.add(scrPole);
    this.group.add(g);
  }

  private buildPits(conc: THREE.Texture) {
    const D = this.dispose_, g = new THREE.Group();
    const z = WALL_Z + 14;
    const facade = facadeTexture(41, '#d8d6cf');
    const wall = D.add(new THREE.MeshStandardMaterial({ map: conc, color: 0xe2e0da, roughness: 0.8 }));
    const body = new THREE.Mesh(D.add(new THREE.BoxGeometry(180, 9, 16)), wall);
    body.position.set(-20, 4.5, z + 8); body.castShadow = body.receiveShadow = true; g.add(body);
    // roll-up doors
    const doorTex = D.add(canvasTexture(64, (x, s) => { x.fillStyle = '#9aa0a6'; x.fillRect(0, 0, s, s); for (let i = 0; i < 16; i++) { x.fillStyle = i % 2 ? '#7c8288' : '#b4bac0'; x.fillRect(0, i * 4, s, 2); } }, { srgb: true }));
    const door = new THREE.InstancedMesh(D.add(new THREE.PlaneGeometry(9, 5.5)), D.add(new THREE.MeshStandardMaterial({ map: doorTex, metalness: 0.6, roughness: 0.4 })), 14);
    const m = new THREE.Matrix4();
    for (let i = 0; i < 14; i++) door.setMatrixAt(i, m.makeRotationY(Math.PI).setPosition(-100 + i * 12, 2.8, z - 0.02));
    g.add(door);
    // control tower with glass box
    const tw = new THREE.Mesh(D.add(new THREE.BoxGeometry(10, 18, 10)), wall); tw.position.set(80, 9, z + 8); tw.castShadow = true; g.add(tw);
    const glass = new THREE.Mesh(D.add(new THREE.BoxGeometry(14, 5, 14)), D.add(new THREE.MeshStandardMaterial({ map: facade, color: 0x2a3a4a, roughness: 0.08, metalness: 0.9 })));
    glass.position.set(80, 20.5, z + 8); g.add(glass);
    const lid = new THREE.Mesh(D.add(new THREE.BoxGeometry(16, 0.6, 16)), wall); lid.position.set(80, 23.3, z + 8); g.add(lid);
    // canopy band with accent stripe
    const band = new THREE.Mesh(D.add(new THREE.BoxGeometry(182, 1.2, 1)), D.add(new THREE.MeshStandardMaterial({ color: 0xff7a2f, roughness: 0.5 })));
    band.position.set(-20, 8.4, z - 0.3); g.add(band);
    this.group.add(g);
  }

  private buildFloodlights() {
    const D = this.dispose_;
    const steel = D.add(new THREE.MeshStandardMaterial({ color: 0x9aa1a8, metalness: 0.8, roughness: 0.35 }));
    const head = D.add(new THREE.MeshStandardMaterial({ color: 0x2a2c30, metalness: 0.5, roughness: 0.4 }));
    const lamp = D.add(new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2d8, emissiveIntensity: 1.6 }));
    const H = 36;
    for (const [x, z] of [[-182, -126], [182, -126], [-182, 128], [182, 128], [-184, 0], [184, 0]]) {
      const t = new THREE.Group();
      const mast = new THREE.Mesh(D.add(new THREE.CylinderGeometry(0.35, 0.75, H, 12)), steel); mast.position.y = H / 2; mast.castShadow = true;
      const frame = new THREE.Mesh(D.add(new THREE.BoxGeometry(7, 4, 0.6)), head); frame.position.y = H + 1.5;
      t.add(mast, frame);
      for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
        const l = new THREE.Mesh(D.add(new THREE.CircleGeometry(0.62, 16)), lamp);
        l.position.set(-2.55 + i * 1.7, H + 0.4 + j * 1.15, 0.32); frame.parent!.add(l);
      }
      t.position.set(x, 0, z);
      t.rotation.y = Math.atan2(-x, -z);
      this.group.add(t);
      this.colliders.addCircle(x, z, 1);
    }
  }

  private buildTrees() {
    const D = this.dispose_;
    const mat = D.add(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true }));
    const forest = new Forest([
      { near: pineGeometry('near', 1), far: pineGeometry('far', 1), material: mat },
      { near: broadleafGeometry('near', 2), far: broadleafGeometry('far', 2), material: mat },
    ]);
    const r = rng(77);
    for (let i = 0; i < 900; i++) {
      const a = r() * Math.PI * 2, d = 230 + r() * 420;
      const x = Math.cos(a) * d * 1.2, z = Math.sin(a) * d;
      if (z < -150 && Math.abs(x) < 260) continue; // keep the skyline view behind the grandstand
      const fam = r() > 0.55 ? 1 : 0;
      const c = fam ? new THREE.Color().setHSL(0.24 + r() * 0.06, 0.45, 0.35 + r() * 0.1) : new THREE.Color(1, 1, 1);
      forest.add(x, 0, z, 16 + r() * 12, fam, c);
    }
    forest.build();
    return forest;
  }

  private buildProps() {
    const R = this.route, P = this.props;
    // cone slaloms on the long straights, offset alternately
    for (const [s0, n] of [[20, 9], [R.length * 0.55, 7]] as const) {
      for (let i = 0; i < n; i++) {
        const id = R.idx(s0 + i * 7), off = (i % 2 ? 1 : -1) * 3.2;
        P.push({ kind: 'cone', x: R.x[id] + R.tz[id] * off, z: R.z[id] - R.tx[id] * off, yaw: 0 });
      }
    }
    // clipping-point cones + destructible tire stacks
    for (const { i, side } of this.clipZones()) {
      for (let b = -4; b <= 4; b += 2) {
        const j = (i + b + R.n) % R.n, off = side * (W / 2 + 2.2);
        P.push({ kind: 'cone', x: R.x[j] + R.tz[j] * off, z: R.z[j] - R.tx[j] * off, yaw: 0 });
      }
      const j = i, off = -side * (W / 2 - 1.5);
      P.push({ kind: 'tires', x: R.x[j] + R.tz[j] * off, z: R.z[j] - R.tx[j] * off, yaw: 0 });
    }
    // water barriers forming chicane markers
    for (let i = 0; i < 6; i++) {
      const id = R.idx(R.length * 0.3 + i * 4), off = (W / 2 + 0.8) * (i < 3 ? 1 : -1);
      P.push({ kind: 'barrier', x: R.x[id] + R.tz[id] * off, z: R.z[id] - R.tx[id] * off, yaw: R.heading(id) });
    }
    // crate stacks by the pit wall
    for (let i = 0; i < 10; i++) P.push({ kind: 'crate', x: -90 + i * 9 + (i % 2) * 1.2, z: 101, yaw: i * 0.3 });
    for (let i = 0; i < 6; i++) P.push({ kind: 'barrier', x: 40 + i * 2.1, z: -100, yaw: 0 });
  }

  applyTier(t: Tier) {
    this.forest.applyTier(t);
    if (this.reflector) { this.group.remove(this.reflector); this.reflector.dispose(); this.reflector = null; }
    if (!t.mirror) return;
    const size = t.name === 'ULTRA' ? 1024 : 512;
    const refl = new Reflector(new THREE.PlaneGeometry(HX * 2, HZ * 2), {
      textureWidth: size, textureHeight: Math.round(size * HZ / HX), color: 0x8a9096, clipBias: 0.002, shader: reflectorShader, multisample: 0,
    });
    const mat = refl.material as THREE.ShaderMaterial;
    mat.uniforms.tMask.value = this.maskTex;
    mat.transparent = true; mat.depthWrite = false;
    refl.rotation.x = -Math.PI / 2; refl.position.y = 0.012;
    refl.renderOrder = 1;
    this.reflector = refl;
    this.group.add(refl);
  }

  heightAt() { return 0; }
  surfaceAt(x: number, z: number) { return Math.abs(x) < HX && Math.abs(z) < HZ ? SURFACES.asphalt : SURFACES.grass; }
  waterDepth() { return 0; }
  update(_dt: number, focus: THREE.Vector3) { this.forest.update(focus); }
  dispose() {
    this.reflector?.dispose();
    this.forest.dispose();
    this.dispose_.dispose();
  }
}
