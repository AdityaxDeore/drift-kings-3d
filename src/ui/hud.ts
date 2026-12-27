// Minimal driving HUD: speed + gear + rev bar + nitro (bottom-right),
// drift angle chip (top-centre, only while sliding), camera toast,
// fps/quality pill. Writes the DOM only when a value changes.
import type { VehiclePhysics } from '../vehicle/physics';
import { Input } from '../input/input';

const $ = (id: string) => document.getElementById(id)!;

export class Hud {
  private root = $('hud');
  private spd = $('h-spd'); private gear = $('h-gear'); private rpm = $('h-rpm'); private nos = $('h-nos');
  private drift = $('h-drift'); private driftV = $('h-drift-v');
  private toastEl = $('h-toast'); private perf = $('h-perf');
  private last = { spd: -1, gear: '', rpm: -1, nos: -1, drift: -1, perf: '' };
  private toastT = 0;

  constructor() {
    $('touch').hidden = !Input.isTouch;
    if (!Input.isTouch) setTimeout(() => $('h-keys').classList.add('fade'), 7000);
    else $('h-keys').hidden = true;
  }

  show(v: boolean) { this.root.hidden = !v; }

  toast(text: string) {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('on');
    this.toastT = 1.4;
  }

  update(dt: number, ph: VehiclePhysics, fps: number, tier: string, scale: number) {
    const L = this.last;
    const spd = Math.round(ph.kmh);
    if (spd !== L.spd) { this.spd.textContent = String(spd); L.spd = spd; }
    const gear = ph.reversing ? 'R' : ph.kmh < 1 && ph.u === 0 ? 'N' : String(ph.gear);
    if (gear !== L.gear) { this.gear.textContent = gear; L.gear = gear; }
    const rpm = Math.round(((ph.rpm - 900) / 7100) * 100) / 100;
    if (rpm !== L.rpm) { this.rpm.style.transform = `scaleX(${Math.max(0.02, Math.min(1, rpm))})`; this.rpm.classList.toggle('red', rpm > 0.9); L.rpm = rpm; }
    const nos = Math.round(ph.nitro * 100) / 100;
    if (nos !== L.nos) { this.nos.style.transform = `scaleX(${nos})`; L.nos = nos; }
    this.nos.classList.toggle('active', ph.nitroActive);
    const deg = Math.round(Math.abs(ph.driftAngle) * 57.3);
    const show = deg >= 8 && ph.kmh > 20;
    if ((show ? deg : 0) !== L.drift) {
      this.drift.classList.toggle('on', show);
      if (show) this.driftV.textContent = `${deg}°`;
      L.drift = show ? deg : 0;
    }
    const perf = `${fps} fps · ${tier}${scale < 0.99 ? ` · ${Math.round(scale * 100)}%` : ''}`;
    if (perf !== L.perf) { this.perf.textContent = perf; L.perf = perf; }
    if (this.toastT > 0) { this.toastT -= dt; if (this.toastT <= 0) this.toastEl.classList.remove('on'); }
  }
}
