// Unified driving input: keyboard (smoothed digital steering), touch
// (left-half horizontal steer pad + right-side pedals) and gamepad.
import type { VehicleInput } from '../vehicle/physics';

type Action = 'camera' | 'reset' | 'garage' | 'quality' | 'pause' | 'mute';

export class Input {
  readonly state: VehicleInput = { throttle: 0, brake: 0, handbrake: 0, steer: 0, nitro: false };
  enabled = false;
  private keys = new Set<string>();
  private kbSteer = 0;
  private touch = { steer: 0, gas: false, brake: false, hand: false, nitro: false };
  private steerPointer: number | null = null;
  private steerOrigin = 0;
  private handlers: Partial<Record<Action, () => void>> = {};
  private padPrev: boolean[] = [];

  constructor(private touchRoot: HTMLElement) {
    addEventListener('keydown', e => {
      if (e.repeat) { if (this.isDriveKey(e.code)) e.preventDefault(); return; }
      this.keys.add(e.code);
      if (!this.enabled) return;
      if (this.isDriveKey(e.code)) e.preventDefault();
      if (e.code === 'KeyC') this.fire('camera');
      if (e.code === 'KeyR') this.fire('reset');
      if (e.code === 'KeyG') this.fire('garage');
      if (e.code === 'KeyQ') this.fire('quality');
      if (e.code === 'KeyM') this.fire('mute');
      if (e.code === 'KeyP' || e.code === 'Escape') this.fire('pause');
    });
    addEventListener('keyup', e => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    this.bindTouch();
  }

  on(a: Action, fn: () => void) { this.handlers[a] = fn; }
  private fire(a: Action) { this.handlers[a]?.(); }
  private isDriveKey(c: string) { return /^(Arrow|Space|Key[WASD])/.test(c); }

  static get isTouch() { return matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window; }

  private bindTouch() {
    const pad = this.touchRoot.querySelector<HTMLElement>('[data-steer]')!;
    const knob = this.touchRoot.querySelector<HTMLElement>('[data-knob]')!;
    const range = () => Math.max(60, pad.clientWidth * 0.32);
    pad.addEventListener('pointerdown', e => {
      this.steerPointer = e.pointerId; this.steerOrigin = e.clientX;
      pad.setPointerCapture(e.pointerId);
      knob.style.left = `${e.clientX - pad.getBoundingClientRect().left}px`;
      pad.classList.add('active');
    });
    pad.addEventListener('pointermove', e => {
      if (e.pointerId !== this.steerPointer) return;
      const d = (e.clientX - this.steerOrigin) / range();
      this.touch.steer = Math.max(-1, Math.min(1, d));
      knob.style.transform = `translate(calc(-50% + ${this.touch.steer * range()}px), -50%)`;
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== this.steerPointer) return;
      this.steerPointer = null; this.touch.steer = 0;
      knob.style.transform = 'translate(-50%, -50%)';
      pad.classList.remove('active');
    };
    pad.addEventListener('pointerup', end);
    pad.addEventListener('pointercancel', end);
    for (const btn of this.touchRoot.querySelectorAll<HTMLElement>('[data-pedal]')) {
      const k = btn.dataset.pedal as 'gas' | 'brake' | 'hand' | 'nitro';
      const set = (v: boolean) => (e: PointerEvent) => {
        e.preventDefault(); this.touch[k] = v; btn.classList.toggle('down', v);
        if (v) btn.setPointerCapture(e.pointerId);
      };
      btn.addEventListener('pointerdown', set(true));
      btn.addEventListener('pointerup', set(false));
      btn.addEventListener('pointercancel', set(false));
    }
  }

  /** Sample all devices; call once per frame. */
  update(dt: number) {
    const k = this.keys, s = this.state;
    const left = k.has('KeyA') || k.has('ArrowLeft'), right = k.has('KeyD') || k.has('ArrowRight');
    const target = (right ? 1 : 0) - (left ? 1 : 0);
    // digital steering: ramp out, snap back faster
    const rate = target === 0 || Math.sign(target) !== Math.sign(this.kbSteer) ? 7 : 3.2;
    this.kbSteer += Math.max(-rate * dt, Math.min(rate * dt, target - this.kbSteer));
    let steer = this.kbSteer;
    let throttle = k.has('KeyW') || k.has('ArrowUp') ? 1 : 0;
    let brake = k.has('KeyS') || k.has('ArrowDown') ? 1 : 0;
    let hand = k.has('Space') ? 1 : 0;
    let nitro = k.has('ShiftLeft') || k.has('ShiftRight');
    // touch
    const t = this.touch;
    if (Math.abs(t.steer) > 0.02) steer = t.steer;
    if (t.gas) throttle = 1;
    if (t.brake) brake = 1;
    if (t.hand) hand = 1;
    if (t.nitro) nitro = true;
    // gamepad (standard mapping)
    const pad = navigator.getGamepads?.().find(p => p && p.connected);
    if (pad) {
      const ax = pad.axes[0] ?? 0;
      if (Math.abs(ax) > 0.12) steer = Math.sign(ax) * Math.pow((Math.abs(ax) - 0.12) / 0.88, 1.4);
      throttle = Math.max(throttle, pad.buttons[7]?.value ?? 0);
      brake = Math.max(brake, pad.buttons[6]?.value ?? 0);
      if (pad.buttons[0]?.pressed || pad.buttons[5]?.pressed) hand = 1;
      if (pad.buttons[1]?.pressed || pad.buttons[4]?.pressed) nitro = true;
      const edge = (i: number, a: Action) => { const p = !!pad.buttons[i]?.pressed; if (p && !this.padPrev[i] && this.enabled) this.fire(a); this.padPrev[i] = p; };
      edge(3, 'camera'); edge(2, 'reset'); edge(9, 'pause'); edge(8, 'garage');
    }
    s.steer = steer; s.throttle = throttle; s.brake = brake; s.handbrake = hand; s.nitro = nitro;
    if (!this.enabled) { s.throttle = s.brake = s.handbrake = 0; s.steer = 0; s.nitro = false; }
  }

  /** Scripted input for headless QA (?demo=1). */
  override(v: Partial<VehicleInput>) { Object.assign(this.state, v); }
}
