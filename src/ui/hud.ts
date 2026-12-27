// Driving HUD: run timer + score (top centre), next-gate compass chip,
// drift chain (points, multiplier, bank-progress bar, tandem tag), event
// pops, countdown, speedo + rev/nitro bars, perf pill, camera toast.
// Writes the DOM only when a value changes.
import type { VehiclePhysics } from '../vehicle/physics';
import type { Session, RunEvent } from '../game/session';
import { Input } from '../input/input';

const $ = (id: string) => document.getElementById(id)!;
const fmt = (n: number) => Math.round(n).toLocaleString('en-US');

export class Hud {
  private root = $('hud');
  private spd = $('h-spd'); private gear = $('h-gear'); private rpm = $('h-rpm'); private nos = $('h-nos');
  private toastEl = $('h-toast'); private perf = $('h-perf');
  private timeEl = $('h-time'); private scoreEl = $('h-score');
  private gateEl = $('h-gate'); private gateArrow = $('h-gate-arrow'); private gateD = $('h-gate-d');
  private combo = $('h-combo'); private chain = $('h-chain'); private mult = $('h-mult'); private bank = $('h-bank'); private tag = $('h-combo-tag');
  private pop = $('h-pop'); private count = $('h-count');
  private last = { spd: -1, gear: '', rpm: -1, nos: -1, perf: '', time: '', score: -1, chain: -1, mult: '', bank: -1, tag: '', gate: '', arrow: 999, combo: false };
  private toastT = 0; private popT = 0; private countT = 0;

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

  popup(text: string, kind: 'good' | 'bad' | 'time' | '' = '') {
    this.pop.textContent = text;
    this.pop.className = `h-pop on ${kind}`;
    this.popT = 1.6;
  }

  private countdown(text: string) {
    this.count.textContent = text;
    this.count.classList.add('on');
    this.countT = text === 'GO' ? 0.7 : 0.85;
  }

  events(list: RunEvent[]) {
    for (const e of list) {
      if (e.type === 'tick') this.countdown(String(e.n));
      else if (e.type === 'go') this.countdown('GO');
      else if (e.type === 'gate') this.popup(`+${e.time} s · Gate`, 'time');
      else if (e.type === 'bank') this.popup(`Banked ${fmt(e.pts)}`, 'good');
      else if (e.type === 'lost') this.popup(e.pts > 0 ? `Chain lost · ${fmt(e.pts)}` : 'Chain lost', 'bad');
      else if (e.type === 'smash') this.popup(`${e.label} +${fmt(e.pts)}`, 'good');
    }
  }

  update(dt: number, ph: VehiclePhysics, s: Session, gate: { angle: number; dist: number } | null, fps: number, tier: string, scale: number) {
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

    // timer + score
    const t = Math.max(0, s.time);
    const time = s.state === 'countdown' ? '1:30' : `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}${t < 10 ? `.${Math.floor((t % 1) * 10)}` : ''}`;
    if (time !== L.time) { this.timeEl.textContent = time; this.timeEl.classList.toggle('low', t < 10 && s.running); L.time = time; }
    const score = Math.round(s.score);
    if (score !== L.score) { this.scoreEl.textContent = fmt(score); L.score = score; }

    // drift chain
    const on = s.chain > 0;
    if (on !== L.combo) { this.combo.classList.toggle('on', on); L.combo = on; }
    if (on) {
      const c = Math.round(s.chain);
      if (c !== L.chain) { this.chain.textContent = fmt(c); L.chain = c; }
      const m = `×${s.mult % 1 ? s.mult.toFixed(1) : s.mult}`;
      if (m !== L.mult) { this.mult.textContent = m; L.mult = m; }
      const b = Math.round((1 - s.bankProgress) * 50) / 50;
      if (b !== L.bank) { this.bank.style.transform = `scaleX(${b})`; L.bank = b; }
      const deg = Math.round(Math.abs(ph.driftAngle) * 57.3);
      const tag = s.tandem ? `Tandem ×1.5 · ${deg}°` : s.bankProgress > 0 ? 'Banking…' : `Drift · ${deg}°`;
      if (tag !== L.tag) { this.tag.textContent = tag; this.tag.classList.toggle('tandem', s.tandem); L.tag = tag; }
    }

    // gate compass
    if (gate && s.state !== 'finished') {
      const a = Math.round(gate.angle * 57.3 / 3) * 3;
      if (a !== L.arrow) { this.gateArrow.style.transform = `rotate(${a}deg)`; L.arrow = a; }
      const d = gate.dist > 999 ? `${(gate.dist / 1000).toFixed(1)} km` : `${Math.round(gate.dist / 10) * 10} m`;
      if (d !== L.gate) { this.gateD.textContent = d; L.gate = d; }
      this.gateEl.classList.remove('off');
    } else this.gateEl.classList.add('off');

    const perf = `${fps} fps · ${tier}${scale < 0.99 ? ` · ${Math.round(scale * 100)}%` : ''}`;
    if (perf !== L.perf) { this.perf.textContent = perf; L.perf = perf; }
    if (this.toastT > 0) { this.toastT -= dt; if (this.toastT <= 0) this.toastEl.classList.remove('on'); }
    if (this.popT > 0) { this.popT -= dt; if (this.popT <= 0) this.pop.classList.remove('on'); }
    if (this.countT > 0) { this.countT -= dt; if (this.countT <= 0) this.count.classList.remove('on'); }
  }
}
