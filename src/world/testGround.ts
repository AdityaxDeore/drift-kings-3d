// Test ground: a daylight skid pad to prove the car + physics + cameras.
// 240 m asphalt square, drift circles and lane paint, tyre-wall boundary,
// shipping containers and light masts for scale and collision tests.
// Chunk 4 replaces this with the arena + offroad biomes (same World API).
import * as THREE from 'three';
import { Colliders } from './colliders';
import { SURFACES, type World } from './world';
import { asphaltTextures, canvasTexture } from '../core/textures';
import type { Tier } from '../core/quality';

const HALF = 120;

export class TestGround implements World {
  readonly name = 'Test Ground';
  readonly group = new THREE.Group();
  readonly colliders = new Colliders();
  readonly sun = { dir: new THREE.Vector3(-0.55, 0.62, -0.38).normalize(), color: 0xfff1de, intensity: 3.1 };
  readonly spawn = { x: 0, z: 40, heading: 0 };
  private disposables: { dispose(): void }[] = [];

  constructor(tier: Tier) {
    const g = this.group;
    // --- asphalt pad
    const tex = asphaltTextures(80, tier.anisotropy);
    const asphalt = new THREE.MeshStandardMaterial({ ...tex, color: 0xffffff, roughness: 0.92, metalness: 0, normalScale: new THREE.Vector2(0.3, 0.3), envMapIntensity: 0.5 });
    const pad = new THREE.Mesh(new THREE.PlaneGeometry(HALF * 2, HALF * 2).rotateX(-Math.PI / 2), asphalt);
    pad.receiveShadow = true;
    g.add(pad);
    // --- grass apron beyond the walls
    const grassTex = canvasTexture(256, (x, s) => {
      x.fillStyle = '#5d6b3a'; x.fillRect(0, 0, s, s);
      for (let i = 0; i < 9000; i++) {
        const v = Math.random();
        x.fillStyle = v > 0.6 ? '#76843f' : v > 0.3 ? '#4d5a30' : '#8a8a4a';
        x.fillRect(Math.random() * s, Math.random() * s, 1.5, 3);
      }
    }, { srgb: true, repeat: 90, aniso: tier.anisotropy });
    const grass = new THREE.Mesh(new THREE.RingGeometry(HALF * 1.0, 1400, 64, 1).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1, envMapIntensity: 0.4 }));
    grass.position.y = -0.02; grass.receiveShadow = true;
    g.add(grass);

    // --- paint: drift circles, start box, lane lines (one canvas decal)
    const paintTex = canvasTexture(2048, (x, s) => {
      const k = s / (HALF * 2), cx = (wx: number) => (wx + HALF) * k;
      x.clearRect(0, 0, s, s);
      x.strokeStyle = 'rgba(245,245,240,0.92)'; x.lineWidth = 0.22 * k;
      for (const [px, pz, r] of [[-55, -45, 22], [55, -45, 22], [0, -45, 9]] as const) {
        x.setLineDash([]); x.beginPath(); x.arc(cx(px), cx(pz), r * k, 0, Math.PI * 2); x.stroke();
        x.setLineDash([2.5 * k, 2 * k]); x.beginPath(); x.arc(cx(px), cx(pz), (r - 6) * k, 0, Math.PI * 2); x.stroke();
      }
      x.setLineDash([]);
      x.strokeStyle = 'rgba(255,196,0,0.9)'; x.lineWidth = 0.3 * k;
      x.strokeRect(cx(-6), cx(30), 12 * k, 20 * k);
      x.strokeStyle = 'rgba(245,245,240,0.8)'; x.lineWidth = 0.18 * k;
      x.setLineDash([3 * k, 3 * k]);
      for (const lx of [-20, 20]) { x.beginPath(); x.moveTo(cx(lx), cx(100)); x.lineTo(cx(lx), cx(-10)); x.stroke(); }
      x.setLineDash([]);
      // big painted slalom arrow field markers
      x.fillStyle = 'rgba(245,245,240,0.85)';
      for (let i = 0; i < 6; i++) x.fillRect(cx(70 + (i % 2) * 6), cx(80 - i * 14), 0.5 * k, 3 * k);
    }, { repeat: 1, aniso: tier.anisotropy });
    paintTex.wrapS = paintTex.wrapT = THREE.ClampToEdgeWrapping;
    const paint = new THREE.Mesh(new THREE.PlaneGeometry(HALF * 2, HALF * 2).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ map: paintTex, transparent: true, roughness: 0.7, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 }));
    paint.position.y = 0.005; paint.receiveShadow = true;
    g.add(paint);

    // --- tyre-wall boundary (instanced stacks)
    const wallInset = HALF - 4;
    const tireGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.3, 14, 1, false);
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x141416, roughness: 0.86 });
    const tireMatW = new THREE.MeshStandardMaterial({ color: 0xe9e6df, roughness: 0.7 });
    const per = Math.floor((wallInset * 2) / 1.0);
    const count = per * 4 * 3;
    const tiresA = new THREE.InstancedMesh(tireGeo, tireMat, count);
    const tiresB = new THREE.InstancedMesh(tireGeo, tireMatW, count);
    let na = 0, nb = 0;
    const mtx = new THREE.Matrix4();
    for (let side = 0; side < 4; side++) for (let i = 0; i < per; i++) {
      const t = -wallInset + i * 1.0 + 0.5;
      const [x, z] = side === 0 ? [t, -wallInset] : side === 1 ? [t, wallInset] : side === 2 ? [-wallInset, t] : [wallInset, t];
      for (let lvl = 0; lvl < 3; lvl++) {
        mtx.makeTranslation(x, 0.16 + lvl * 0.31, z);
        if ((Math.floor(i / 2) + lvl) % 4 === 0) tiresB.setMatrixAt(nb++, mtx); else tiresA.setMatrixAt(na++, mtx);
      }
    }
    tiresA.count = na; tiresB.count = nb;
    for (const t of [tiresA, tiresB]) { t.castShadow = true; t.receiveShadow = true; g.add(t); }
    this.colliders.addBounds(-wallInset + 0.5, wallInset - 0.5, -wallInset + 0.5, wallInset - 0.5);

    // --- shipping containers (scale + collision)
    const cGeo = new THREE.BoxGeometry(2.44, 2.6, 6.06);
    const ribTex = canvasTexture(256, (x, s) => {
      for (let i = 0; i < 32; i++) { x.fillStyle = i % 2 ? '#d9d9d9' : '#9a9a9a'; x.fillRect(i * s / 32, 0, s / 32, s); }
    }, { repeat: 1 });
    const colors = [0xb5422e, 0x2f5f8a, 0xd8a531, 0x3f6e4a, 0xe8e4da];
    const spots: [number, number, number, number][] = [[-80, 60, 0.2, 0], [-76.5, 61, 0.15, 1], [-78, 60.5, 0.18, 2], [85, 10, 1.57, 3], [85, 17, 1.57, 4], [30, -95, 0.5, 1], [-30, -100, -0.3, 0]];
    spots.forEach(([x, z, yaw, ci], i) => {
      const m = new THREE.Mesh(cGeo, new THREE.MeshStandardMaterial({ color: colors[ci], roughness: 0.55, metalness: 0.35, roughnessMap: ribTex, bumpMap: ribTex, bumpScale: 2 }));
      const stack = i === 2 ? 2.6 : 0;
      m.position.set(x, 1.3 + stack, z); m.rotation.y = yaw;
      m.castShadow = m.receiveShadow = true;
      g.add(m);
      if (!stack) this.colliders.addBox(x, z, 1.22, 3.03, yaw);
    });

    // --- light masts around the pad
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.8, roughness: 0.35 });
    const headMat = new THREE.MeshStandardMaterial({ color: 0x222428, metalness: 0.5, roughness: 0.4 });
    const lampMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4e0, emissiveIntensity: 1.2 });
    const poleGeo = new THREE.CylinderGeometry(0.16, 0.28, 18, 12);
    const headGeo = new THREE.BoxGeometry(2.6, 0.5, 0.9);
    const lampGeo = new THREE.PlaneGeometry(2.3, 0.6).rotateX(Math.PI / 2);
    for (const [x, z] of [[-110, -110], [110, -110], [-110, 110], [110, 110], [0, -112], [0, 112], [-112, 0], [112, 0]]) {
      const pole = new THREE.Mesh(poleGeo, poleMat); pole.position.set(x, 9, z); pole.castShadow = true;
      const head = new THREE.Mesh(headGeo, headMat); head.position.set(x, 18.2, z); head.lookAt(0, 18.2, 0); head.castShadow = true;
      const lamp = new THREE.Mesh(lampGeo, lampMat); lamp.position.set(0, -0.26, 0); head.add(lamp);
      g.add(pole, head);
      this.colliders.addCircle(x, z, 0.4);
    }

    // --- distant tree line + hills for horizon depth
    const hillMat = new THREE.MeshStandardMaterial({ color: 0x5d7050, roughness: 1, flatShading: true });
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + 0.2, r = 650 + (i % 3) * 140;
      const hill = new THREE.Mesh(new THREE.ConeGeometry(160 + (i % 4) * 60, 70 + (i % 5) * 28, 7), hillMat);
      hill.position.set(Math.cos(a) * r, 10, Math.sin(a) * r);
      g.add(hill);
    }
    const treeGeo = new THREE.ConeGeometry(2.4, 9, 7).translate(0, 5.5, 0);
    const trees = new THREE.InstancedMesh(treeGeo, new THREE.MeshStandardMaterial({ color: 0x2f4a2c, roughness: 0.95 }), 260);
    for (let i = 0; i < 260; i++) {
      const a = Math.random() * Math.PI * 2, r = 150 + Math.random() * 120, s = 0.7 + Math.random() * 0.8;
      mtx.compose(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r), new THREE.Quaternion(), new THREE.Vector3(s, s * (0.9 + Math.random() * 0.5), s));
      trees.setMatrixAt(i, mtx);
    }
    trees.castShadow = false; trees.receiveShadow = true;
    g.add(trees);

    this.group.traverse(o => {
      const m = o as THREE.Mesh;
      if (m.isMesh) { this.disposables.push(m.geometry); const mat = m.material as THREE.Material; if (mat) this.disposables.push(mat); }
    });
  }

  heightAt() { return 0; }
  surfaceAt(x: number, z: number) {
    return Math.abs(x) < HALF && Math.abs(z) < HALF ? SURFACES.asphalt : SURFACES.grass;
  }
  update() { /* static */ }
  dispose() { this.disposables.forEach(d => d.dispose()); }
}
