// Procedural world textures (canvas, no downloads): terrain detail set for
// the autumn biome, concrete, city facades, wood, stripes and soft particle
// sprites. Every generator is cached so worlds can be rebuilt cheaply.
import * as THREE from 'three';
import { canvasTexture, normalFromHeight, rng } from './textures';

const cache = new Map<string, THREE.Texture>();
function cached<T extends THREE.Texture>(key: string, make: () => T): T {
  let t = cache.get(key) as T | undefined;
  if (!t) { t = make(); cache.set(key, t); }
  return t;
}

/** Speckle + blotch generator used by the terrain detail maps. */
function speckle(x: CanvasRenderingContext2D, s: number, seed: number, base: string, blotches: string[], specks: string[], n: number, size: [number, number]) {
  const r = rng(seed);
  x.fillStyle = base; x.fillRect(0, 0, s, s);
  for (let i = 0; i < 60; i++) {
    const cx = r() * s, cy = r() * s, rad = s * (0.05 + r() * 0.18);
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, rad);
    g.addColorStop(0, blotches[i % blotches.length]); g.addColorStop(1, 'rgba(0,0,0,0)');
    for (const ox of [-s, 0, s]) for (const oy of [-s, 0, s]) { x.save(); x.translate(ox, oy); x.fillStyle = g; x.fillRect(cx - rad, cy - rad, rad * 2, rad * 2); x.restore(); }
  }
  for (let i = 0; i < n; i++) {
    x.fillStyle = specks[(r() * specks.length) | 0];
    const w = size[0] + r() * (size[1] - size[0]);
    x.fillRect(r() * s, r() * s, w, w * (0.6 + r() * 0.8));
  }
}

/** Terrain detail textures, all sRGB, tile ~ every 4-8 m. */
export type TerrainSet = Record<'grass' | 'dirt' | 'litter' | 'rock' | 'sand' | 'field', THREE.Texture>;
let terrain: TerrainSet | null = null;
export function terrainSet(aniso: number): TerrainSet {
  if (terrain) return terrain;
  {
    const mk = (_seed: number, f: (x: CanvasRenderingContext2D, s: number) => void) => canvasTexture(512, f, { srgb: true, aniso });
    const grass = mk(1, (x, s) => {
      speckle(x, s, 21, '#a98a3e', ['rgba(196,160,72,0.55)', 'rgba(120,98,40,0.5)', 'rgba(150,128,58,0.5)'], ['#c9a752', '#8a6e2c', '#b89a4a', '#6f6a30', '#d8be6a'], 26000, [1, 3]);
      // blade strokes
      const r = rng(5);
      for (let i = 0; i < 5000; i++) {
        const px = r() * s, py = r() * s, l = 3 + r() * 7;
        x.strokeStyle = r() > 0.5 ? 'rgba(222,196,110,0.35)' : 'rgba(96,80,34,0.35)';
        x.lineWidth = 1; x.beginPath(); x.moveTo(px, py); x.lineTo(px + (r() - 0.5) * 3, py - l); x.stroke();
      }
    });
    const dirt = mk(2, (x, s) => {
      speckle(x, s, 33, '#8a6a4a', ['rgba(110,82,56,0.6)', 'rgba(156,122,88,0.5)', 'rgba(96,70,46,0.5)'], ['#5e4632', '#a88660', '#c0a07a', '#6e5a48', '#3f3226'], 30000, [1, 3.5]);
      const r = rng(9);
      for (let i = 0; i < 900; i++) { // pebbles
        const px = r() * s, py = r() * s, rad = 1 + r() * 3.2;
        x.fillStyle = `rgba(${150 + r() * 60 | 0},${130 + r() * 50 | 0},${110 + r() * 40 | 0},0.9)`;
        x.beginPath(); x.ellipse(px, py, rad, rad * (0.6 + r() * 0.4), r() * 3, 0, 7); x.fill();
        x.fillStyle = 'rgba(40,30,20,0.35)'; x.beginPath(); x.ellipse(px + 0.8, py + 0.9, rad, rad * 0.5, 0, 0, 7); x.fill();
      }
    });
    const litter = mk(3, (x, s) => {
      speckle(x, s, 44, '#6e4a2a', ['rgba(150,70,30,0.5)', 'rgba(90,60,30,0.6)', 'rgba(180,120,40,0.4)'], ['#b4561e', '#d08a2a', '#7a3a1a', '#e0b040', '#5a3a20'], 6000, [2, 5]);
      const r = rng(13);
      for (let i = 0; i < 1600; i++) { // fallen leaves
        const px = r() * s, py = r() * s, l = 3 + r() * 5;
        x.save(); x.translate(px, py); x.rotate(r() * 6.3);
        x.fillStyle = ['#c4561c', '#e09a2c', '#a8341a', '#f0c048', '#8a5a2a'][(r() * 5) | 0];
        x.beginPath(); x.ellipse(0, 0, l, l * 0.45, 0, 0, 7); x.fill(); x.restore();
      }
    });
    const rock = mk(4, (x, s) => {
      speckle(x, s, 55, '#7d7a72', ['rgba(60,58,54,0.6)', 'rgba(140,136,126,0.5)', 'rgba(96,100,92,0.5)'], ['#5a5852', '#9a968c', '#b0aca0', '#4a4844', '#6c7466'], 22000, [1, 3]);
      const r = rng(17);
      x.strokeStyle = 'rgba(40,38,34,0.5)';
      for (let i = 0; i < 60; i++) { x.lineWidth = 1 + r() * 2; x.beginPath(); let px = r() * s, py = r() * s; x.moveTo(px, py); for (let k = 0; k < 5; k++) { px += (r() - 0.5) * 60; py += r() * 40; x.lineTo(px, py); } x.stroke(); }
    });
    const sand = mk(5, (x, s) => speckle(x, s, 66, '#c8b48c', ['rgba(220,204,170,0.5)', 'rgba(170,150,110,0.5)'], ['#e0d0aa', '#a89470', '#b8a684', '#8c7c60'], 30000, [0.8, 2]));
    const field = mk(6, (x, s) => { // ploughed / stubble rows
      speckle(x, s, 77, '#b0904a', ['rgba(200,170,90,0.5)', 'rgba(140,110,50,0.5)'], ['#d4b264', '#8e6e34', '#c4a258'], 12000, [1, 3]);
      for (let i = 0; i < 16; i++) { x.fillStyle = i % 2 ? 'rgba(120,90,46,0.35)' : 'rgba(230,200,120,0.25)'; x.fillRect(0, i * s / 16, s, s / 32); }
    });
    terrain = { grass, dirt, litter, rock, sand, field };
    return terrain;
  }
}

/** Board-formed concrete: albedo + bump. */
export function concreteTexture(aniso = 4) {
  return cached('concrete', () => canvasTexture(256, (x, s) => {
    speckle(x, s, 88, '#b9b6ae', ['rgba(150,146,138,0.4)', 'rgba(210,206,196,0.4)'], ['#a29e96', '#cfcbc2', '#8e8a84'], 9000, [0.6, 1.6]);
    x.fillStyle = 'rgba(80,76,70,0.18)'; for (let i = 0; i < 4; i++) x.fillRect(0, i * s / 4, s, 1.5);
  }, { srgb: true, aniso }));
}

/** Red/white (or any two colour) diagonal stripes. */
export function stripeTexture(c1: string, c2: string, bands = 4) {
  return cached(`stripe${c1}${c2}${bands}`, () => canvasTexture(128, (x, s) => {
    x.fillStyle = c1; x.fillRect(0, 0, s, s);
    x.fillStyle = c2;
    const w = s / bands;
    for (let i = -bands; i < bands * 2; i += 2) { x.beginPath(); x.moveTo(i * w, 0); x.lineTo(i * w + w, 0); x.lineTo(i * w + w + s, s); x.lineTo(i * w + s, s); x.fill(); }
  }, { srgb: true }));
}

/** Planked crate face. */
export function crateTexture() {
  return cached('crate', () => canvasTexture(128, (x, s) => {
    x.fillStyle = '#a2743f'; x.fillRect(0, 0, s, s);
    const r = rng(3);
    for (let i = 0; i < 5; i++) { x.fillStyle = i % 2 ? '#8e6232' : '#b08048'; x.fillRect(0, i * s / 5 + 1, s, s / 5 - 2); }
    for (let i = 0; i < 300; i++) { x.fillStyle = 'rgba(70,46,20,0.25)'; x.fillRect(r() * s, r() * s, 6 + r() * 14, 1); }
    x.strokeStyle = '#5c3c1a'; x.lineWidth = 9; x.strokeRect(4, 4, s - 8, s - 8);
    x.beginPath(); x.moveTo(8, 8); x.lineTo(s - 8, s - 8); x.stroke();
  }, { srgb: true }));
}

/** Hay bale end/side texture. */
export function hayTexture() {
  return cached('hay', () => canvasTexture(128, (x, s) => {
    x.fillStyle = '#d6b45e'; x.fillRect(0, 0, s, s);
    const r = rng(8);
    for (let i = 0; i < 2600; i++) { x.strokeStyle = ['#e8cc78', '#b89440', '#f0dc98', '#a48034'][(r() * 4) | 0]; x.lineWidth = 1; const px = r() * s, py = r() * s; x.beginPath(); x.moveTo(px, py); x.lineTo(px + (r() - 0.5) * 12, py + (r() - 0.5) * 4); x.stroke(); }
  }, { srgb: true }));
}

/** City facade: window grid with a few lit panes (emissive uses same map). */
export function facadeTexture(seed: number, tint: string) {
  return cached(`facade${seed}${tint}`, () => canvasTexture(256, (x, s) => {
    const r = rng(seed);
    x.fillStyle = tint; x.fillRect(0, 0, s, s);
    const cols = 8, rows = 16, cw = s / cols, rh = s / rows;
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const lit = r() > 0.82;
      x.fillStyle = lit ? `rgba(255,${210 + r() * 40 | 0},150,0.9)` : `rgba(${20 + r() * 30 | 0},${36 + r() * 30 | 0},${56 + r() * 30 | 0},0.92)`;
      x.fillRect(i * cw + cw * 0.16, j * rh + rh * 0.2, cw * 0.68, rh * 0.6);
    }
  }, { srgb: true }));
}

/** Soft round particle sprite (white, alpha falloff). */
export function softSprite() {
  return cached('soft', () => {
    const t = canvasTexture(128, (x, s) => {
      const r = rng(4);
      for (let i = 0; i < 14; i++) { // lumpy smoke puff from overlapping blobs
        const cx = s / 2 + (r() - 0.5) * s * 0.3, cy = s / 2 + (r() - 0.5) * s * 0.3, rad = s * (0.22 + r() * 0.16);
        const g = x.createRadialGradient(cx, cy, 0, cx, cy, rad);
        g.addColorStop(0, 'rgba(255,255,255,0.32)'); g.addColorStop(1, 'rgba(255,255,255,0)');
        x.fillStyle = g; x.fillRect(0, 0, s, s);
      }
    });
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  });
}

/** Hard spark streak sprite. */
export function sparkSprite() {
  return cached('spark', () => {
    const t = canvasTexture(64, (x, s) => {
      const g = x.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,220,140,0.8)'); g.addColorStop(1, 'rgba(255,120,20,0)');
      x.fillStyle = g; x.fillRect(0, 0, s, s);
    });
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  });
}

/** Tileable value-noise height canvas -> normal map (water ripples, rock). */
export function rippleNormal() {
  return cached('ripple', () => {
    const s = 256, c = document.createElement('canvas'); c.width = c.height = s;
    const x = c.getContext('2d')!, r = rng(99);
    x.fillStyle = '#808080'; x.fillRect(0, 0, s, s);
    for (let i = 0; i < 420; i++) {
      const cx = r() * s, cy = r() * s, rad = 6 + r() * 26;
      for (const ox of [-s, 0, s]) for (const oy of [-s, 0, s]) {
        const g = x.createRadialGradient(cx + ox, cy + oy, 0, cx + ox, cy + oy, rad);
        const v = r() > 0.5 ? 255 : 0;
        g.addColorStop(0, `rgba(${v},${v},${v},0.16)`); g.addColorStop(1, 'rgba(128,128,128,0)');
        x.fillStyle = g; x.fillRect(cx + ox - rad, cy + oy - rad, rad * 2, rad * 2);
      }
    }
    const t = normalFromHeight(c, 3);
    return t;
  });
}
