// One 90-second run: countdown, drift chain scoring (angle x speed x
// multiplier, tandem bonus near a rival), bank after a clean exit, lose
// on a hard crash or a spin, gates add time, smashes add points.
// Pure logic — the HUD and audio read `events` each frame.

export type RunEvent =
  | { type: 'tick'; n: number } | { type: 'go' } | { type: 'end' }
  | { type: 'gate'; time: number } | { type: 'bank'; pts: number } | { type: 'lost'; pts: number }
  | { type: 'smash'; pts: number; label: string } | { type: 'mult'; mult: number };

export interface DriftSample { angleDeg: number; kmh: number; speed: number; inWater: boolean; nearRival: number }

export const RUN_SECONDS = 90;
const GRACE = 1.8;

export class Session {
  state: 'countdown' | 'running' | 'finished' = 'countdown';
  countdown = 3.2;
  time = RUN_SECONDS;
  score = 0;
  chain = 0;
  mult = 1;
  tandem = false;
  /** 0..1 how close the chain is to banking (grace progress). */
  bankProgress = 0;
  stats = { bestChain: 0, gates: 0, smashes: 0, topKmh: 0, driftMetres: 0, banked: 0, lost: 0 };
  events: RunEvent[] = [];
  private chainT = 0;
  private grace = 0;
  private lastTick = 4;

  constructor(readonly gateBonus: number) {}

  get running() { return this.state === 'running'; }

  update(dt: number, s: DriftSample) {
    this.events.length = 0;
    if (this.state === 'countdown') {
      this.countdown -= dt;
      const n = Math.ceil(this.countdown);
      if (n < this.lastTick && n >= 1) { this.events.push({ type: 'tick', n }); this.lastTick = n; }
      if (this.countdown <= 0) { this.state = 'running'; this.events.push({ type: 'go' }); }
      return;
    }
    if (this.state !== 'running') return;
    this.time -= dt;
    this.stats.topKmh = Math.max(this.stats.topKmh, s.kmh);
    const drifting = s.angleDeg >= 10 && s.angleDeg < 120 && s.kmh >= 25 && !s.inWater;
    if (s.angleDeg >= 120 && s.kmh > 8 && this.chain > 0) this.lose();
    if (drifting) {
      this.chainT += dt; this.grace = 0;
      const m = Math.min(5, 1 + Math.floor(this.chainT / 2.5) * 0.5);
      if (m !== this.mult) { this.mult = m; this.events.push({ type: 'mult', mult: m }); }
      this.tandem = s.nearRival < 9;
      const base = (Math.min(s.angleDeg, 70) - 6) * (s.kmh / 12) * 1.1;
      this.chain += base * this.mult * (this.tandem ? 1.5 : 1) * dt;
      this.stats.driftMetres += s.speed * dt;
    } else {
      this.tandem = false;
      if (this.chain > 0) {
        this.grace += dt;
        if (this.grace > GRACE) this.bank();
      }
    }
    this.bankProgress = this.chain > 0 ? Math.min(1, this.grace / GRACE) : 0;
    if (this.time <= 0) {
      this.time = 0;
      if (this.chain > 0) this.bank();
      this.state = 'finished';
      this.events.push({ type: 'end' });
    }
  }

  private bank() {
    const pts = Math.round(this.chain);
    this.score += pts;
    this.stats.bestChain = Math.max(this.stats.bestChain, pts);
    this.stats.banked++;
    this.events.push({ type: 'bank', pts });
    this.reset();
  }
  private lose() {
    const pts = Math.round(this.chain);
    this.stats.lost++;
    this.events.push({ type: 'lost', pts });
    this.reset();
  }
  private reset() { this.chain = 0; this.mult = 1; this.chainT = 0; this.grace = 0; this.bankProgress = 0; }

  /** Hard impact while chaining loses the chain. */
  crash(strength: number) { if (this.running && this.chain > 0 && strength > 0.28) this.lose(); }

  gate() {
    if (!this.running) return;
    this.time += this.gateBonus;
    this.stats.gates++;
    if (this.chain > 0) this.chain += 300 * this.mult; else this.score += 300;
    this.events.push({ type: 'gate', time: this.gateBonus });
  }

  smash(pts: number, label: string) {
    if (!this.running) return;
    this.stats.smashes++;
    const v = this.chain > 0 ? pts * this.mult : pts;
    if (this.chain > 0) this.chain += v; else this.score += v;
    this.events.push({ type: 'smash', pts: Math.round(v), label });
  }
}
