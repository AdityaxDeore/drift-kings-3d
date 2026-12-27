// Drift Kings v2 — entry. Boots the render core, garage and drive stages,
// routes input, runs the frame loop, exposes window.__dk for headless QA.
import './style.css';
import type * as THREE from 'three';
import { CARS } from './assets/catalog';
import { loadCar, type CarModel, type Finish } from './assets/carModel';
import type { CamMode } from './camera/driveCamera';
import type { TierName } from './core/quality';
import { RenderCore } from './core/renderer';
import { DriveStage } from './drive/driveStage';
import { GarageStage } from './garage/garageStage';
import { Input } from './input/input';
import { GarageUI } from './ui/garageUI';
import { Hud } from './ui/hud';
import { AudioEngine } from './audio/audio';
import { Overlays } from './ui/overlays';
import { board, submit } from './game/leaderboard';
import type { BiomeId } from './world/world';

const canvas = document.getElementById('c') as HTMLCanvasElement;
const core = new RenderCore(canvas);
const input = new Input(document.getElementById('touch')!);
const hud = new Hud();
const garage = new GarageStage(canvas);
const audio = new AudioEngine();
const drive = new DriveStage(core, input, hud, audio);
garage.bakeEnv(core.pmrem, core.tier.envSize);

type Mode = 'boot' | 'garage' | 'drive';
let mode: Mode = 'boot';
let index = Math.min(CARS.length - 1, Math.max(0, +(localStorage.getItem('dk.car') ?? 0) || 0));
const params = new URLSearchParams(location.search);
if (params.has('car')) index = Math.max(0, CARS.findIndex(c => c.id === params.get('car')));
let current: CarModel | null = null;
const WORLD_NAME: Record<BiomeId, string> = { arena: 'Harbor drift arena', autumn: 'Amber valley' };
let biome: BiomeId = (params.get('world') ?? localStorage.getItem('dk.world')) === 'autumn' ? 'autumn' : 'arena';
let selectToken = 0;

const paintOf = (id: string): { hex: string; finish: Finish } => {
  try { const v = JSON.parse(localStorage.getItem(`dk.paint.${id}`) ?? ''); if (v.hex) return v; } catch { /* default */ }
  return { hex: CARS.find(c => c.id === id)!.swatches[0], finish: 'metallic' };
};

const ui = new GarageUI({
  select: i => select(i),
  paint: (hex, finish) => {
    const spec = CARS[index];
    localStorage.setItem(`dk.paint.${spec.id}`, JSON.stringify({ hex, finish }));
    current?.setPaint(hex, finish);
  },
  drive: () => startDrive(),
  quality: (t: TierName) => core.setTier(t),
  world: id => { biome = id; localStorage.setItem('dk.world', id); ui.setWorld(id); },
});
ui.setWorld(biome);

const overlays = new Overlays(a => {
  if (a === 'resume') setPaused(false);
  else if (a === 'restart') { setPaused(false); overlays.showResults(false); drive.restart(); }
  else if (a === 'camera') { hud.toast(drive.nextCam()); syncPause(); }
  else if (a === 'quality') { core.cycleTier(); syncPause(); }
  else if (a === 'sound') { audio.setMuted(!audio.muted); syncPause(); }
  else if (a === 'garage') { setPaused(false); toGarage(); }
}, a => {
  overlays.showResults(false);
  if (a === 'retry') { input.enabled = true; drive.restart(); } else toGarage();
});
const syncPause = () => overlays.setPauseValues({ cam: drive.cam.label, q: core.tier.name, snd: audio.muted ? 'Off' : 'On' });
function setPaused(p: boolean) {
  if (mode !== 'drive' || overlays.showingResults) return;
  drive.paused = p;
  overlays.showPause(p, WORLD_NAME[biome], { cam: drive.cam.label, q: core.tier.name, snd: audio.muted ? 'Off' : 'On' });
  audio.setActive(!p);
}
drive.onFinish = s => {
  const car = current?.spec.name ?? '';
  const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const rank = submit(biome, { score: Math.round(s.score), car, chain: s.stats.bestChain, date });
  input.enabled = false;
  setTimeout(() => {
    if (mode !== 'drive') return;
    overlays.showResults(true, { world: WORLD_NAME[biome], s, rank, board: board(biome), car });
  }, 900);
};

core.onTier(t => {
  garage.applyTier(t);
  drive.applyTier(t);
  ui.setQuality(t.name);
});

async function select(i: number) {
  index = i;
  localStorage.setItem('dk.car', String(i));
  const spec = CARS[i];
  const paint = paintOf(spec.id);
  ui.setCar(i, paint.hex, paint.finish);
  const token = ++selectToken;
  ui.setLoading(true, 0);
  try {
    const model = await loadCar(spec, f => { if (token === selectToken) ui.setLoading(true, f); setBoot(f); });
    if (token !== selectToken) return;
    model.setPaint(paint.hex, paint.finish);
    current = model;
    garage.setCar(model, mode === 'garage');
    ui.setLoading(false);
    // warm the neighbours in the background
    for (const d of [1, -1]) loadCar(CARS[(i + d + CARS.length) % CARS.length]).catch(() => {});
  } catch (e) {
    console.warn('car load failed', spec.id, e);
    ui.setLoading(false);
  }
}

const nextFrame = () => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r())));
let starting = false;
async function startDrive() {
  if (!current || mode !== 'garage' || starting) return;
  starting = true;
  audio.unlock();
  if (drive.biome !== biome) {
    overlays.showBuilding(true, WORLD_NAME[biome]);
    await nextFrame();
    try { drive.setWorld(biome); } catch (e) { console.error('world build failed', e); }
    overlays.showBuilding(false);
  }
  starting = false;
  garage.release();
  garage.active = false;
  drive.enter(current);
  ui.show(false); hud.show(true);
  input.enabled = true;
  mode = 'drive';
  core.setView(drive.scene, drive.cam.camera);
  hud.toast(`${current.spec.name} · ${drive.cam.label}`);
}

function toGarage() {
  if (mode !== 'drive') return;
  overlays.showPause(false); overlays.showResults(false); drive.paused = false;
  const car = drive.exit();
  input.enabled = false;
  hud.show(false); ui.show(true);
  mode = 'garage';
  garage.active = true;
  if (car) garage.setCar(car, false);
  core.setView(garage.scene, garage.camera);
}

input.on('camera', () => hud.toast(drive.nextCam()));
input.on('reset', () => drive.resetCar());
input.on('garage', toGarage);
input.on('pause', () => setPaused(!drive.paused));
input.on('mute', () => { audio.setMuted(!audio.muted); hud.toast(audio.muted ? 'Sound off' : 'Sound on'); });
addEventListener('keydown', e => {
  if (mode === 'drive' && overlays.showingResults && e.code === 'Enter') { overlays.showResults(false); input.enabled = true; drive.restart(); }
}, { capture: true });
addEventListener('pointerdown', () => audio.unlock(), { once: true });
addEventListener('keydown', () => audio.unlock(), { once: true });
document.getElementById('h-pause')!.addEventListener('click', () => setPaused(true));
input.on('quality', () => { core.cycleTier(); hud.toast(`Quality ${core.tier.name}`); });
document.getElementById('h-cam')!.addEventListener('click', () => hud.toast(drive.nextCam()));

// boot screen
const bootBar = document.getElementById('boot-bar')!;
function setBoot(f: number) { if (mode === 'boot') bootBar.style.transform = `scaleX(${0.1 + f * 0.9})`; }

core.setView(garage.scene, garage.camera);
select(index).then(() => {
  document.getElementById('boot')!.classList.add('done');
  mode = 'garage';
  garage.active = true;
  ui.show(true);
  if (params.has('drive')) startDrive().then(() => { if (params.get('cam')) drive.setCam(params.get('cam') as CamMode); });
});

// frame loop
let last = performance.now();
function frame(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  input.update(dt);
  if (mode === 'drive') drive.step(dt);
  else garage.update(dt);
  core.render(dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// headless QA / debugging hooks
declare global { interface Window { __dk: unknown } }
window.__dk = {
  getState: () => {
    const ph = drive.physics;
    const info = core.renderer.info;
    return {
      mode, car: CARS[index].id, loaded: !!current, tier: core.tier.name, scale: core.scale, fps: core.fps,
      calls: info.render.calls, tris: info.render.triangles, carTris: current?.tris, carCalls: current?.drawCalls,
      kmh: ph ? Math.round(ph.kmh) : 0, driftDeg: ph ? Math.round(Math.abs(ph.driftAngle) * 57.3) : 0,
      gear: ph?.gear, cam: drive.cam.mode, world: drive.biome,
      surface: ph && drive.world ? drive.world.surfaceAt(ph.x, ph.z).name : null,
      run: drive.session?.state, time: drive.session ? Math.round(drive.session.time * 10) / 10 : 0,
      score: drive.session ? Math.round(drive.session.score) : 0, chain: drive.session ? Math.round(drive.session.chain) : 0,
      rivals: drive.rivals?.list.length ?? 0, smashed: drive.props?.smashed ?? 0,
      results: overlays.showingResults, paused: drive.paused,
    };
  },
  select: (i: number) => select(i),
  drive: () => startDrive(),
  garage: () => toGarage(),
  cam: (m: CamMode) => drive.setCam(m),
  paint: (hex: string, finish: Finish) => current?.setPaint(hex, finish),
  demo: (on: boolean) => { drive.demo = on; },
  world: (id: BiomeId) => { biome = id; ui.setWorld(id); },
  pause: (p: boolean) => setPaused(p),
  time: (t: number) => { if (drive.session) drive.session.time = t; },
  /** Triangle estimate per top-level drive-scene node (instancing-aware). */
  breakdown: (top = 15) => {
    const rows: { path: string; tris: number; shadow: boolean }[] = [];
    drive.scene.traverseVisible(m => {
      const mesh = m as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry) return;
      const g = mesh.geometry, n = g.index ? g.index.count : g.attributes.position?.count ?? 0;
      const inst = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : (g as THREE.InstancedBufferGeometry).instanceCount ?? 1;
      let path = '', p: THREE.Object3D | null = mesh;
      for (let k = 0; p && k < 3; k++, p = p.parent) path = `${p.name || p.type}/${path}`;
      path += ` ${mesh.geometry.type}:${(mesh.material as THREE.Material).type}${(mesh as THREE.InstancedMesh).isInstancedMesh ? ':inst' : ''}`;
      rows.push({ path, tris: Math.round((n / 3) * (Number.isFinite(inst) ? inst : 1)), shadow: mesh.castShadow });
    });
    rows.sort((a, b) => b.tris - a.tris);
    return { total: rows.reduce((s, r) => s + r.tris, 0), top: rows.slice(0, top) };
  },
  /** Run the drive sim for `sec` seconds at a fixed step without rendering —
   *  lets headless QA (SwiftShader, < 1 fps) reach the race and a drift. */
  advance: (sec: number, dt = 1 / 30) => {
    if (mode !== 'drive') return;
    for (let i = Math.round(sec / dt); i > 0; i--) { input.update(dt); drive.step(dt); }
  },
  teleport: (sFrac: number) => {
    const w = drive.world, ph = drive.physics; if (!w || !ph) return;
    const i = w.route.idx(w.route.length * sFrac); ph.reset(w.route.x[i], w.route.z[i], w.route.heading(i)); drive.cam.snap();
  },
};
