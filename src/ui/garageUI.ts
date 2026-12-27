// Garage overlay: car info, segmented stat bars, paint swatches + finish,
// car strip, quality switch, drive button. Pure DOM; emits intents.
import { CARS, type CarSpec } from '../assets/catalog';
import type { Finish } from '../assets/carModel';
import type { TierName } from '../core/quality';
import type { BiomeId } from '../world/world';

export interface GarageIntents {
  select(index: number): void;
  paint(hex: string, finish: Finish): void;
  drive(): void;
  quality(t: TierName): void;
  world(id: BiomeId): void;
}

const $ = <T extends HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)!;
const SEGMENTS = 10;

export class GarageUI {
  private root = $('#garage');
  private index = 0;
  private paintHex = '';
  private finish: Finish = 'metallic';

  constructor(private intents: GarageIntents) {
    const strip = $('.g-strip-cars', this.root);
    strip.innerHTML = CARS.map((c, i) =>
      `<button class="g-tab" role="tab" data-i="${i}" aria-label="${c.name}"><span class="g-tab-n">${String(i + 1).padStart(2, '0')}</span><span class="g-tab-name">${c.name}</span></button>`).join('');
    strip.addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('.g-tab');
      if (b) this.intents.select(+b.dataset.i!);
    });
    $('[data-prev]', this.root).addEventListener('click', () => this.intents.select((this.index + CARS.length - 1) % CARS.length));
    $('[data-next]', this.root).addEventListener('click', () => this.intents.select((this.index + 1) % CARS.length));
    $('.g-drive', this.root).addEventListener('click', () => this.intents.drive());
    $('.g-finish', this.root).addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-finish]');
      if (!b) return;
      this.finish = b.dataset.finish as Finish;
      this.renderFinish();
      this.intents.paint(this.paintHex, this.finish);
    });
    $('.g-swatches', this.root).addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-hex]');
      if (!b) return;
      this.paintHex = b.dataset.hex!;
      this.renderSwatches(CARS[this.index]);
      this.intents.paint(this.paintHex, this.finish);
    });
    $('.g-quality', this.root).addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-q]');
      if (b) this.intents.quality(b.dataset.q as TierName);
    });
    $('.g-world', this.root).addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-world]');
      if (b) this.intents.world(b.dataset.world as BiomeId);
    });
    addEventListener('keydown', e => {
      if (this.root.hidden) return;
      if (e.code === 'ArrowRight' || e.code === 'KeyD') this.intents.select((this.index + 1) % CARS.length);
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') this.intents.select((this.index + CARS.length - 1) % CARS.length);
      if (e.code === 'Enter') this.intents.drive();
    });
  }

  show(v: boolean) { this.root.hidden = !v; }

  setQuality(t: TierName) {
    for (const b of this.root.querySelectorAll<HTMLElement>('[data-q]')) b.setAttribute('aria-pressed', String(b.dataset.q === t));
  }

  setWorld(id: BiomeId) {
    for (const b of this.root.querySelectorAll<HTMLElement>('[data-world]')) b.setAttribute('aria-pressed', String(b.dataset.world === id));
  }

  setLoading(on: boolean, frac = 0) {
    const el = $('.g-loading', this.root);
    el.hidden = !on;
    el.style.setProperty('--p', String(frac));
    $('.g-drive', this.root).toggleAttribute('disabled', on);
  }

  /** Show a car's info; paint/finish restore from the saved choice. */
  setCar(index: number, paintHex: string, finish: Finish) {
    this.index = index; this.paintHex = paintHex; this.finish = finish;
    const c = CARS[index];
    $('.g-idx', this.root).textContent = `${String(index + 1).padStart(2, '0')} / ${String(CARS.length).padStart(2, '0')}`;
    $('.g-cls', this.root).textContent = c.cls;
    $('.g-name', this.root).textContent = c.name;
    $('.g-meta', this.root).innerHTML = [c.drive, `${c.stats.mass.toLocaleString()} kg`, `${c.stats.top_kmh} km/h`, c.rhd ? 'RHD' : 'LHD', `${Math.round(c.tris / 1000)}k polys`]
      .map(s => `<span>${s}</span>`).join('');
    const rows: [string, number][] = [['Power', c.stats.power], ['Grip', c.stats.grip], ['Drift', c.stats.drift], ['Weight', c.stats.weight]];
    $('.g-stats', this.root).innerHTML = rows.map(([label, v]) => {
      const on = Math.round(v * SEGMENTS);
      const segs = Array.from({ length: SEGMENTS }, (_, i) => `<i${i < on ? ' class="on"' : ''}></i>`).join('');
      return `<div class="g-stat"><span class="g-stat-l">${label}</span><span class="g-bar" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(v * 100)}" aria-label="${label}">${segs}</span><span class="g-stat-v">${Math.round(v * 100)}</span></div>`;
    }).join('');
    this.renderSwatches(c);
    this.renderFinish();
    for (const t of this.root.querySelectorAll<HTMLElement>('.g-tab')) t.setAttribute('aria-selected', String(+t.dataset.i! === index));
    const card = $('.g-card', this.root);
    card.classList.remove('swap'); void card.offsetWidth; card.classList.add('swap');
  }

  private renderSwatches(c: CarSpec) {
    $('.g-swatches', this.root).innerHTML = c.swatches.map((hex, i) =>
      `<button class="g-sw" data-hex="${hex}" style="--c:${hex}" aria-label="${i === 0 ? 'Factory' : 'Paint'} ${hex}" aria-pressed="${hex === this.paintHex}"></button>`).join('');
  }
  private renderFinish() {
    for (const b of this.root.querySelectorAll<HTMLElement>('[data-finish]')) b.setAttribute('aria-pressed', String(b.dataset.finish === this.finish));
  }
}
