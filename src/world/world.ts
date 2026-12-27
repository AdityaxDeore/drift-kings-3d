// Contract every driveable world implements (test ground now, arena +
// offroad biomes in chunk 4). The vehicle and cameras only talk to this.
import type * as THREE from 'three';
import type { Colliders } from './colliders';

/** Tire friction multiplier + feel per ground type. */
export interface Surface { grip: number; roll: number; name: 'asphalt' | 'dirt' | 'grass' | 'sand' }
export const SURFACES: Record<Surface['name'], Surface> = {
  asphalt: { grip: 1, roll: 1, name: 'asphalt' },
  dirt: { grip: 0.72, roll: 2.2, name: 'dirt' },
  grass: { grip: 0.6, roll: 3.5, name: 'grass' },
  sand: { grip: 0.5, roll: 6, name: 'sand' },
};

export interface SunSetup {
  /** Unit vector pointing from the scene towards the sun. */
  dir: THREE.Vector3;
  color: number; intensity: number;
  /** Multiplier on the Preetham sky radiance (backdrop + env). */
  skyIntensity?: number;
}

export interface World {
  readonly name: string;
  readonly group: THREE.Group;
  readonly colliders: Colliders;
  readonly sun: SunSetup;
  /** Spawn pose: x, z, heading (rad, 0 = facing -Z). */
  readonly spawn: { x: number; z: number; heading: number };
  heightAt(x: number, z: number): number;
  surfaceAt(x: number, z: number): Surface;
  /** Per-frame hook (wind, water, streaming) with the focus point (car). */
  update(dt: number, focus: THREE.Vector3): void;
  dispose(): void;
}
