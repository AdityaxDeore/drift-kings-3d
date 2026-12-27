// Procedural canvas textures (no image downloads): paint flake, asphalt
// albedo/roughness/normal, soft contact shadow, studio floor fade.
import * as THREE from 'three';

type Draw = (x: CanvasRenderingContext2D, s: number) => void;

export function rng(seed: number) {
  return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
}

export function canvasTexture(size: number, draw: Draw, opts: { srgb?: boolean; repeat?: number; aniso?: number } = {}) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (opts.srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (opts.repeat) t.repeat.set(opts.repeat, opts.repeat);
  t.anisotropy = opts.aniso ?? 4;
  return t;
}

/** Height canvas -> tangent-space normal map. */
export function normalFromHeight(src: HTMLCanvasElement, strength: number) {
  const s = src.width, g = src.getContext('2d')!.getImageData(0, 0, s, s).data;
  const out = document.createElement('canvas'); out.width = out.height = s;
  const ctx = out.getContext('2d')!, img = ctx.createImageData(s, s), d = img.data;
  const hgt = (x: number, y: number) => g[(((y + s) % s) * s + ((x + s) % s)) * 4] / 255;
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const dx = (hgt(x + 1, y) - hgt(x - 1, y)) * strength, dy = (hgt(x, y + 1) - hgt(x, y - 1)) * strength;
    const l = Math.hypot(dx, dy, 1), i = (y * s + x) * 4;
    d[i] = (-dx / l * 0.5 + 0.5) * 255; d[i + 1] = (dy / l * 0.5 + 0.5) * 255; d[i + 2] = (1 / l * 0.5 + 0.5) * 255; d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(out);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

let flake: THREE.Texture | null = null;
/** Metallic flake roughness variation for car paint. */
export function flakeTexture() {
  if (flake) return flake;
  const r = rng(7);
  flake = canvasTexture(256, (x, s) => {
    x.fillStyle = '#7a7a7a'; x.fillRect(0, 0, s, s);
    for (let i = 0; i < 14000; i++) {
      const g = 70 + r() * 110 | 0; x.fillStyle = `rgb(${g},${g},${g})`;
      x.fillRect(r() * s, r() * s, 1, 1);
    }
  }, { repeat: 14 });
  return flake;
}

export interface AsphaltSet { map: THREE.Texture; roughnessMap: THREE.Texture; normalMap: THREE.Texture }
/** Tileable asphalt: aggregate speckle, tar patches, fine normal relief. */
export function asphaltTextures(repeat: number, aniso: number): AsphaltSet {
  const s = 512, r = rng(11);
  const h = document.createElement('canvas'); h.width = h.height = s;
  const hx = h.getContext('2d')!;
  hx.fillStyle = '#808080'; hx.fillRect(0, 0, s, s);
  for (let i = 0; i < 26000; i++) {
    const g = 60 + r() * 150 | 0, z = 0.6 + r() * 2.2;
    hx.fillStyle = `rgb(${g},${g},${g})`;
    hx.beginPath(); hx.arc(r() * s, r() * s, z * 0.5, 0, Math.PI * 2); hx.fill();
  }
  const albedo = canvasTexture(s, (x) => {
    x.fillStyle = '#3d3c3b'; x.fillRect(0, 0, s, s);
    for (let i = 0; i < 70; i++) { // tar / wear patches
      const cx = r() * s, cy = r() * s, rad = 20 + r() * 90;
      const gr = x.createRadialGradient(cx, cy, 0, cx, cy, rad);
      const dark = r() > 0.5;
      gr.addColorStop(0, dark ? 'rgba(18,18,20,0.35)' : 'rgba(95,95,98,0.18)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = gr; x.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
    }
    x.globalAlpha = 0.55; x.drawImage(h, 0, 0); x.globalAlpha = 1;
    x.globalCompositeOperation = 'multiply'; x.fillStyle = '#7c7d80'; x.fillRect(0, 0, s, s);
  }, { srgb: true, repeat, aniso });
  const rough = canvasTexture(s, (x) => {
    x.fillStyle = '#d8d8d8'; x.fillRect(0, 0, s, s);
    x.globalAlpha = 0.35; x.drawImage(h, 0, 0);
  }, { repeat, aniso });
  const normalMap = normalFromHeight(h, 2.2);
  normalMap.repeat.set(repeat, repeat); normalMap.anisotropy = aniso;
  return { map: albedo, roughnessMap: rough, normalMap };
}

let blob: THREE.Texture | null = null;
/** Soft rectangular-ish contact shadow (white alpha). */
export function contactShadowTexture() {
  if (blob) return blob;
  blob = canvasTexture(128, (x, s) => {
    const g = x.createRadialGradient(s / 2, s / 2, s * 0.1, s / 2, s / 2, s / 2);
    g.addColorStop(0, 'rgba(0,0,0,0.9)'); g.addColorStop(0.55, 'rgba(0,0,0,0.55)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(0, 0, s, s);
  });
  blob.wrapS = blob.wrapT = THREE.ClampToEdgeWrapping;
  return blob;
}

/** Radial alpha fade for the studio floor edge. */
export function radialFade(inner = 0.35) {
  return canvasTexture(256, (x, s) => {
    const g = x.createRadialGradient(s / 2, s / 2, s * inner * 0.5, s / 2, s / 2, s / 2);
    g.addColorStop(0, '#fff'); g.addColorStop(1, '#000');
    x.fillStyle = g; x.fillRect(0, 0, s, s);
  });
}
