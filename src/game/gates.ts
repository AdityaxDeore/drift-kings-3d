// Checkpoint gates along the route: arch posts + banner, the next gate
// glows, the one after is dim, passed gates hide until the lap wraps.
// Passing = crossing the gate plane forwards within its width.
import * as THREE from 'three';
import type { World } from '../world/world';
import { canvasTexture } from '../core/textures';

interface Gate { i: number; x: number; z: number; tx: number; tz: number; group: THREE.Group }

export class Gates {
  readonly group = new THREE.Group();
  private gates: Gate[] = [];
  next = 0;
  private prevD = -1;
  private matNext: THREE.MeshStandardMaterial;
  private matSoon: THREE.MeshStandardMaterial;
  private bannerNext: THREE.MeshStandardMaterial;
  private bannerSoon: THREE.MeshStandardMaterial;
  private disposables: { dispose(): void }[] = [];
  private t = 0;

  constructor(private world: World) {
    const R = world.route, W = world.gateWidth;
    const post = new THREE.CylinderGeometry(0.22, 0.3, 6.4, 12).translate(0, 3.2, 0);
    const foot = new THREE.CylinderGeometry(0.55, 0.65, 0.35, 12).translate(0, 0.17, 0);
    const banner = new THREE.BoxGeometry(W + 0.6, 1.25, 0.18);
    const tex = canvasTexture(512, (x, s) => {
      x.canvas.height = 64;
      x.fillStyle = '#16171a'; x.fillRect(0, 0, s, 64);
      x.fillStyle = '#ffffff';
      for (let i = 0; i < 9; i++) { const cx = 30 + i * 56; x.beginPath(); x.moveTo(cx, 12); x.lineTo(cx + 18, 32); x.lineTo(cx, 52); x.lineTo(cx + 10, 52); x.lineTo(cx + 28, 32); x.lineTo(cx + 10, 12); x.fill(); }
    }, { srgb: true });
    tex.wrapS = THREE.ClampToEdgeWrapping;
    this.matNext = new THREE.MeshStandardMaterial({ color: 0xff7a2f, emissive: 0xff6a1a, emissiveIntensity: 1.4, roughness: 0.4 });
    this.matSoon = new THREE.MeshStandardMaterial({ color: 0xe8e6e0, roughness: 0.5, metalness: 0.2 });
    this.bannerNext = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xff7a2f, emissiveIntensity: 2.2, roughness: 0.4 });
    this.bannerSoon = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.25, roughness: 0.5 });
    this.disposables.push(post, foot, banner, tex, this.matNext, this.matSoon, this.bannerNext, this.bannerSoon);
    for (const s of world.gates) {
      const i = R.idx(s), g = new THREE.Group();
      const lx = R.tz[i], lz = -R.tx[i];
      let top = 0;
      for (const side of [-1, 1]) {
        const px = R.x[i] + lx * side * W / 2, pz = R.z[i] + lz * side * W / 2, y = world.heightAt(px, pz);
        top = Math.max(top, y);
        const p = new THREE.Mesh(post, this.matSoon); p.position.set(px, y, pz); p.castShadow = true;
        const f = new THREE.Mesh(foot, this.matSoon); f.position.set(px, y, pz);
        g.add(p, f);
      }
      const b = new THREE.Mesh(banner, this.bannerSoon);
      b.position.set(R.x[i], top + 6.2, R.z[i]);
      b.rotation.y = Math.atan2(-lz, lx); // local +X spans the road
      b.castShadow = true;
      g.add(b);
      this.group.add(g);
      this.gates.push({ i, x: R.x[i], z: R.z[i], tx: R.tx[i], tz: R.tz[i], group: g });
    }
    this.reset(0);
  }

  get count() { return this.gates.length; }

  /** Arm the first gate ahead of route distance s. */
  reset(s: number) {
    const R = this.world.route;
    let best = 0, bd = Infinity;
    this.gates.forEach((g, k) => { const d = R.wrap(g.i * R.step - s); if (d < bd) { bd = d; best = k; } });
    this.next = best; this.prevD = -1;
    this.gates.forEach(g => (g.group.visible = true));
    this.paint();
  }

  private paint() {
    this.gates.forEach((g, k) => {
      const rel = (k - this.next + this.gates.length) % this.gates.length;
      const hot = rel === 0;
      g.group.children.forEach(c => {
        const m = c as THREE.Mesh;
        m.material = m.geometry.type === 'BoxGeometry' ? (hot ? this.bannerNext : this.bannerSoon) : (hot ? this.matNext : this.matSoon);
      });
    });
  }

  /** Returns true when the car crossed the armed gate this frame. */
  check(x: number, z: number): boolean {
    const g = this.gates[this.next];
    const dx = x - g.x, dz = z - g.z;
    const d = dx * g.tx + dz * g.tz;
    const lat = Math.abs(dx * g.tz - dz * g.tx);
    const crossed = this.prevD < 0 && d >= 0 && lat < this.world.gateWidth / 2 + 3;
    this.prevD = Math.abs(d) < 30 ? d : -1;
    if (!crossed) return false;
    g.group.visible = false;
    this.next = (this.next + 1) % this.gates.length;
    if (this.next === 0) this.gates.forEach(q => (q.group.visible = true));
    this.prevD = -1;
    this.paint();
    return true;
  }

  /** Direction (world) + distance to the armed gate. */
  target(x: number, z: number) {
    const g = this.gates[this.next];
    return { x: g.x, z: g.z, dist: Math.hypot(g.x - x, g.z - z) };
  }

  update(dt: number) {
    this.t += dt;
    this.matNext.emissiveIntensity = 1.1 + Math.sin(this.t * 5) * 0.5;
    this.bannerNext.emissiveIntensity = 1.8 + Math.sin(this.t * 5) * 0.6;
  }

  dispose() { this.disposables.forEach(d => d.dispose()); }
}
