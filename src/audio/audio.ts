// WebAudio synth, no samples: engine (detuned saw + square sub through a
// throttle-driven low-pass and soft clipper, pitch from rpm), tire screech
// (band-passed noise by slip), gravel rumble, wind, water splash, nitro
// whoosh, impact thumps and UI chimes. Created on the first user gesture.
import type { VehiclePhysics } from '../vehicle/physics';

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private eng!: { a: OscillatorNode; b: OscillatorNode; c: OscillatorNode; lp: BiquadFilterNode; g: GainNode };
  private tire!: { bp: BiquadFilterNode; g: GainNode };
  private gravel!: { lp: BiquadFilterNode; g: GainNode };
  private wind!: { g: GainNode; lp: BiquadFilterNode };
  private water!: { g: GainNode };
  private nos!: { g: GainNode };
  private noise!: AudioBuffer;
  muted = localStorage.getItem('dk.mute') === '1';
  private active = false;

  /** Call from a user gesture (Drive button / key). */
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain(); this.master.gain.value = this.muted ? 0 : 0.55;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);
    // noise buffer (2 s, looped)
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const loopNoise = () => { const s = ctx.createBufferSource(); s.buffer = this.noise; s.loop = true; s.start(); return s; };
    // engine
    const a = ctx.createOscillator(); a.type = 'sawtooth';
    const b = ctx.createOscillator(); b.type = 'square';
    const c = ctx.createOscillator(); c.type = 'sawtooth'; c.detune.value = 14;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 3;
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(512); for (let i = 0; i < 512; i++) { const x = i / 256 - 1; curve[i] = Math.tanh(x * 2.2); }
    shaper.curve = curve;
    const g = ctx.createGain(); g.gain.value = 0;
    const ga = ctx.createGain(); ga.gain.value = 0.5; const gb = ctx.createGain(); gb.gain.value = 0.35; const gc = ctx.createGain(); gc.gain.value = 0.25;
    a.connect(ga).connect(lp); b.connect(gb).connect(lp); c.connect(gc).connect(lp);
    lp.connect(shaper).connect(g).connect(this.master);
    a.start(); b.start(); c.start();
    this.eng = { a, b, c, lp, g };
    // tires
    const tbp = ctx.createBiquadFilter(); tbp.type = 'bandpass'; tbp.frequency.value = 1100; tbp.Q.value = 6;
    const tg = ctx.createGain(); tg.gain.value = 0;
    loopNoise().connect(tbp).connect(tg).connect(this.master);
    this.tire = { bp: tbp, g: tg };
    // gravel rumble
    const glp = ctx.createBiquadFilter(); glp.type = 'lowpass'; glp.frequency.value = 380;
    const gg = ctx.createGain(); gg.gain.value = 0;
    loopNoise().connect(glp).connect(gg).connect(this.master);
    this.gravel = { lp: glp, g: gg };
    // wind
    const wlp = ctx.createBiquadFilter(); wlp.type = 'lowpass'; wlp.frequency.value = 700;
    const wg = ctx.createGain(); wg.gain.value = 0;
    loopNoise().connect(wlp).connect(wg).connect(this.master);
    this.wind = { g: wg, lp: wlp };
    // water
    const whp = ctx.createBiquadFilter(); whp.type = 'bandpass'; whp.frequency.value = 2400; whp.Q.value = 0.8;
    const wag = ctx.createGain(); wag.gain.value = 0;
    loopNoise().connect(whp).connect(wag).connect(this.master);
    this.water = { g: wag };
    // nitro
    const nhp = ctx.createBiquadFilter(); nhp.type = 'highpass'; nhp.frequency.value = 3000;
    const ng = ctx.createGain(); ng.gain.value = 0;
    loopNoise().connect(nhp).connect(ng).connect(this.master);
    this.nos = { g: ng };
  }

  setMuted(m: boolean) {
    this.muted = m; localStorage.setItem('dk.mute', m ? '1' : '0');
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.55, this.ctx.currentTime, 0.05);
  }

  /** Driving loops on/off (pause, garage). */
  setActive(on: boolean) {
    this.active = on;
    if (!this.ctx) return;
    if (!on) for (const g of [this.eng.g, this.tire.g, this.gravel.g, this.wind.g, this.water.g, this.nos.g]) g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.06);
  }

  update(ph: VehiclePhysics, throttle: number, surface: string, splash: number) {
    const ctx = this.ctx; if (!ctx || !this.active) return;
    const t = ctx.currentTime, k = 0.05;
    const f0 = 28 + (ph.rpm / 60) * 1.5 * (ph.nitroActive ? 1.06 : 1);
    this.eng.a.frequency.setTargetAtTime(f0, t, 0.03);
    this.eng.b.frequency.setTargetAtTime(f0 * 0.5, t, 0.03);
    this.eng.c.frequency.setTargetAtTime(f0 * 2, t, 0.03);
    this.eng.lp.frequency.setTargetAtTime(380 + throttle * 2200 + ph.rpm * 0.18, t, k);
    this.eng.g.gain.setTargetAtTime(0.12 + throttle * 0.16, t, k);
    const slip = Math.max(ph.sliding, Math.min(1, ph.wheelspin), Math.min(1, Math.max(0, Math.abs(ph.driftAngle) - 0.14) * 2.5));
    const speed = ph.speed, onTarmac = surface === 'asphalt';
    this.tire.g.gain.setTargetAtTime(onTarmac && speed > 2 ? slip * 0.22 : 0, t, k);
    this.tire.bp.frequency.setTargetAtTime(900 + slip * 500 + speed * 6, t, k);
    this.gravel.g.gain.setTargetAtTime(!onTarmac && surface !== 'water' ? Math.min(0.35, speed / 70 + slip * 0.15) : 0, t, k);
    this.wind.g.gain.setTargetAtTime(Math.min(0.18, (speed / 70) ** 2 * 0.18), t, k);
    this.wind.lp.frequency.setTargetAtTime(400 + speed * 18, t, k);
    this.water.g.gain.setTargetAtTime(splash * 0.4, t, 0.04);
    this.nos.g.gain.setTargetAtTime(ph.nitroActive ? 0.12 : 0, t, 0.05);
  }

  private tone(freq: number, dur: number, type: OscillatorType, vol: number, delay = 0, slideTo?: number) {
    const ctx = this.ctx; if (!ctx) return;
    const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + delay;
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + dur + 0.05);
  }
  private burst(dur: number, freq: number, vol: number, type: BiquadFilterType = 'lowpass') {
    const ctx = this.ctx; if (!ctx) return;
    const s = ctx.createBufferSource(); s.buffer = this.noise;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    const g = ctx.createGain(), t = ctx.currentTime;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(this.master); s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }

  impact(strength: number) { this.burst(0.25 + strength * 0.3, 500 + strength * 900, 0.25 + strength * 0.5); this.tone(70, 0.25, 'sine', 0.3 * strength + 0.05, 0, 40); }
  smash(kind: string) { this.burst(0.18, kind === 'crate' || kind === 'fence' ? 1800 : 900, 0.3, kind === 'crate' ? 'bandpass' : 'lowpass'); }
  gate() { this.tone(880, 0.18, 'triangle', 0.18); this.tone(1320, 0.28, 'triangle', 0.16, 0.08); }
  bank() { [660, 880, 1100].forEach((f, i) => this.tone(f, 0.22, 'sine', 0.16, i * 0.06)); }
  lost() { this.tone(300, 0.4, 'sawtooth', 0.1, 0, 120); }
  tick(final = false) { this.tone(final ? 1046 : 523, final ? 0.5 : 0.16, 'square', 0.08); }
  mult() { this.tone(1200, 0.08, 'sine', 0.08); }
}
