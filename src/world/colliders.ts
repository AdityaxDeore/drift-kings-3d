// Static 2D collision shapes on the ground plane (x, z). Worlds register
// walls, barriers and solid props here; the vehicle tests its body circles
// against them every physics step. Pure math, no three.js — unit-testable.

export interface Contact { nx: number; nz: number; depth: number }

interface Circle { kind: 'circle'; x: number; z: number; r: number }
interface Box { kind: 'box'; x: number; z: number; hx: number; hz: number; c: number; s: number }
/** Keeps bodies INSIDE an axis-aligned rectangle (arena boundary). */
interface Bounds { kind: 'bounds'; minX: number; maxX: number; minZ: number; maxZ: number }
type Shape = Circle | Box | Bounds;

export class Colliders {
  private shapes: Shape[] = [];

  addCircle(x: number, z: number, r: number) { this.shapes.push({ kind: 'circle', x, z, r }); }
  /** Oriented box: centre, half extents, yaw (rad, same sense as Object3D.rotation.y). */
  addBox(x: number, z: number, hx: number, hz: number, yaw = 0) {
    this.shapes.push({ kind: 'box', x, z, hx, hz, c: Math.cos(yaw), s: Math.sin(yaw) });
  }
  addBounds(minX: number, maxX: number, minZ: number, maxZ: number) {
    this.shapes.push({ kind: 'bounds', minX, maxX, minZ, maxZ });
  }
  clear() { this.shapes.length = 0; }

  /** Deepest contact for a circle of radius r at (x, z), or null. Normal points out of the obstacle. */
  test(x: number, z: number, r: number): Contact | null {
    let best: Contact | null = null;
    for (const sh of this.shapes) {
      const c = hit(sh, x, z, r);
      if (c && (!best || c.depth > best.depth)) best = c;
    }
    return best;
  }
}

function hit(sh: Shape, x: number, z: number, r: number): Contact | null {
  if (sh.kind === 'circle') {
    const dx = x - sh.x, dz = z - sh.z, d = Math.hypot(dx, dz), pen = sh.r + r - d;
    if (pen <= 0) return null;
    return d > 1e-6 ? { nx: dx / d, nz: dz / d, depth: pen } : { nx: 1, nz: 0, depth: pen };
  }
  if (sh.kind === 'bounds') {
    let c: Contact | null = null;
    const push = (nx: number, nz: number, depth: number) => { if (depth > 0 && (!c || depth > c.depth)) c = { nx, nz, depth }; };
    push(1, 0, sh.minX - (x - r));
    push(-1, 0, (x + r) - sh.maxX);
    push(0, 1, sh.minZ - (z - r));
    push(0, -1, (z + r) - sh.maxZ);
    return c;
  }
  // box: to local frame (inverse of rotation.y)
  const dx = x - sh.x, dz = z - sh.z;
  const lx = sh.c * dx - sh.s * dz, lz = sh.s * dx + sh.c * dz;
  const qx = Math.max(-sh.hx, Math.min(sh.hx, lx)), qz = Math.max(-sh.hz, Math.min(sh.hz, lz));
  let nlx = lx - qx, nlz = lz - qz, d = Math.hypot(nlx, nlz), depth: number;
  if (d > 1e-6) {
    depth = r - d; if (depth <= 0) return null;
    nlx /= d; nlz /= d;
  } else { // centre inside the box: push out along the shallowest axis
    const px = sh.hx - Math.abs(lx), pz = sh.hz - Math.abs(lz);
    if (px < pz) { nlx = Math.sign(lx) || 1; nlz = 0; depth = px + r; } else { nlx = 0; nlz = Math.sign(lz) || 1; depth = pz + r; }
  }
  // back to world (rotation.y)
  return { nx: sh.c * nlx + sh.s * nlz, nz: -sh.s * nlx + sh.c * nlz, depth };
}
