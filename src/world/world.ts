// Contract every driveable world implements (daylight arena, autumn
// offroad). The vehicle, cameras, gameplay and AI only talk to this.
import type * as THREE from 'three';
import type { Colliders } from './colliders';
import type { Route } from './route';
import type { Tier } from '../core/quality';

/** Tire friction multiplier + feel per ground type. */
export interface Surface { grip: number; roll: number; name: 'asphalt' | 'dirt' | 'grass' | 'sand' | 'water' }
export const SURFACES: Record<Surface['name'], Surface> = {
  asphalt: { grip: 1, roll: 1, name: 'asphalt' },
  dirt: { grip: 0.78, roll: 2.0, name: 'dirt' },
  grass: { grip: 0.62, roll: 3.4, name: 'grass' },
  sand: { grip: 0.52, roll: 6, name: 'sand' },
  water: { grip: 0.55, roll: 9, name: 'water' },
};

export interface SunSetup {
  /** Unit vector pointing from the scene towards the sun. */
  dir: THREE.Vector3;
  color: number; intensity: number;
  /** Multiplier on the Preetham sky radiance (backdrop + env). */
  skyIntensity?: number;
  turbidity?: number;
  hemiSky?: number; hemiGround?: number; hemiIntensity?: number;
  envIntensity?: number;
}

export type BiomeId = 'arena' | 'autumn';

export type PropKind = 'cone' | 'barrier' | 'crate' | 'tires' | 'hay' | 'fence';
export interface PropSpawn { kind: PropKind; x: number; z: number; yaw: number }

export interface World {
  readonly id: BiomeId;
  readonly name: string;
  readonly group: THREE.Group;
  readonly colliders: Colliders;
  readonly sun: SunSetup;
  readonly fog: { color: number; near: number; far: number };
  readonly exposure: number;
  /** Spawn pose: x, z, heading (rad, 0 = facing -Z). */
  readonly spawn: { x: number; z: number; heading: number };
  /** Racing line loop: gates, rival AI, respawn. */
  readonly route: Route;
  /** Gate positions as distances along the route (m). */
  readonly gates: number[];
  readonly gateWidth: number;
  readonly props: PropSpawn[];
  heightAt(x: number, z: number): number;
  surfaceAt(x: number, z: number): Surface;
  /** Water surface height minus ground (m, > 0 = wading). */
  waterDepth(x: number, z: number): number;
  /** Per-frame hook (wind, water, LOD streaming) with the focus point (car). */
  update(dt: number, focus: THREE.Vector3, camera: THREE.Camera): void;
  applyTier(t: Tier): void;
  dispose(): void;
}
