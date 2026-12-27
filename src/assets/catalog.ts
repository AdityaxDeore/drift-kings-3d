// Car catalogue. All geometry numbers come from the Blender factory's
// report (blender/cars_report.json) so runtime and models never drift apart.
// Blender space: +X front, +Y left, +Z up. Game car-local space: forward -Z,
// right +X, up +Y.  =>  game(x, y, z) = (-by, bz, -bx)
import report from '../../blender/cars_report.json';
import type { VehicleParams } from '../vehicle/physics';

type V3 = [number, number, number];
interface ReportCar {
  name: string; cls: string; file: string; tris: number; glb_bytes: number;
  length: number; width: number; roof: number; wheelbase: number; tireR: number;
  hubs: V3[]; eye: V3; hood_cam: V3; paint: V3; rhd: boolean; seats: number;
  stats: { power: number; grip: number; weight: number; drift: number; top_kmh: number; mass: number };
}

export type Drive = 'RWD' | 'AWD';
export interface CarSpec {
  id: string; name: string; cls: string; file: string; tris: number; bytes: number;
  length: number; width: number; roof: number; wheelbase: number; tireR: number;
  /** Hub centres FL, FR, RL, RR in game car-local space. */
  hubs: V3[]; eye: V3; hood: V3;
  /** Factory paint, linear RGB. */
  paint: V3; rhd: boolean; seats: number;
  stats: ReportCar['stats']; drive: Drive;
  /** Paint swatches (sRGB hex) — first is the factory colour. */
  swatches: string[];
}

const toGame = (b: V3): V3 => [-b[1], b[2], -b[0]];
const linToHex = (c: V3) => '#' + c.map(v => {
  const s = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, s)) * 255).toString(16).padStart(2, '0');
}).join('');

// Gameplay-only choices the Blender report does not carry.
const EXTRA: Record<string, { drive: Drive; front: number; swatches: string[] }> = {
  coupe: { drive: 'RWD', front: 0.53, swatches: ['#f2f2ee', '#16181c', '#1d4fd6', '#7fd13b', '#f2c200'] },
  sedan: { drive: 'RWD', front: 0.54, swatches: ['#d8dbe0', '#0d0e10', '#a3121c', '#2a6b5a', '#ff7a1a'] },
  muscle: { drive: 'RWD', front: 0.56, swatches: ['#c8102e', '#f4f1e8', '#101114', '#e8a317', '#3d7bd9'] },
  gt3: { drive: 'RWD', front: 0.41, swatches: ['#0e0f12', '#ff4f1a', '#2b59c3', '#9bd400', '#7a7f87'] },
  rally: { drive: 'AWD', front: 0.58, swatches: ['#f5f5f2', '#d61f26', '#0f8a5f', '#ffd400', '#15161a'] },
  suv: { drive: 'AWD', front: 0.55, swatches: ['#2f5d3a', '#f1efe6', '#d24a14', '#4a5560', '#1b1c1f'] },
};

export const CAR_IDS = Object.keys(report) as string[];

export const CARS: CarSpec[] = CAR_IDS.map(id => {
  const r = (report as unknown as Record<string, ReportCar>)[id];
  const ex = EXTRA[id] ?? { drive: 'RWD', front: 0.53, swatches: [] };
  const factory = linToHex(r.paint);
  return {
    id, name: r.name, cls: r.cls, file: r.file, tris: r.tris, bytes: r.glb_bytes,
    length: r.length, width: r.width, roof: r.roof, wheelbase: r.wheelbase, tireR: r.tireR,
    hubs: r.hubs.map(toGame), eye: toGame(r.eye), hood: toGame(r.hood_cam),
    paint: r.paint, rhd: r.rhd, seats: r.seats, stats: r.stats, drive: ex.drive,
    swatches: [factory, ...ex.swatches.filter(s => s !== factory)],
  };
});

export const carById = (id: string) => CARS.find(c => c.id === id) ?? CARS[0];

/** Map report stats (0..1) to physical vehicle parameters. */
export function vehicleParams(spec: CarSpec): VehicleParams {
  const s = spec.stats, ex = EXTRA[spec.id];
  const hubs = spec.hubs;
  const frontZ = hubs[0][2], rearZ = hubs[2][2];          // game z: front is negative
  const L = rearZ - frontZ;                                // wheelbase (m)
  const frontShare = ex?.front ?? 0.53;
  const a = L * (1 - frontShare);                          // CG -> front axle
  const powerW = (100 + 240 * s.power) * 1000;
  const top = s.top_kmh / 3.6;
  return {
    mass: s.mass,
    wheelbase: L, a, b: L - a,
    cgHeight: 0.38 + (spec.roof - 1.25) * 0.5,
    trackF: Math.abs(hubs[1][0] - hubs[0][0]),
    trackR: Math.abs(hubs[3][0] - hubs[2][0]),
    tireR: spec.tireR,
    powerW, topSpeed: top,
    drag: powerW / (top * top * top) * 0.92,
    mu: 1.02 + s.grip * 0.32,
    peakF: 0.15, peakR: 0.15 - s.drift * 0.02,
    slideF: 0.85, slideR: 0.72 + s.drift * 0.12,
    rearBias: 1.1,
    rearDrive: spec.drive === 'RWD' ? 1 : 0.6,
    maxSteer: 0.56 + s.drift * 0.1,
    inertiaK: 1.05 + s.weight * 0.25,
  };
}
