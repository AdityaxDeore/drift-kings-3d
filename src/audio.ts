// Synthesized WebAudio: engine (saw+square through lowpass), drift screech
// (bandpassed noise), nitro whoosh (highpassed noise), gate chime, crash
// thud, countdown beeps. Everything starts on a user gesture.

export class GameAudio {
  private ctx: AudioContext | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private screechGain: GainNode | null = null;
  private screechFilter: BiquadFilterNode | null = null;
  private nitroGain: GainNode | null = null;

  ensure() {
    if (this.ctx) { void this.ctx.resume(); return; }
    try {
      const ctx = new AudioContext();
      this.ctx = ctx;
      const master = ctx.createGain(); master.gain.value = 0.9; master.connect(ctx.destination);

      // engine
      this.engineOsc = ctx.createOscillator(); this.engineOsc.type = 'sawtooth';
      this.engineOsc2 = ctx.createOscillator(); this.engineOsc2.type = 'square';
      this.engineFilter = ctx.createBiquadFilter();
      this.engineFilter.type = 'lowpass'; this.engineFilter.frequency.value = 850;
      this.engineGain = ctx.createGain(); this.engineGain.gain.value = 0;
      this.engineOsc.connect(this.engineFilter); this.engineOsc2.connect(this.engineFilter);
      this.engineFilter.connect(this.engineGain); this.engineGain.connect(master);
      this.engineOsc.start(); this.engineOsc2.start();

      // shared noise buffer
      const len = ctx.sampleRate * 2;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      const mkNoise = (type: BiquadFilterType, freq: number, q: number) => {
        const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
        const filter = ctx.createBiquadFilter(); filter.type = type;
        filter.frequency.value = freq; filter.Q.value = q;
        const gain = ctx.createGain(); gain.gain.value = 0;
        src.connect(filter); filter.connect(gain); gain.connect(master); src.start();
        return { filter, gain };
      };
      const screech = mkNoise('bandpass', 1400, 6);
      this.screechFilter = screech.filter; this.screechGain = screech.gain;
      const nitro = mkNoise('highpass', 2400, 0.8);
      this.nitroGain = nitro.gain;
    } catch { /* audio unavailable — game continues silently */ }
  }

  /** rpm01: 0..1 engine load, drift01: slide intensity, nitroOn, racing */
  update(rpm01: number, drift01: number, nitroOn: boolean, racing: boolean, time: number) {
    if (!this.ctx || !this.engineOsc || !this.engineOsc2 || !this.engineGain || !this.engineFilter) return;
    const t = this.ctx.currentTime;
    const rpm = 52 + rpm01 * 210;
    this.engineOsc.frequency.setTargetAtTime(rpm, t, 0.05);
    this.engineOsc2.frequency.setTargetAtTime(rpm * 0.5 + 3, t, 0.05);
    this.engineFilter.frequency.setTargetAtTime(600 + rpm01 * 2200, t, 0.08);
    this.engineGain.gain.setTargetAtTime(racing ? 0.030 + rpm01 * 0.045 : 0.012, t, 0.1);
    if (this.screechGain && this.screechFilter) {
      const wobble = 1 + Math.sin(time * 31) * 0.08;
      this.screechFilter.frequency.setTargetAtTime(1250 * wobble + drift01 * 650, t, 0.05);
      this.screechGain.gain.setTargetAtTime(drift01 * 0.055, t, 0.06);
    }
    if (this.nitroGain)
      this.nitroGain.gain.setTargetAtTime(nitroOn ? 0.05 : 0, t, nitroOn ? 0.05 : 0.18);
  }

  private blip(freq: number, dur: number, type: OscillatorType, gain: number, when = 0) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + when;
    const osc = this.ctx.createOscillator(); osc.type = type; osc.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g); g.connect(this.ctx.destination);
    osc.start(t0); osc.stop(t0 + dur + 0.02);
  }
  beep(final: boolean) { this.blip(final ? 1320 : 660, final ? 0.45 : 0.22, 'square', 0.06); }
  gate(drifting: boolean) {
    this.blip(880, 0.16, 'sine', 0.09);
    this.blip(1318, 0.22, 'sine', 0.09, 0.09);
    if (drifting) this.blip(1760, 0.3, 'sine', 0.09, 0.18);
  }
  bank() { this.blip(1046, 0.14, 'triangle', 0.07); this.blip(1568, 0.2, 'triangle', 0.06, 0.07); }
  crash() {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime;
    const osc = this.ctx.createOscillator(); osc.type = 'sine';
    osc.frequency.setValueAtTime(120, t0);
    osc.frequency.exponentialRampToValueAtTime(38, t0 + 0.28);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.22, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.32);
    osc.connect(g); g.connect(this.ctx.destination);
    osc.start(t0); osc.stop(t0 + 0.36);
  }
}
