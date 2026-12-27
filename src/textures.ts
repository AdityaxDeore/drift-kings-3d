import * as THREE from 'three';

// Procedural canvas PBR textures — painted drift-arena asphalt (albedo /
// normal / roughness), building facades with emissive windows, neon signs,
// glow + smoke sprites, carbon weave. Keeps download tiny; the Blender
// pipeline (blender/build_assets.py) authors the geometry/materials.

function canvas(w: number, h: number) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  return [c, c.getContext('2d')!] as const;
}
function tex(c: HTMLCanvasElement, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
let seed = 13;
function rnd() { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }

export interface ArenaMaps { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap: THREE.Texture; }

/** 2048px top-down painted arena: wet asphalt, drift circles, clipping
 *  zones, start grid, centre logo. Mapped once over the arena disc. */
export function arenaMaps(): ArenaMaps {
  const S = 2048, C = S / 2;
  const [c, x] = canvas(S, S);
  x.fillStyle = '#14161d'; x.fillRect(0, 0, S, S);
  for (let i = 0; i < 90000; i++) {
    const g = 16 + rnd() * 58;
    x.fillStyle = `rgb(${g},${g + 2},${g + 9})`;
    x.fillRect(rnd() * S, rnd() * S, 1 + rnd() * 2.6, 1 + rnd() * 2.6);
  }
  for (let i = 0; i < 170; i++) { // puddle sheen patches
    const px = rnd() * S, py = rnd() * S, r = 40 + rnd() * 190;
    const gr = x.createRadialGradient(px, py, 0, px, py, r);
    gr.addColorStop(0, 'rgba(7,9,15,0.55)'); gr.addColorStop(1, 'rgba(7,9,15,0)');
    x.fillStyle = gr; x.beginPath(); x.arc(px, py, r, 0, 7); x.fill();
  }
  x.strokeStyle = 'rgba(0,0,0,0.5)'; x.lineWidth = 2; // cracks
  for (let i = 0; i < 40; i++) {
    x.beginPath(); let px = rnd() * S, py = rnd() * S; x.moveTo(px, py);
    for (let j = 0; j < 7; j++) { px += (rnd() - .5) * 130; py += (rnd() - .5) * 130; x.lineTo(px, py); }
    x.stroke();
  }
  // old rubber arcs (baked-in drift history)
  for (let i = 0; i < 46; i++) {
    const r = 180 + rnd() * 760, a0 = rnd() * Math.PI * 2, a1 = a0 + 0.5 + rnd() * 1.6;
    x.strokeStyle = `rgba(5,5,8,${0.16 + rnd() * 0.3})`;
    x.lineWidth = 7 + rnd() * 9;
    x.beginPath(); x.arc(C + (rnd() - .5) * 120, C + (rnd() - .5) * 120, r, a0, a1); x.stroke();
  }
  const ring = (r: number, color: string, w: number, dash: number[] = []) => {
    x.strokeStyle = color; x.lineWidth = w; x.setLineDash(dash);
    x.beginPath(); x.arc(C, C, r, 0, Math.PI * 2); x.stroke(); x.setLineDash([]);
  };
  // painted drift zones: concentric guide circles + coloured sectors
  ring(955, 'rgba(255,214,64,0.95)', 16);                    // outer boundary line
  ring(905, 'rgba(235,242,255,0.75)', 7, [46, 34]);
  ring(700, 'rgba(0,229,255,0.55)', 10);
  ring(470, 'rgba(255,45,149,0.55)', 10);
  ring(255, 'rgba(255,255,255,0.65)', 8, [30, 26]);
  for (let i = 0; i < 8; i++) { // clipping-point sectors
    const a0 = (i / 8) * Math.PI * 2 + 0.12;
    x.strokeStyle = i % 2 ? 'rgba(255,45,149,0.85)' : 'rgba(0,229,255,0.85)';
    x.lineWidth = 34;
    x.beginPath(); x.arc(C, C, 818, a0, a0 + 0.42); x.stroke();
  }
  // radial spokes + centre logo
  x.strokeStyle = 'rgba(235,242,255,0.28)'; x.lineWidth = 6;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    x.beginPath(); x.moveTo(C + Math.cos(a) * 270, C + Math.sin(a) * 270);
    x.lineTo(C + Math.cos(a) * 690, C + Math.sin(a) * 690); x.stroke();
  }
  x.fillStyle = 'rgba(10,10,18,0.72)';
  x.beginPath(); x.arc(C, C, 240, 0, Math.PI * 2); x.fill();
  ring(240, 'rgba(255,45,149,0.95)', 10);
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillStyle = '#ffffff'; x.font = '900 118px "Segoe UI", sans-serif';
  x.fillText('DRIFT', C, C - 62);
  x.fillStyle = '#ff2d95'; x.fillText('KINGS', C, C + 62);
  // start grid (south, canvas bottom = +Z world after plane rotation)
  for (let r = 0; r < 4; r++) for (let col = 0; col < 10; col++) {
    x.fillStyle = (r + col) % 2 ? '#e8eef7' : '#101218';
    x.fillRect(C - 80 + col * 16, S - 252 + r * 16, 16, 16);
  }
  // worn-paint speckle over markings
  x.fillStyle = 'rgba(20,22,28,0.5)';
  for (let i = 0; i < 9000; i++) x.fillRect(rnd() * S, rnd() * S, 3, 3);

  // normal map from noise height
  const [nc, nx] = canvas(512, 512);
  const img = nx.createImageData(512, 512);
  const hgt = new Float32Array(512 * 512);
  for (let i = 0; i < hgt.length; i++) hgt[i] = rnd();
  for (let j = 0; j < 512; j++) for (let i = 0; i < 512; i++) {
    const dx = hgt[j * 512 + ((i + 1) & 511)] - hgt[j * 512 + ((i + 511) & 511)];
    const dy = hgt[((j + 1) & 511) * 512 + i] - hgt[((j + 511) & 511) * 512 + i];
    const o = (j * 512 + i) * 4;
    img.data[o] = 128 - dx * 90; img.data[o + 1] = 128 - dy * 90; img.data[o + 2] = 255; img.data[o + 3] = 255;
  }
  nx.putImageData(img, 0, 0);
  const [rc, rx] = canvas(512, 512);
  rx.fillStyle = '#565656'; rx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 150; i++) {
    const px = rnd() * 512, py = rnd() * 512, r = 24 + rnd() * 120;
    const gr = rx.createRadialGradient(px, py, 0, px, py, r);
    gr.addColorStop(0, 'rgba(8,8,8,0.95)'); gr.addColorStop(1, 'rgba(8,8,8,0)');
    rx.fillStyle = gr; rx.beginPath(); rx.arc(px, py, r, 0, 7); rx.fill();
  }
  for (let i = 0; i < 9000; i++) { const g = 70 + rnd() * 90; rx.fillStyle = `rgb(${g},${g},${g})`; rx.fillRect(rnd() * 512, rnd() * 512, 2, 2); }
  const map = tex(c); map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
  const normalMap = tex(nc, false); normalMap.repeat.set(28, 28);
  const roughnessMap = tex(rc, false); roughnessMap.repeat.set(10, 10);
  return { map, normalMap, roughnessMap };
}

export interface FacadeMaps { map: THREE.Texture; emissiveMap: THREE.Texture; }
export function facadeMaps(hue: number): FacadeMaps {
  const W = 256, H = 512;
  const [c, x] = canvas(W, H);
  x.fillStyle = `hsl(${hue},18%,${7 + rnd() * 6}%)`; x.fillRect(0, 0, W, H);
  for (let i = 0; i < 5000; i++) { x.fillStyle = `rgba(255,255,255,${rnd() * .04})`; x.fillRect(rnd() * W, rnd() * H, 2, 2); }
  const [ec, ex] = canvas(W, H);
  ex.fillStyle = '#000'; ex.fillRect(0, 0, W, H);
  const cols = 14, rows = 36, cw = W / cols, ch = H / rows;
  for (let r = 0; r < rows; r++) for (let col = 0; col < cols; col++) {
    const px = col * cw + 4, py = r * ch + 4, w = cw - 8, h = ch - 9;
    x.fillStyle = 'rgba(10,16,28,0.95)'; x.fillRect(px, py, w, h);
    if (rnd() < 0.33) {
      const warm = rnd() < 0.62;
      const colr = warm ? `hsl(${36 + rnd() * 14},100%,${58 + rnd() * 22}%)` : `hsl(${195 + rnd() * 25},100%,${62 + rnd() * 24}%)`;
      ex.fillStyle = colr; ex.fillRect(px, py, w, h);
      if (rnd() < .5) { ex.fillStyle = 'rgba(0,0,0,0.45)'; ex.fillRect(px, py + h * .55, w, h * .45); }
      x.fillStyle = colr; x.globalAlpha = .25; x.fillRect(px, py, w, h); x.globalAlpha = 1;
    }
  }
  ex.fillStyle = 'rgba(0,229,255,0.9)'; ex.fillRect(0, 0, W, 3);
  return { map: tex(c), emissiveMap: tex(ec) };
}

export function neonSign(text: string, color: string): THREE.Texture {
  const [c, x] = canvas(512, 160);
  x.fillStyle = 'rgba(4,6,14,0.92)'; x.fillRect(0, 0, 512, 160);
  x.strokeStyle = color; x.lineWidth = 5; x.shadowColor = color; x.shadowBlur = 22;
  x.strokeRect(14, 14, 484, 132);
  x.fillStyle = '#ffffff'; x.shadowBlur = 30;
  x.font = '900 72px "Segoe UI", sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(text, 256, 84);
  x.fillStyle = color; x.shadowBlur = 18; x.fillText(text, 256, 84);
  const t = tex(c); t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; return t;
}

export function glowSprite(color = '#ffffff'): THREE.Texture {
  const [c, x] = canvas(128, 128);
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, color); g.addColorStop(0.25, color + 'cc'); g.addColorStop(1, 'transparent');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  const t = tex(c); t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; return t;
}

/** Soft irregular puff for tyre smoke. */
export function smokeSprite(): THREE.Texture {
  const [c, x] = canvas(128, 128);
  for (let i = 0; i < 26; i++) {
    const px = 64 + (rnd() - .5) * 52, py = 64 + (rnd() - .5) * 52, r = 16 + rnd() * 30;
    const g = x.createRadialGradient(px, py, 0, px, py, r);
    g.addColorStop(0, 'rgba(255,255,255,0.16)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.beginPath(); x.arc(px, py, r, 0, 7); x.fill();
  }
  const t = tex(c, false); t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; return t;
}

export function carbonTexture(): THREE.Texture {
  const [c, x] = canvas(128, 128);
  x.fillStyle = '#0a0a0c'; x.fillRect(0, 0, 128, 128);
  for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) {
    x.fillStyle = (i + j) % 2 ? '#1c1e24' : '#101216';
    x.fillRect(i * 8, j * 8, 8, 4);
  }
  const t = tex(c); t.repeat.set(6, 6); return t;
}
