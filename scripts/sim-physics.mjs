// Headless vehicle-dynamics check: loads the real src modules through Vite
// SSR (TS + JSON), drives scripted manoeuvres per car and prints metrics.
// Usage: node scripts/sim-physics.mjs [carId]
import { createServer } from 'vite';

const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
const { CARS, vehicleParams } = await vite.ssrLoadModule('/src/assets/catalog.ts');
const { VehiclePhysics } = await vite.ssrLoadModule('/src/vehicle/physics.ts');
const { Colliders } = await vite.ssrLoadModule('/src/world/colliders.ts');
const ground = { heightAt: () => 0, surfaceAt: () => ({ grip: 1, roll: 1 }), colliders: new Colliders() };
const slipAng = () => { const sp = Math.hypot(car.vx, car.vz); if (sp < 2) return 0; const fx = -Math.sin(car.h), fz = -Math.cos(car.h); return Math.acos(Math.max(-1, Math.min(1, (car.vx * fx + car.vz * fz) / sp))); };
let car;
const deg = r => +(r * 180 / Math.PI).toFixed(1);
const only = process.argv[2] && process.argv[2] !== 'all' ? process.argv[2] : null;
const HOLD_STEER = +(process.argv[3] ?? 0);

for (const spec of CARS) {
  if (only && spec.id !== only) continue;
  const P = vehicleParams(spec);
  car = new VehiclePhysics(P);
  const dt = 1 / 60;
  const run = (secs, input, each) => { for (let t = 0; t < secs; t += dt) { car.update(dt, input, ground); each?.(t); } };
  const inp = (o = {}) => ({ throttle: 0, brake: 0, handbrake: 0, steer: 0, nitro: false, ...o });
  const setSpeed = kmh => { car.reset(0, 0, 0); car.vz = -kmh / 3.6; };

  // 1. launch
  car.reset(0, 0, 0);
  let t100 = null, t = 0;
  run(40, inp({ throttle: 1 }), tt => { t = tt; if (t100 === null && car.kmh >= 100) t100 = +tt.toFixed(2); });
  const top = Math.round(car.kmh);
  // 2. braking 100 -> 0
  setSpeed(100); const z0 = car.z; let brakeDist = null;
  run(6, inp({ brake: 1 }), () => { if (brakeDist === null && car.speed < 0.3) brakeDist = +Math.abs(car.z - z0).toFixed(1); });
  // 3. steady corner 70 km/h, half steer, maintain throttle
  setSpeed(70); let maxLatG = 0, maxBeta = 0;
  run(4, inp({ throttle: 0.35, steer: 0.5 }), () => { maxLatG = Math.max(maxLatG, Math.abs(car.ay) / 9.81); maxBeta = Math.max(maxBeta, slipAng()); });
  // 4. handbrake entry at 75 km/h then hold with throttle + steer into the turn
  setSpeed(75); let peakDrift = 0, spun = false, held = 0;
  run(0.35, inp({ steer: 1, handbrake: 1 }));
  run(3, inp({ steer: HOLD_STEER, throttle: 0.75 }), () => {
    const b = slipAng(); peakDrift = Math.max(peakDrift, b);
    if (b > 1.75) spun = true; if (b > 0.25 && car.speed > 7) held += dt;
  });
  const kmhInDrift = Math.round(car.kmh);
  // 5. recovery: release everything
  let recover = null;
  run(4, inp({ throttle: 0.2 }), tt => { if (recover === null && slipAng() < 0.06) recover = +tt.toFixed(2); });
  // 6. power oversteer from 45 km/h
  setSpeed(45); let powerDrift = 0, pSpun = false;
  run(2.5, inp({ throttle: 1, steer: 1 }), () => { powerDrift = Math.max(powerDrift, slipAng()); if (slipAng() > 1.75) pSpun = true; });
  // 7. low-speed full lock turning circle
  car.reset(0, 0, 0); run(2, inp({ throttle: 0.3 })); run(6, inp({ throttle: 0.2, steer: 1 }));
  console.log(JSON.stringify({
    car: spec.id, t100, top, brakeDist, latG: +maxLatG.toFixed(2), cornerBeta: deg(maxBeta),
    hbPeakDrift: deg(peakDrift), driftHeldS: +held.toFixed(2), kmhInDrift, spun, recoverS: recover,
    powerOversteer: deg(powerDrift), pSpun, lowSpeedKmh: Math.round(car.kmh),
  }));
}
await vite.close();
