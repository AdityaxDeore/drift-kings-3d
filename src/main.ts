import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { loadCar, loadArena, fallbackCar, type CarRig } from './car';
import { arenaMaps, facadeMaps, neonSign, glowSprite } from './textures';
import { ParticlePool, Rain, SkidMarks } from './fx';
import { GameAudio } from './audio';

// Drift Kings 3D — midnight wet drift arena.
// Arcade drift physics: velocity/grip decomposition, handbrake breaks rear
// grip, counter-steer, drift-angle chain scoring with bank-or-lose, neon
// gates (+2s), nitro, smoke/skids/sparks/rain, adaptive quality to 60fps.

const $ = (id: string) => document.getElementById(id)!;
const params = new URLSearchParams(location.search);
const shotMode = params.has('shot');
const ARENA_R = 79.5;          // barrier ring radius
const CAR_LIMIT = 76.6;        // max car-centre radius before barrier hit

// ============================ renderer / scene ============================
const canvas = document.getElementById('game') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.99;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap; // PCF + radius = soft shadows (PCFSoft removed in three 0.188)
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.info.autoReset = false;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x0a1024, 0.0040);
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 1100);

// procedural night environment (PMREM) + visible sky dome, stars, moon
{
  const envScene = new THREE.Scene();
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: 'varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: `varying vec3 vP;
      void main(){ float h=normalize(vP).y;
        vec3 c=mix(vec3(0.10,0.05,0.15),vec3(0.012,0.028,0.095),smoothstep(-0.1,0.65,h));
        c+=vec3(1.0,0.18,0.58)*pow(max(0.0,1.0-abs(h+0.02)*4.5),3.0)*0.30;
        c+=vec3(0.0,0.75,1.0)*pow(max(0.0,1.0-abs(h-0.10)*5.0),3.0)*0.24;
        c+=vec3(1.0,0.72,0.38)*pow(max(0.0,dot(normalize(vP),normalize(vec3(0.5,0.28,-0.8)))),24.0)*1.5;
        gl_FragColor=vec4(c,1.0); }`,
  });
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), mat));
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(envScene, 0.04).texture;
  const sky = new THREE.Mesh(new THREE.SphereGeometry(880, 40, 20), mat.clone());
  (sky.material as THREE.ShaderMaterial).fog = false;
  scene.add(sky);
  const n = 1500, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, e = Math.random() * 0.9 + 0.12, r = 820;
    pos.set([Math.cos(a) * Math.cos(e) * r, Math.sin(e) * r, Math.sin(a) * Math.cos(e) * r], i * 3);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0xcfe6ff, size: 1.7, sizeAttenuation: false, fog: false, transparent: true, opacity: .8 })));
  const moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowSprite('#e8f2ff'), fog: false, transparent: true, opacity: .95 }));
  moon.position.set(-320, 340, -700); moon.scale.setScalar(105); scene.add(moon);
}

scene.add(new THREE.HemisphereLight(0x3a5a9a, 0x0a0c14, 0.55));
const moonLight = new THREE.DirectionalLight(0xa8ccff, 1.5);
moonLight.castShadow = true;
moonLight.shadow.mapSize.set(2048, 2048);
moonLight.shadow.camera.left = -34; moonLight.shadow.camera.right = 34;
moonLight.shadow.camera.top = 34; moonLight.shadow.camera.bottom = -34;
moonLight.shadow.camera.far = 240; moonLight.shadow.bias = -0.0004;
moonLight.shadow.radius = 5;
scene.add(moonLight, moonLight.target);
const pinkGlow = new THREE.PointLight(0xff2d95, 520, 190, 1.85); pinkGlow.position.set(0, 26, -88); scene.add(pinkGlow);
const cyanGlow = new THREE.PointLight(0x00c8ff, 520, 190, 1.85); cyanGlow.position.set(0, 26, 88); scene.add(cyanGlow);
const centreGlow = new THREE.PointLight(0x8899ff, 130, 130, 1.9); centreGlow.position.set(0, 34, 0); scene.add(centreGlow);

// ============================ arena ground + wet reflection ============================
const am = arenaMaps();
const asphaltMat = new THREE.MeshStandardMaterial({
  map: am.map, normalMap: am.normalMap, normalScale: new THREE.Vector2(0.5, 0.5),
  roughnessMap: am.roughnessMap, roughness: 1, metalness: .08,
  envMapIntensity: 1.15, transparent: true, opacity: 0.90,
});
const asphalt = new THREE.Mesh(new THREE.CircleGeometry(88, 110), asphaltMat);
asphalt.rotation.x = -Math.PI / 2; asphalt.receiveShadow = true; scene.add(asphalt);
let reflector: Reflector | null = null;
function makeReflector(res: number) {
  if (reflector) {
    scene.remove(reflector);
    reflector.geometry.dispose();
    (reflector.material as THREE.Material).dispose();
    reflector = null;
  }
  if (res <= 0) { asphaltMat.opacity = 1; return; }
  asphaltMat.opacity = 0.90;
  reflector = new Reflector(new THREE.CircleGeometry(88, 72), {
    clipBias: 0.003, textureWidth: res, textureHeight: res, color: 0x54637c,
  });
  reflector.rotation.x = -Math.PI / 2; reflector.position.y = -0.04;
  scene.add(reflector);
}
// outer apron so the disc doesn't float in void
const apron = new THREE.Mesh(new THREE.CircleGeometry(420, 48),
  new THREE.MeshStandardMaterial({ color: 0x0b0e17, roughness: .5, metalness: .15, envMapIntensity: .7 }));
apron.rotation.x = -Math.PI / 2; apron.position.y = -0.09; apron.receiveShadow = true; scene.add(apron);

// barrier ring (instanced, alternating red/white) + neon rings
{
  const count = 118;
  const barriers = new THREE.InstancedMesh(
    new RoundedBoxGeometry(4.25, 1.0, 0.9, 2, 0.09),
    new THREE.MeshStandardMaterial({ roughness: .5, metalness: .1 }), count);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const one = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3();
  const red = new THREE.Color(0xc40e2e), white = new THREE.Color(0xdfe6f0);
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    p.set(Math.cos(a) * ARENA_R, 0.5, Math.sin(a) * ARENA_R);
    e.set(0, -a - Math.PI / 2, 0); q.setFromEuler(e);
    m4.compose(p, q, one); barriers.setMatrixAt(i, m4);
    barriers.setColorAt(i, i % 2 ? red : white);
  }
  barriers.castShadow = true; barriers.receiveShadow = true;
  scene.add(barriers);
  for (const [y, color, tube] of [[1.18, 0x00e5ff, 0.07], [0.16, 0xff2d95, 0.06]] as const) {
    const ringMesh = new THREE.Mesh(new THREE.TorusGeometry(ARENA_R, tube, 10, 180),
      new THREE.MeshStandardMaterial({ color: 0x111111, emissive: color, emissiveIntensity: 3.2 }));
    ringMesh.rotation.x = Math.PI / 2; ringMesh.position.y = y; scene.add(ringMesh);
  }
}

// cones (instanced, knockable)
interface Cone { pos: THREE.Vector3; vel: THREE.Vector3; rot: THREE.Euler; spin: THREE.Vector3; flying: boolean; }
const cones: Cone[] = [];
let coneMeshes: THREE.InstancedMesh[] = [];
{
  const spots: [number, number][] = [];
  for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2 + 0.2; spots.push([Math.cos(a) * 66, Math.sin(a) * 66]); }
  for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; spots.push([Math.cos(a) * 20, Math.sin(a) * 20]); }
  for (let i = 0; i < 8; i++) spots.push([-28 + i * 8, (i % 2 ? 7 : -7)]); // slalom
  for (const [x, z] of spots)
    cones.push({ pos: new THREE.Vector3(x, 0, z), vel: new THREE.Vector3(), rot: new THREE.Euler(), spin: new THREE.Vector3(), flying: false });
  const orange = new THREE.MeshStandardMaterial({ color: 0xe85d04, roughness: .6 });
  const whiteM = new THREE.MeshStandardMaterial({ color: 0xf2f4f8, roughness: .5 });
  coneMeshes = [
    new THREE.InstancedMesh(new THREE.ConeGeometry(0.30, 0.78, 24), orange, cones.length),
    new THREE.InstancedMesh(new THREE.CylinderGeometry(0.185, 0.215, 0.17, 24), whiteM, cones.length),
    new THREE.InstancedMesh(new THREE.BoxGeometry(0.62, 0.06, 0.62), orange, cones.length),
  ];
  for (const cm of coneMeshes) { cm.castShadow = true; scene.add(cm); }
}
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _one = new THREE.Vector3(1, 1, 1), _v = new THREE.Vector3();
function syncCones() {
  cones.forEach((cone, i) => {
    _q.setFromEuler(cone.rot);
    _v.copy(cone.pos); _v.y += 0.42; _m4.compose(_v, _q, _one); coneMeshes[0].setMatrixAt(i, _m4);
    _v.copy(cone.pos); _v.y += 0.44; _m4.compose(_v, _q, _one); coneMeshes[1].setMatrixAt(i, _m4);
    _v.copy(cone.pos); _v.y += 0.03; _m4.compose(_v, _q, _one); coneMeshes[2].setMatrixAt(i, _m4);
  });
  for (const cm of coneMeshes) cm.instanceMatrix.needsUpdate = true;
}
syncCones();

// runtime skyline east/west + neon signs (Blender set piece covers N/S)
{
  const facades = [facadeMaps(222), facadeMaps(258), facadeMaps(200), facadeMaps(285)];
  for (const f of facades) { f.map.repeat.set(2, 1.7); f.emissiveMap.repeat.set(2, 1.7); }
  const mats = facades.map(f => new THREE.MeshStandardMaterial({
    map: f.map, emissiveMap: f.emissiveMap, emissive: 0xffffff, emissiveIntensity: 0.48, roughness: .82, metalness: .08,
  }));
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x0b0e16, roughness: .9 });
  const signs: [string, string][] = [['DRIFT', '#ff2d95'], ['KINGS', '#00e5ff'], ['TOKYO', '#ffb300'], ['CLUB 9', '#b26bff'], ['24H', '#37ff9a'], ['APEX', '#ff5030']];
  const signMats = signs.map(([t, c]) => new THREE.MeshBasicMaterial({ map: neonSign(t, c), toneMapped: false }));
  let seed = 47; const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    if (Math.abs(Math.sin(a)) > 0.72) continue; // leave N/S to grandstands
    const r = 128 + rnd() * 34, w = 13 + rnd() * 12, d = 12 + rnd() * 8, h = 26 + rnd() * 58;
    const mat = mats[(rnd() * mats.length) | 0];
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [mat, mat, roofMat, roofMat, mat, mat]);
    b.position.set(Math.cos(a) * r, h / 2, Math.sin(a) * r);
    b.rotation.y = -a + Math.PI / 2;
    scene.add(b);
    if (rnd() < 0.55) {
      const s = new THREE.Mesh(new THREE.PlaneGeometry(9, 2.8), signMats[(rnd() * signs.length) | 0]);
      const sr = r - d / 2 - 0.4;
      s.position.set(Math.cos(a) * sr, 8 + rnd() * 16, Math.sin(a) * sr);
      s.rotation.y = -a - Math.PI / 2;
      scene.add(s);
    }
  }
}

// volumetric floodlight cones (additive shader) + runtime E/W towers
const coneMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
  uniforms: { uColor: { value: new THREE.Color(0xbfd9ff) }, uStrength: { value: 0.16 } },
  vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vW;
    void main(){ vUv=uv; vN=normalize(mat3(modelMatrix)*normal);
      vec4 w=modelMatrix*vec4(position,1.0); vW=w.xyz;
      gl_Position=projectionMatrix*viewMatrix*w; }`,
  fragmentShader: `uniform vec3 uColor; uniform float uStrength;
    varying vec2 vUv; varying vec3 vN; varying vec3 vW;
    void main(){ vec3 V=normalize(cameraPosition-vW);
      float rim=abs(dot(normalize(vN),V));
      float axial=pow(vUv.y,1.6);
      gl_FragColor=vec4(uColor, uStrength*axial*pow(rim,1.4)); }`,
});
function lightCone(from: THREE.Vector3, to: THREE.Vector3, radius: number) {
  const len = from.distanceTo(to);
  const cone = new THREE.Mesh(new THREE.ConeGeometry(radius, len, 28, 1, true), coneMat);
  cone.position.copy(from).lerp(to, 0.5);
  cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0),
    from.clone().sub(to).normalize());
  cone.renderOrder = 6;
  scene.add(cone);
}
{
  const steel = new THREE.MeshStandardMaterial({ color: 0x2a3140, roughness: .4, metalness: .9 });
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xd8ecff, emissiveIntensity: 6 });
  for (const side of [1, -1]) {
    const x = side * 94;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.5, 27, 20), steel);
    pole.position.set(x, 13.5, 0); pole.castShadow = true; scene.add(pole);
    const head = new THREE.Mesh(new RoundedBoxGeometry(0.6, 3.0, 5.8, 2, 0.08),
      new THREE.MeshStandardMaterial({ color: 0x11141c, roughness: .5, metalness: .7 }));
    head.position.set(x - side * 0.4, 27.4, 0); head.rotation.z = side * 0.32; scene.add(head);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 5; c++) {
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.72, 0.86), lampMat);
      lamp.position.set(x - side * 0.78, 26.4 + r * 0.95, -2.0 + c * 1.0);
      lamp.rotation.z = side * 0.32; scene.add(lamp);
    }
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowSprite('#cfe6ff'), transparent: true, opacity: .55, blending: THREE.AdditiveBlending, depthWrite: false }));
    halo.position.set(x - side * 1.2, 27.4, 0); halo.scale.setScalar(9); scene.add(halo);
    lightCone(new THREE.Vector3(x - side * 1, 27.2, 0), new THREE.Vector3(side * 34, 0, 0), 17);
  }
  // cones for the Blender floodlights (N/S set pieces)
  for (const sx of [-52, 52]) for (const sz of [-74, 74])
    lightCone(new THREE.Vector3(sx, 26.4, sz), new THREE.Vector3(sx * 0.35, 0, sz * 0.42), 16);
}

// ============================ gates ============================
interface Gate {
  group: THREE.Group; mats: THREE.MeshStandardMaterial[];
  pos: THREE.Vector2; normal: THREE.Vector2; prevSide: number; pillars: THREE.Vector2[];
}
const gates: Gate[] = [];
const GATE_R = 50;
function runtimeGate(): { group: THREE.Group; mats: THREE.MeshStandardMaterial[] } {
  const group = new THREE.Group();
  const neon = new THREE.MeshStandardMaterial({ color: 0x180510, emissive: 0xff2d95, emissiveIntensity: 3.4, roughness: .4 });
  const neon2 = new THREE.MeshStandardMaterial({ color: 0x04141c, emissive: 0x00c8ff, emissiveIntensity: 3.0, roughness: .4 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x2a3140, roughness: .4, metalness: .9 });
  const concrete = new THREE.MeshStandardMaterial({ color: 0x1c2029, roughness: .85 });
  for (const side of [1, -1]) {
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, 6.8, 24), steel);
    pillar.position.set(side * 6.4, 3.4, 0); pillar.castShadow = true; group.add(pillar);
    const base = new THREE.Mesh(new RoundedBoxGeometry(1.5, 0.9, 1.5, 2, 0.08), concrete);
    base.position.set(side * 6.4, 0.45, 0); group.add(base);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.16, 6.2, 0.1), neon2);
    strip.position.set(side * 6.4, 3.4, 0.36); group.add(strip);
  }
  const arch = new THREE.Mesh(new THREE.TorusGeometry(6.4, 0.19, 16, 72), neon);
  arch.castShadow = true; group.add(arch);
  const inner = new THREE.Mesh(new THREE.TorusGeometry(5.9, 0.085, 12, 72), neon2);
  group.add(inner);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 1.75),
    new THREE.MeshBasicMaterial({ map: neonSign('DRIFT GATE', '#ffb300'), toneMapped: false, transparent: true }));
  sign.position.set(0, 7.0, 0.25); group.add(sign);
  return { group, mats: [neon, neon2] };
}
function placeGates(blenderGate: THREE.Group | null) {
  const order = [150, 210, 270, 330, 30, 90]; // degrees, CCW route from start
  order.forEach((deg, idx) => {
    const phi = deg * Math.PI / 180;
    const pos = new THREE.Vector2(Math.cos(phi) * GATE_R, Math.sin(phi) * GATE_R);
    const normal = new THREE.Vector2(-Math.sin(phi), Math.cos(phi)); // tangent
    let group: THREE.Group; let mats: THREE.MeshStandardMaterial[];
    if (idx === 2 && blenderGate) { // north gate = Blender set piece
      group = blenderGate; mats = [];
      group.traverse(o => {
        if (o instanceof THREE.Mesh) {
          const m = o.material as THREE.MeshStandardMaterial;
          if (m.name.startsWith('Neon')) mats.push(m);
        }
      });
    } else {
      ({ group, mats } = runtimeGate());
    }
    group.position.set(pos.x, 0, pos.y);
    group.rotation.y = Math.atan2(normal.x, normal.y);
    scene.add(group);
    const perp = new THREE.Vector2(normal.y, -normal.x);
    const half = idx === 2 && blenderGate ? 7 : 6.4;
    gates.push({
      group, mats, pos, normal, prevSide: 0,
      pillars: [pos.clone().addScaledVector(perp, half), pos.clone().addScaledVector(perp, -half)],
    });
  });
}
function paintGates(nextIdx: number, flashIdx = -1) {
  gates.forEach((g, i) => {
    const color = i === flashIdx ? 0x37ff9a : i === nextIdx ? 0xffb300 : 0xff2d95;
    const intensity = i === nextIdx || i === flashIdx ? 4.6 : 2.0;
    for (const m of g.mats) { m.emissive.set(color); m.emissiveIntensity = intensity; }
  });
}

// ============================ FX ============================
const smoke = new ParticlePool(1100, false, 1.1, 1.6);
const sparks = new ParticlePool(500, true, 0.4, -9);
scene.add(smoke.points, sparks.points);
const rain = new Rain(5200); scene.add(rain.points);
const skids = new SkidMarks(); scene.add(skids.mesh);

// nitro flames (additive cones at exhausts, attached to car tilt later)
const flameMat = new THREE.MeshBasicMaterial({
  color: 0x66ccff, transparent: true, opacity: 0.85,
  blending: THREE.AdditiveBlending, depthWrite: false,
});
const flames: THREE.Mesh[] = [];
for (const z of [-0.52, 0.52]) {
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.16, 1.5, 18, 1, true), flameMat);
  flame.rotation.z = Math.PI / 2; // point -X (rearward)
  flame.position.set(-3.25, 0.36, z);
  flame.visible = false;
  flames.push(flame);
}

// ============================ post-processing ============================
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.42, 0.5, 0.85);
composer.addPass(bloom);
const gradePass = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uSpeed: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uTime; uniform float uSpeed; varying vec2 vUv;
    void main(){
      vec2 c = vUv - 0.5; float r2 = dot(c,c);
      vec2 dir = c * (0.0035 + uSpeed*0.010);
      vec3 col;
      col.r = texture2D(tDiffuse, vUv + dir).r;
      col.g = texture2D(tDiffuse, vUv).g;
      col.b = texture2D(tDiffuse, vUv - dir).b;
      if (uSpeed > 0.02) {
        vec3 acc = col;
        for (int i = 1; i <= 4; i++) acc += texture2D(tDiffuse, vUv - c * uSpeed * 0.015 * float(i)).rgb;
        col = acc / 5.0;
      }
      col = mix(col, col * vec3(0.97, 1.02, 1.10), 0.5);
      col += vec3(0.007, 0.009, 0.026) * (1.0 - smoothstep(0.0, 0.55, length(col)));
      col *= 1.0 - r2 * 0.85;
      float grain = fract(sin(dot(vUv * (uTime+13.0), vec2(12.9898,78.233))) * 43758.5453);
      col += (grain - 0.5) * 0.010;
      gl_FragColor = vec4(col, 1.0);
    }`,
});
composer.addPass(gradePass);
const smaa = new SMAAPass();
composer.addPass(smaa);
composer.addPass(new OutputPass());

// ============================ quality tiers ============================
interface Tier { name: string; pr: number; shadow: number; bloom: boolean; smaa: boolean; refl: number; rain: number; smoke: number; lod: boolean; }
const TIERS: Tier[] = [
  { name: 'ULTRA', pr: 1.75, shadow: 2048, bloom: true, smaa: true, refl: 1024, rain: 5200, smoke: 1100, lod: false },
  { name: 'HIGH', pr: 1.5, shadow: 2048, bloom: true, smaa: true, refl: 1024, rain: 3800, smoke: 850, lod: false },
  { name: 'BALANCED', pr: 1.25, shadow: 1024, bloom: true, smaa: false, refl: 512, rain: 2200, smoke: 550, lod: false },
  { name: 'PERFORMANCE', pr: 1.0, shadow: 512, bloom: false, smaa: false, refl: 0, rain: 900, smoke: 300, lod: true },
];
const isMobile = matchMedia('(pointer: coarse)').matches;
let tierIdx = isMobile ? 2 : 0;
let autoQuality = true;
if (params.has('q')) { tierIdx = Math.max(0, Math.min(3, +params.get('q')!)); autoQuality = false; }
let pixelRatio = 1;
function applySize() {
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(innerWidth, innerHeight);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
}
function applyTier() {
  const t = TIERS[tierIdx];
  pixelRatio = Math.min(devicePixelRatio || 1, t.pr);
  if (params.has('pr')) pixelRatio = Math.max(0.35, +params.get('pr')!);
  applySize();
  bloom.enabled = t.bloom;
  smaa.enabled = t.smaa;
  rain.setCount(t.rain);
  smoke.activeCap = t.smoke;
  if (moonLight.shadow.mapSize.x !== t.shadow) {
    moonLight.shadow.mapSize.set(t.shadow, t.shadow);
    if (moonLight.shadow.map) { moonLight.shadow.map.dispose(); moonLight.shadow.map = null; }
  }
  const wantRefl = t.refl;
  const curRefl = reflector ? (reflector.getRenderTarget().width) : 0;
  if (wantRefl !== curRefl) makeReflector(wantRefl);
  $('quality-btn').textContent = t.name;
  document.querySelectorAll('.quality').forEach((el, i) => {
    el.classList.toggle('sel', i === 0 ? autoQuality : (!autoQuality && i - 1 === tierIdx));
  });
  updateCarLOD();
}
addEventListener('resize', applySize);

// ============================ game state ============================
type State = 'loading' | 'menu' | 'count' | 'race' | 'pause' | 'over';
let state: State = 'loading';
const PAINTS = [0xd90429, 0xff2d95, 0x0066ff, 0xff7a00, 0x12c95e, 0xb26bff, 0xf2f4f8, 0xffd60a];
let paintIdx = 1;
let car: CarRig | null = null;
let carLod: CarRig | null = null;
let arenaTris = 0;
const audio = new GameAudio();

// physics state
const pos = new THREE.Vector2(-16, 6);
const vel = new THREE.Vector2(0, 0);
let heading = 0.6, steer = 0, yawRate = 0;
let score = 0, chain = 0, mult = 1, driftSeconds = 0, bankTimer = 0;
let timer = 90, nitro = 1, camMode = 0, shake = 0;
let driftAngle = 0, drifting = false, speedNow = 0, vfNow = 0;
let nextGate = 0, countT = 0, menuAngle = 0, elapsed = 0, raceTime = 0;
let best = 0;
interface ScoreEntry { score: number; date: string; }
let leaderboard: ScoreEntry[] = [];
try {
  leaderboard = JSON.parse(localStorage.getItem('dk-scores') || '[]') as ScoreEntry[];
  best = leaderboard[0]?.score ?? 0;
} catch { leaderboard = []; }

function updateCarLOD() {
  if (!car) return;
  const useLod = !!carLod && TIERS[tierIdx].lod;
  car.group.visible = !useLod;
  if (carLod) carLod.group.visible = useLod;
}
function setPaint(i: number) {
  paintIdx = i;
  car?.setPaint(PAINTS[i]); carLod?.setPaint(PAINTS[i]);
  document.querySelectorAll('.paint').forEach((p, j) => p.classList.toggle('sel', j === i));
}

// input
const keys = new Set<string>();
const touchState: Record<string, boolean> = {};
addEventListener('keydown', e => {
  keys.add(e.code);
  if (['ArrowUp', 'ArrowDown', 'Space'].includes(e.code)) e.preventDefault();
  if (e.code === 'KeyP' || e.code === 'Escape') togglePause();
  if (e.code === 'KeyC') camMode = (camMode + 1) % 3;
  if (e.code === 'Digit0') { autoQuality = true; applyTier(); }
  for (let i = 1; i <= 4; i++)
    if (e.code === `Digit${i}`) { autoQuality = false; tierIdx = i - 1; applyTier(); }
  if (e.code === 'Enter' && state === 'menu') startRun();
});
addEventListener('keyup', e => keys.delete(e.code));
for (const [id, k] of [['t-left', 'left'], ['t-right', 'right'], ['t-gas', 'gas'],
                       ['t-brake', 'brake'], ['t-hand', 'hand'], ['t-nitro', 'nitro']] as const) {
  const el = $(id);
  el.addEventListener('pointerdown', e => { e.preventDefault(); touchState[k] = true; });
  el.addEventListener('pointerup', () => touchState[k] = false);
  el.addEventListener('pointerleave', () => touchState[k] = false);
  el.addEventListener('pointercancel', () => touchState[k] = false);
}
interface Input { gas: boolean; brake: boolean; left: boolean; right: boolean; hand: boolean; nitro: boolean; }
function readInput(): Input {
  if (shotMode && state === 'race') {
    // scripted drift cycle: turn in, handbrake, counter-steer, repeat
    const t = raceTime % 4.2;
    return {
      gas: true, brake: false,
      left: t > 2.0 && t < 3.3,
      right: t <= 2.0 || t >= 3.3,
      hand: t > 1.25 && t < 2.0,
      nitro: raceTime > 6 && raceTime < 7.2,
    };
  }
  return {
    gas: keys.has('KeyW') || keys.has('ArrowUp') || !!touchState.gas,
    brake: keys.has('KeyS') || keys.has('ArrowDown') || !!touchState.brake,
    left: keys.has('KeyA') || keys.has('ArrowLeft') || !!touchState.left,
    right: keys.has('KeyD') || keys.has('ArrowRight') || !!touchState.right,
    hand: keys.has('Space') || !!touchState.hand,
    nitro: keys.has('ShiftLeft') || keys.has('ShiftRight') || !!touchState.nitro,
  };
}

// HUD helpers
let toastTimer = 0;
function toast(msg: string, bad = false) {
  const t = $('toast'); t.textContent = msg;
  t.classList.toggle('bad', bad); t.style.opacity = '1';
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.style.opacity = '0', 1300);
}
function bankChain() {
  if (chain < 50) { chain = 0; mult = 1; driftSeconds = 0; return; }
  const banked = Math.round(chain);
  score += banked;
  toast(`BANKED +${banked.toLocaleString()}`);
  audio.bank();
  chain = 0; mult = 1; driftSeconds = 0;
}
function loseChain(reason: string) {
  if (chain >= 50) toast(`${reason} — CHAIN LOST ${Math.round(chain).toLocaleString()}`, true);
  else toast(reason, true);
  chain = 0; mult = 1; driftSeconds = 0;
}

// flow
function resetCar() {
  pos.set(18, 62); vel.set(0, 0);
  heading = -Math.PI / 2; // facing -X (west) along the CCW gate route
  steer = 0; yawRate = 0; driftAngle = 0; drifting = false;
  skids.lift();
  for (const cone of cones) { cone.flying = false; cone.vel.set(0, 0, 0); cone.rot.set(0, 0, 0); }
  // restore cone positions
  const spots: [number, number][] = [];
  for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2 + 0.2; spots.push([Math.cos(a) * 66, Math.sin(a) * 66]); }
  for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; spots.push([Math.cos(a) * 20, Math.sin(a) * 20]); }
  for (let i = 0; i < 8; i++) spots.push([-28 + i * 8, (i % 2 ? 7 : -7)]);
  cones.forEach((cone, i) => cone.pos.set(spots[i][0], 0, spots[i][1]));
  syncCones();
  nextGate = 0;
  for (const g of gates) g.prevSide = Math.sign(pos.clone().sub(g.pos).dot(g.normal)) || 1;
  paintGates(nextGate);
}
function startRun() {
  audio.ensure();
  resetCar();
  score = 0; chain = 0; mult = 1; driftSeconds = 0; bankTimer = 0;
  timer = 90; nitro = 1; raceTime = 0; shake = 0;
  $('menu').classList.add('hidden'); $('gameover').classList.add('hidden');
  $('paused').classList.add('hidden');
  $('hud').classList.remove('hidden');
  if (isMobile) $('touch').classList.remove('hidden');
  camHeading = heading;
  camera.position.set(pos.x - Math.sin(heading) * 10.6, 3.5, pos.y - Math.cos(heading) * 10.6);
  if (shotMode) { state = 'race'; $('countdown').classList.add('hidden'); return; }
  state = 'count'; countT = 3.6;
  $('countdown').classList.remove('hidden');
}
function gameOver() {
  if (chain >= 50) { score += Math.round(chain); chain = 0; }
  state = 'over';
  const final = Math.round(score);
  const entry: ScoreEntry = { score: final, date: new Date().toISOString() };
  leaderboard = [...leaderboard, entry].sort((a, b) => b.score - a.score).slice(0, 5);
  best = leaderboard[0]?.score ?? final;
  try { localStorage.setItem('dk-scores', JSON.stringify(leaderboard)); } catch { /* private mode */ }
  $('final-stats').innerHTML =
    `Score <b>${final.toLocaleString()}</b> · Best <b>${best.toLocaleString()}</b>`;
  $('leaderboard').innerHTML = '<div class="lb-title">TOP DRIFTERS</div>' + leaderboard.map((e2, i) =>
    `<div class="lb-row${e2 === entry ? ' me' : ''}"><span>#${i + 1}</span><span>${e2.score.toLocaleString()}</span><span>${e2.date.slice(0, 10)}</span></div>`).join('');
  $('gameover').classList.remove('hidden');
  $('touch').classList.add('hidden');
  updateBestLabel();
}
function snapMenuCamera() {
  camera.position.set(pos.x + Math.sin(menuAngle) * 9.2, 2.6, pos.y + Math.cos(menuAngle) * 9.2);
}
function toMenu() {
  state = 'menu';
  pos.set(-16, 6); vel.set(0, 0); heading = 0.6;
  $('gameover').classList.add('hidden'); $('paused').classList.add('hidden');
  $('hud').classList.add('hidden'); $('touch').classList.add('hidden');
  $('menu').classList.remove('hidden');
  snapMenuCamera();
  updateBestLabel();
}
function togglePause() {
  if (state === 'race') { state = 'pause'; $('paused').classList.remove('hidden'); }
  else if (state === 'pause') { state = 'race'; $('paused').classList.add('hidden'); }
}
function updateBestLabel() {
  $('best').textContent = best ? `BEST ${best.toLocaleString()}` : '';
}
$('start').onclick = startRun;
$('restart').onclick = startRun;
$('tomenu').onclick = toMenu;
$('resume').onclick = togglePause;
$('quitmenu').onclick = toMenu;
$('pause-btn').onclick = togglePause;
$('cam-btn').onclick = () => camMode = (camMode + 1) % 3;
$('quality-btn').onclick = () => { autoQuality = false; tierIdx = (tierIdx + 1) % 4; applyTier(); };
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state === 'race' && !shotMode) togglePause();
});

// paint + quality selectors
{
  const paintsEl = $('paints');
  PAINTS.forEach((c, i) => {
    const b = document.createElement('button');
    b.className = 'paint' + (i === paintIdx ? ' sel' : '');
    b.style.background = `radial-gradient(circle at 32% 30%, #ffffff88, transparent 42%), #${c.toString(16).padStart(6, '0')}`;
    b.setAttribute('aria-label', `Paint ${i + 1}`);
    b.onclick = () => setPaint(i);
    paintsEl.appendChild(b);
  });
  const qEl = $('qualities');
  ['AUTO', ...TIERS.map(t => t.name)].forEach((name, i) => {
    const b = document.createElement('button');
    b.className = 'quality'; b.textContent = name;
    b.onclick = () => {
      if (i === 0) { autoQuality = true; }
      else { autoQuality = false; tierIdx = i - 1; }
      applyTier();
    };
    qEl.appendChild(b);
  });
}

// ============================ physics ============================
const fwd = new THREE.Vector2(), rightV = new THREE.Vector2();
function physics(dt: number, input: Input) {
  fwd.set(Math.sin(heading), Math.cos(heading));
  rightV.set(-fwd.y, fwd.x);
  let vf = vel.dot(fwd);
  let vr = vel.dot(rightV);
  const speed = vel.length();

  // steering (less lock at speed)
  const steerTarget = (input.left ? 1 : 0) - (input.right ? 1 : 0);
  steer += (steerTarget - steer) * Math.min(1, dt * 7.5);
  const maxLock = THREE.MathUtils.lerp(0.55, 0.30, Math.min(1, Math.abs(vf) / 42));
  const steerAngle = steer * maxLock;

  // grip: handbrake breaks the rear loose; sliding keeps it loose
  const sliding = Math.abs(driftAngle) > 0.24 && speed > 11;
  let grip = 9.0;
  if (input.hand && speed > 6) grip = 1.35;
  else if (sliding) grip = 2.7;
  else if (input.gas && Math.abs(steer) > 0.72 && speed > 19) grip = 4.6; // power oversteer

  // yaw: bicycle model + handbrake kick; counter-steer naturally checks it
  const wantNitro = input.nitro && nitro > 0.02 && input.gas;
  let targetYaw = Math.tan(steerAngle) * vf / 3.15;
  if (input.hand && speed > 6) targetYaw *= 1.75;
  targetYaw = THREE.MathUtils.clamp(targetYaw, -2.5, 2.5);
  yawRate += (targetYaw - yawRate) * Math.min(1, dt * (input.hand ? 6.5 : 9));
  heading += yawRate * dt;

  // Re-decompose the WORLD velocity in the rotated heading frame: the gap
  // between heading and velocity direction is the drift angle, and grip
  // is what bleeds the lateral component away. (Recomposing the old
  // vf/vr in the new frame would rotate velocity with the car — no slide.)
  fwd.set(Math.sin(heading), Math.cos(heading));
  rightV.set(-fwd.y, fwd.x);
  vf = vel.dot(fwd);
  vr = vel.dot(rightV) * Math.exp(-grip * dt);

  // longitudinal forces
  const topSpeed = wantNitro ? 58 : 46;
  if (input.gas) vf += (wantNitro ? 23 : 17) * dt * Math.max(0, 1 - vf / (topSpeed * 1.18));
  if (input.brake) vf -= (vf > 1 ? 30 : 11) * dt; // brake, then reverse
  if (input.hand) vf -= vf * 0.35 * dt;            // handbrake scrub
  vf -= vf * 0.16 * dt + Math.sign(vf) * Math.min(Math.abs(vf), 1.6 * dt); // drag + rolling
  vf = THREE.MathUtils.clamp(vf, -13, 62);
  if (wantNitro) nitro = Math.max(0, nitro - dt * 0.34);
  else nitro = Math.min(1, nitro + dt * 0.045);

  // recompose velocity in the (possibly rotated) heading frame
  fwd.set(Math.sin(heading), Math.cos(heading));
  rightV.set(-fwd.y, fwd.x);
  vel.copy(fwd).multiplyScalar(vf).addScaledVector(rightV, vr);
  pos.addScaledVector(vel, dt);

  // barrier ring collision
  const r = pos.length();
  if (r > CAR_LIMIT) {
    const n = pos.clone().divideScalar(r);
    const vn = vel.dot(n);
    pos.copy(n).multiplyScalar(CAR_LIMIT);
    if (vn > 0) {
      vel.addScaledVector(n, -vn * 1.38);
      shake = Math.min(1, vn / 16);
      spawnSparks(pos.x + n.x * 1.6, 0.55, pos.y + n.y * 1.6, Math.min(46, 8 + vn * 3));
      if (vn > 7.5) { loseChain('WALL HIT'); audio.crash(); }
      else if (vn > 3) audio.crash();
    } else if (speed > 14) {
      spawnSparks(pos.x + n.x * 1.6, 0.5, pos.y + n.y * 1.6, 3); // scrape
    }
  }
  // gate pillar collisions
  for (const g of gates) for (const pillar of g.pillars) {
    const d = pos.distanceTo(pillar);
    if (d < 1.75 && d > 0.001) {
      const n = pos.clone().sub(pillar).divideScalar(d);
      const vn = vel.dot(n);
      pos.copy(pillar).addScaledVector(n, 1.75);
      if (vn < 0) {
        vel.addScaledVector(n, -vn * 1.3);
        shake = Math.min(1, -vn / 14);
        spawnSparks(pillar.x, 0.8, pillar.y, 26);
        if (-vn > 7) { loseChain('PILLAR HIT'); audio.crash(); }
      }
    }
  }
  // cones: knock them flying
  let conesDirty = false;
  for (const cone of cones) {
    if (!cone.flying) {
      const dx = cone.pos.x - pos.x, dz = cone.pos.z - pos.y;
      if (dx * dx + dz * dz < 2.6 && speed > 3) {
        cone.flying = true;
        cone.vel.set(vel.x * 0.75 + (Math.random() - .5) * 4, 4.5 + speed * 0.14, vel.y * 0.75 + (Math.random() - .5) * 4);
        cone.spin.set(Math.random() * 9 - 4.5, Math.random() * 6 - 3, Math.random() * 9 - 4.5);
        score += 25;
        conesDirty = true;
      }
    } else if (cone.pos.y > 0 || cone.vel.y > 0) {
      cone.vel.y -= 19 * dt;
      cone.pos.addScaledVector(cone.vel, dt);
      cone.rot.x += cone.spin.x * dt; cone.rot.y += cone.spin.y * dt; cone.rot.z += cone.spin.z * dt;
      if (cone.pos.y < 0) { cone.pos.y = 0; cone.vel.y *= -0.32; cone.vel.x *= 0.6; cone.vel.z *= 0.6; cone.spin.multiplyScalar(0.5); }
      conesDirty = true;
    }
  }
  if (conesDirty) syncCones();

  // drift state + scoring
  speedNow = vel.length(); vfNow = vf;
  driftAngle = speedNow > 2.5 ? Math.atan2(vr, vf) : 0;
  const wasDrifting = drifting;
  drifting = speedNow > 11 && Math.abs(driftAngle) > 0.24 && vf > 4;
  if (Math.abs(driftAngle) > 1.78 && speedNow > 11 && state === 'race') {
    loseChain('SPUN OUT');
    vel.multiplyScalar(0.32); yawRate *= 0.3; shake = Math.max(shake, 0.6);
    audio.crash();
  }
  if (state === 'race') {
    if (drifting) {
      driftSeconds += dt;
      mult = Math.min(5, 1 + Math.floor(driftSeconds / 2.4) + (Math.abs(driftAngle) > 0.85 ? 1 : 0));
      chain += speedNow * Math.abs(driftAngle) * 57.3 * 0.20 * mult * dt;
      nitro = Math.min(1, nitro + dt * 0.085);
      bankTimer = 0;
    } else if (chain > 0) {
      bankTimer += dt;
      if (bankTimer > 1.15 && Math.abs(driftAngle) < 0.16) { bankChain(); bankTimer = 0; }
    }
    // gates: crossing the next gate plane within its width
    const g = gates[nextGate];
    if (g) {
      const rel = pos.clone().sub(g.pos);
      const side = Math.sign(rel.dot(g.normal)) || g.prevSide;
      const lateral = Math.abs(rel.dot(new THREE.Vector2(g.normal.y, -g.normal.x)));
      if (side !== g.prevSide && lateral < 5.2 && speedNow > 5) {
        const wasDrift = drifting || wasDrifting;
        timer = Math.min(99, timer + 2);
        nitro = Math.min(1, nitro + 0.25);
        if (wasDrift) {
          const bonus = 800 * mult;
          chain += bonus;
          toast(`DRIFT GATE +${bonus.toLocaleString()} · +2s`);
        } else {
          score += 400;
          toast('GATE +400 · +2s');
        }
        audio.gate(wasDrift);
        const passed = nextGate;
        nextGate = (nextGate + 1) % gates.length;
        paintGates(nextGate, passed);
        setTimeout(() => paintGates(nextGate), 650);
      }
      g.prevSide = side;
    }
  }
  return wantNitro;
}

function spawnSparks(x: number, y: number, z: number, count: number) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2, sp = 2 + Math.random() * 7;
    sparks.spawn(x, y, z, Math.cos(a) * sp, 1.5 + Math.random() * 4, Math.sin(a) * sp,
      0.35 + Math.random() * 0.5, 0.55, 0, 0.95, 1.0, 0.62, 0.18);
  }
}

// ============================ load assets ============================
async function init() {
  const base = import.meta.env.BASE_URL || './';
  const [carRes, lodRes, arenaRes] = await Promise.allSettled([
    loadCar(`${base}models/drift_car.glb`),
    loadCar(`${base}models/drift_car_lod.glb`),
    loadArena(`${base}models/drift_arena.glb`),
  ]);
  car = carRes.status === 'fulfilled' ? carRes.value : fallbackCar(PAINTS[paintIdx]);
  if (carRes.status === 'rejected') console.warn('[DriftKings] GLB car failed, procedural fallback', carRes.reason);
  carLod = lodRes.status === 'fulfilled' ? lodRes.value : null;
  scene.add(car.group);
  if (carLod) scene.add(carLod.group);
  for (const rig of [car, carLod]) {
    if (!rig) continue;
    for (const flame of flames) {
      const f = flame.clone(); f.visible = false;
      rig.tilt.add(f);
    }
    // headlight spotlights + taillight glow ride with the car
    for (const side of [1, -1]) {
      const spot = new THREE.SpotLight(0xcfeaff, 320, 78, 0.44, 0.55, 1.55);
      spot.position.set(2.5, 0.78, side * 0.57);
      spot.target.position.set(20, 0, side * 1.4);
      rig.tilt.add(spot, spot.target);
    }
    const tail = new THREE.PointLight(0xff2038, 9, 11, 1.8);
    tail.position.set(-2.8, 0.9, 0); rig.tilt.add(tail);
  }
  let blenderGate: THREE.Group | null = null;
  if (arenaRes.status === 'fulfilled') {
    const arena = arenaRes.value;
    arenaTris = arena.tris;
    const north = new THREE.Group();
    north.add(arena.stand, arena.flood, arena.sky);
    north.position.z = -30;
    scene.add(north);
    // south clone (shared geometry/materials)
    const south = north.clone(true);
    south.rotation.y = Math.PI;
    south.position.z = 30;
    scene.add(south);
    arena.props.position.z = 96; // barrier row + cones in front of south stand
    scene.add(arena.props);
    blenderGate = arena.gate;
  } else {
    console.warn('[DriftKings] arena GLB failed, runtime arena only', arenaRes.reason);
  }
  placeGates(blenderGate);
  paintGates(0);
  setPaint(paintIdx);
  applyTier();
  console.info(`[DriftKings] hero car triangles: ${car.tris.toLocaleString()}` +
    (carLod ? ` · LOD: ${carLod.tris.toLocaleString()}` : '') +
    ` · arena set piece: ${arenaTris.toLocaleString()}`);
  $('loading').style.display = 'none';
  updateBestLabel();
  if (shotMode) startRun(); else { state = 'menu'; snapMenuCamera(); }
  animate();
}

// ============================ main loop ============================
let lastT = performance.now();
let fpsEMA = 60, adaptTimer = 0, adaptCooldown = 0;
let camHeading = heading;
const camPos = new THREE.Vector3(9, 3, 9), camTarget = new THREE.Vector3();
const rearL = new THREE.Vector3(), rearR = new THREE.Vector3(), slideDir = new THREE.Vector3();
let smokeAcc = 0;

function syncCarVisual(dt: number, input: Input, wantNitro: boolean) {
  for (const rig of [car, carLod]) {
    if (!rig || !rig.group.visible) continue;
    rig.group.position.set(pos.x, 0, pos.y);
    rig.group.rotation.y = heading - Math.PI / 2; // model front +X -> heading
    // body lean: roll into drift, pitch on throttle/brake
    const roll = THREE.MathUtils.clamp(-driftAngle * 0.10 - steer * speedNow * 0.0011, -0.09, 0.09);
    rig.tilt.rotation.x = THREE.MathUtils.lerp(rig.tilt.rotation.x, roll, Math.min(1, dt * 6));
    const pitch = (input.gas ? 0.014 : 0) + (input.brake ? -0.02 : 0) + (wantNitro ? 0.02 : 0);
    rig.tilt.rotation.z = THREE.MathUtils.lerp(rig.tilt.rotation.z, pitch, Math.min(1, dt * 5));
    rig.tilt.position.y = Math.sin(elapsed * 23) * 0.004 * Math.min(1, speedNow / 30);
    for (const w of rig.wheels) w.rotation.z -= (vfNow * dt) / 0.40;
    for (const p of rig.frontWheels) p.rotation.y = steer * 0.5;
    rig.setBrake(input.brake || input.hand);
    rig.tilt.traverse(o => {
      if (o instanceof THREE.Mesh && o.geometry.type === 'ConeGeometry' && o.material === flameMat) {
        o.visible = wantNitro;
        if (wantNitro) o.scale.set(1, 0.8 + Math.random() * 0.7, 1);
      }
    });
  }
}

function animate() {
  requestAnimationFrame(animate);
  renderer.info.reset();
  const nowT = performance.now();
  const rawDt = (nowT - lastT) / 1000;
  const dt = Math.min(rawDt, 0.05);
  lastT = nowT;
  elapsed += dt;
  const input = readInput();
  let wantNitro = false;

  if (state === 'count') {
    countT -= dt;
    const label = countT > 0.6 ? String(Math.ceil(countT - 0.6)) : 'GO!';
    const el = $('countdown');
    if (el.textContent !== label) { el.textContent = label; audio.beep(label === 'GO!'); }
    if (countT <= 0) { state = 'race'; el.classList.add('hidden'); toast('DRIFT!'); }
  }
  if (state === 'race') {
    // shot mode fast-forwards fixed-step physics (headless QA renders at
    // a few fps under SwiftShader; the slide still has to develop)
    const steps = shotMode ? 10 : 1;
    const stepDt = shotMode ? 1 / 60 : dt;
    for (let i = 0; i < steps && state === 'race'; i++) {
      raceTime += stepDt;
      timer -= stepDt;
      if (timer <= 0) { timer = 0; gameOver(); break; }
      const stepInput = shotMode ? readInput() : input;
      // 2 physics substeps for stable slides at speed
      wantNitro = physics(stepDt / 2, stepInput) || wantNitro;
      wantNitro = physics(stepDt / 2, stepInput) || wantNitro;
    }
  } else if (state === 'over' || state === 'menu') {
    vel.multiplyScalar(Math.exp(-dt * 1.4));
    pos.addScaledVector(vel, dt);
    speedNow = vel.length(); vfNow = speedNow;
    drifting = false; driftAngle *= Math.exp(-dt * 3);
  }

  syncCarVisual(dt, input, wantNitro);

  // tyre smoke + skid marks from rear wheels
  const slidingHard = (drifting || (input.hand && speedNow > 9)) && state === 'race';
  fwd.set(Math.sin(heading), Math.cos(heading));
  rightV.set(-fwd.y, fwd.x);
  rearL.set(pos.x - fwd.x * 1.55 - rightV.x * 0.88, 0.18, pos.y - fwd.y * 1.55 - rightV.y * 0.88);
  rearR.set(pos.x - fwd.x * 1.55 + rightV.x * 0.88, 0.18, pos.y - fwd.y * 1.55 + rightV.y * 0.88);
  if (slidingHard) {
    slideDir.set(vel.x, 0, vel.y).normalize();
    skids.lay(rearL, rearR, slideDir);
    smokeAcc += dt * (46 + speedNow * 2.2);
    while (smokeAcc > 1) {
      smokeAcc -= 1;
      const src = Math.random() < 0.5 ? rearL : rearR;
      const grey = 0.62 + Math.random() * 0.25;
      smoke.spawn(
        src.x + (Math.random() - .5) * 0.4, 0.22, src.z + (Math.random() - .5) * 0.4,
        -vel.x * 0.16 + (Math.random() - .5) * 1.6, 1.1 + Math.random() * 1.7,
        -vel.y * 0.16 + (Math.random() - .5) * 1.6,
        1.1 + Math.random() * 1.1, 1.5 + Math.random(), 2.6, 0.30,
        grey, grey, grey * 1.04);
    }
  } else skids.lift();
  smoke.update(dt); sparks.update(dt); skids.update(dt);
  if (rain.points.visible) rain.update(dt, pos.x, pos.y);

  // shadow light + glow follow the action
  moonLight.position.set(pos.x - 46, 74, pos.y - 34);
  moonLight.target.position.set(pos.x, 0, pos.y);

  // camera
  shake = Math.max(0, shake - dt * 2.6);
  const shX = (Math.random() - .5) * shake * 0.45, shY = (Math.random() - .5) * shake * 0.3;
  if (state === 'menu' || state === 'over') {
    menuAngle += dt * 0.22;
    camPos.set(pos.x + Math.sin(menuAngle) * 9.2, 2.6 + Math.sin(elapsed * 0.5) * 0.5, pos.y + Math.cos(menuAngle) * 9.2);
    camera.position.lerp(camPos, Math.min(1, dt * 3));
    if (state === 'menu') {
      // offset the look target so the car sits left of the menu card
      const rx = Math.cos(menuAngle), rz = -Math.sin(menuAngle);
      camera.lookAt(pos.x + rx * 6.2, 0.8, pos.y + rz * 6.2);
    } else camera.lookAt(pos.x, 0.8, pos.y);
    camera.fov = THREE.MathUtils.lerp(camera.fov, 54, dt * 3);
  } else {
    // chase heading lags the car so the slide reads on screen
    let dh = heading - camHeading;
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    camHeading += dh * Math.min(1, dt * 3.4);
    const cf = new THREE.Vector2(Math.sin(camHeading), Math.cos(camHeading));
    const modes: [number, number][] = [[10.6, 3.5], [6.4, 1.75], [7, 40]];
    const [dist, height] = modes[camMode];
    camPos.set(pos.x - cf.x * dist, height, pos.y - cf.y * dist);
    camera.position.lerp(camPos, Math.min(1, dt * (camMode === 2 ? 5 : 7)));
    camera.position.x += shX; camera.position.y += shY;
    camTarget.set(pos.x + cf.x * 7, 1.0, pos.y + cf.y * 7);
    if (camMode === 2) camTarget.set(pos.x, 0, pos.y);
    camera.lookAt(camTarget);
    const targetFov = 62 + Math.min(1, speedNow / 58) * 13 + (wantNitro ? 6 : 0);
    camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, dt * 3.2);
  }
  camera.updateProjectionMatrix();
  gradePass.uniforms.uTime.value = elapsed;
  gradePass.uniforms.uSpeed.value = state === 'race'
    ? THREE.MathUtils.clamp((speedNow - 26) / 38, 0, 1) : 0;

  // audio
  const rpm01 = THREE.MathUtils.clamp(Math.abs(vfNow) / 52 + (input.gas ? 0.16 : 0), 0, 1);
  audio.update(rpm01, drifting ? Math.min(1, Math.abs(driftAngle) * 1.5) : 0,
    wantNitro, state === 'race' || state === 'count', elapsed);

  // HUD
  if (state === 'race' || state === 'pause' || state === 'count') {
    $('score').textContent = Math.floor(score).toLocaleString();
    $('chain').textContent = Math.floor(chain).toLocaleString();
    $('mult').textContent = '×' + mult;
    const tEl = $('timer');
    tEl.textContent = String(Math.ceil(timer));
    tEl.classList.toggle('low', timer <= 10);
    $('speed').textContent = String(Math.round(speedNow * 3.6));
    $('drift-angle').textContent = `${Math.round(Math.abs(driftAngle) * 57.3)}°`;
    ($('nitro') as HTMLElement).style.width = (nitro * 100).toFixed(1) + '%';
    const g = gates[nextGate];
    if (g) {
      const to = g.pos.clone().sub(pos);
      const ang = Math.atan2(to.x * rightV.x + to.y * rightV.y, to.x * fwd.x + to.y * fwd.y);
      ($('gate-arrow') as HTMLElement).style.transform = `rotate(${(ang * 57.3).toFixed(0)}deg)`;
    }
  }

  // adaptive quality — target 60fps (manual selection locks it)
  if (rawDt > 0) { const a = 1 - Math.exp(-rawDt / 0.8); fpsEMA = fpsEMA * (1 - a) + (1 / rawDt) * a; }
  adaptTimer += dt; adaptCooldown = Math.max(0, adaptCooldown - dt);
  if (autoQuality && !shotMode && adaptTimer > 1.6 && adaptCooldown <= 0 && state !== 'loading') {
    adaptTimer = 0;
    if (fpsEMA < 46 && tierIdx < 3) { tierIdx++; applyTier(); adaptCooldown = 2.5; }
    else if (fpsEMA > 58.5 && tierIdx > 0) { tierIdx--; applyTier(); adaptCooldown = 4; }
  }
  $('fps').textContent = `${Math.round(fpsEMA)} · ${TIERS[tierIdx].name}${autoQuality ? ' AUTO' : ''}`;

  composer.render();
}

applySize();
makeReflector(TIERS[tierIdx].refl);
void init();
(window as unknown as { __dk: object }).__dk = {
  renderer, scene, camera,
  getState: () => ({
    state, score: Math.round(score), chain: Math.round(chain), mult,
    timer: Math.round(timer * 10) / 10, speedKmh: Math.round(speedNow * 3.6),
    driftDeg: Math.round(Math.abs(driftAngle) * 57.3), drifting,
    carTris: car?.tris, lodTris: carLod?.tris, arenaTris,
    tier: TIERS[tierIdx].name, fps: Math.round(fpsEMA),
    drawCalls: renderer.info.render.calls, trisRendered: renderer.info.render.triangles,
  }),
};
