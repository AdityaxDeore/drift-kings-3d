// Local leaderboard per biome (localStorage), top 8 runs.
import type { BiomeId } from '../world/world';

export interface Entry { score: number; car: string; chain: number; date: string }
const KEY = (b: BiomeId) => `dk.lb.v2.${b}`;

export function board(b: BiomeId): Entry[] {
  try { const v = JSON.parse(localStorage.getItem(KEY(b)) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}

/** Insert a run; returns its rank (0-based) or -1 if it missed the top 8. */
export function submit(b: BiomeId, e: Entry): number {
  const list = board(b);
  list.push(e);
  list.sort((x, y) => y.score - x.score);
  const top = list.slice(0, 8);
  try { localStorage.setItem(KEY(b), JSON.stringify(top)); } catch { /* storage full / private mode */ }
  return top.indexOf(e);
}
