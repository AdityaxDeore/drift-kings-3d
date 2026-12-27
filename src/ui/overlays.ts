// Pause menu, results screen (score, stats, local leaderboard) and the
// world-building cover. Pure DOM; emits intents to main.
import type { Entry } from '../game/leaderboard';
import type { Session } from '../game/session';

const $ = (id: string) => document.getElementById(id)!;
const fmt = (n: number) => Math.round(n).toLocaleString('en-US');

export type PauseAct = 'resume' | 'restart' | 'camera' | 'quality' | 'sound' | 'garage';
export type ResultAct = 'retry' | 'garage';

export class Overlays {
  private pause = $('pause'); private results = $('results'); private building = $('building');

  constructor(onPause: (a: PauseAct) => void, onResult: (a: ResultAct) => void) {
    this.pause.addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
      if (b) onPause(b.dataset.act as PauseAct);
    });
    this.results.addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
      if (b) onResult(b.dataset.act as ResultAct);
    });
  }

  get paused() { return !this.pause.hidden; }
  get showingResults() { return !this.results.hidden; }

  showPause(on: boolean, world = '', vals?: { cam: string; q: string; snd: string }) {
    this.pause.hidden = !on;
    if (!on) return;
    $('pause-t').textContent = world;
    if (vals) this.setPauseValues(vals);
    this.pause.querySelector<HTMLElement>('.ov-primary')?.focus();
  }

  setPauseValues(v: { cam: string; q: string; snd: string }) {
    for (const [k, val] of Object.entries(v)) { const el = this.pause.querySelector(`[data-v="${k}"]`); if (el) el.textContent = val; }
  }

  showResults(on: boolean, data?: { world: string; s: Session; rank: number; board: Entry[]; car: string }) {
    this.results.hidden = !on;
    if (!on || !data) return;
    const { s, rank, board } = data;
    $('res-world').textContent = data.world;
    $('res-t').textContent = rank === 0 ? 'New best run' : 'Run complete';
    $('res-score').textContent = fmt(s.score);
    $('res-rank').textContent = rank >= 0 ? `#${rank + 1} on this device` : '';
    const st = s.stats;
    const rows: [string, string][] = [
      ['Best chain', fmt(st.bestChain)], ['Chains banked', `${st.banked}`], ['Chains lost', `${st.lost}`],
      ['Gates', `${st.gates}`], ['Props smashed', `${st.smashes}`], ['Top speed', `${Math.round(st.topKmh)} km/h`],
    ];
    $('res-stats').innerHTML = rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
    const items = board.map((e, i) => `<li class="${i === rank ? 'me' : ''}"><span>${e.car} · ${e.date}</span><b>${fmt(e.score)}</b></li>`);
    while (items.length < 5) items.push('<li class="empty"><span>—</span><b></b></li>');
    $('res-board').innerHTML = items.join('');
    this.results.querySelector<HTMLElement>('.ov-primary')?.focus();
  }

  showBuilding(on: boolean, title = '') {
    this.building.hidden = !on;
    if (title) $('building-t').textContent = title;
  }
}
