// Rankings and running stats, from the stored records. Pure: no bot, no storage.
import { gameOf } from './games.js';
import type { Orbs } from './orbs.js';

/** A stored result: `r:<game>:<puzzle, 6 digits>` under the player, `{ score, messageId, at }`. */
export type Stored = { score: number; messageId: string; at: number; orbs?: Orbs };
export type Rec = { userId: string; game: string; puzzle: number; score: number; at: number; orbs?: Orbs };

export const recordKey = (game: string, puzzle: number) => `r:${game}:${String(puzzle).padStart(6, '0')}`;

/** The store's `{ userId, key, value }` rows as records (keys that don't parse are skipped). */
export function toRecs(rows: { userId: string; key: string; value: Stored }[]): Rec[] {
  const recs: Rec[] = [];
  for (const { userId, key, value } of rows) {
    const m = /^r:(.+):(\d+)$/.exec(key);
    if (!m || typeof value?.score !== 'number') continue;
    recs.push({ userId, game: m[1], puzzle: Number(m[2]), score: value.score, at: value.at, ...(value.orbs ? { orbs: value.orbs } : {}) });
  }
  return recs;
}

/** `YYYY-MM-DD` of a time, in a zone. */
export const dateIn = (ms: number, timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);

/** The day before a `YYYY-MM-DD`. */
export function dayBefore(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

/**
 * Each game's puzzle for a day: the one posted most that day (posts for an older or a newer puzzle are a
 * minority). A tie: the higher number.
 */
export function puzzlesOn(recs: Rec[], date: string, timeZone: string): Map<string, number> {
  const counts = new Map<string, Map<number, number>>();
  for (const r of recs) {
    if (dateIn(r.at, timeZone) !== date) continue;
    const byPuzzle = counts.get(r.game) ?? new Map<number, number>();
    byPuzzle.set(r.puzzle, (byPuzzle.get(r.puzzle) ?? 0) + 1);
    counts.set(r.game, byPuzzle);
  }
  const out = new Map<string, number>();
  for (const [game, byPuzzle] of counts) {
    const [puzzle] = [...byPuzzle].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
    out.set(game, puzzle);
  }
  return out;
}

const better = (game: string) => (gameOf(game)?.better === 'low' ? (a: number, b: number) => a - b : (a: number, b: number) => b - a);

export type Placed = { userId: string; score: number; place: number; won: boolean };

/** One puzzle's players, best first. Ties share a place (1, 1, 3) and all tied for first win. */
export function ranking(recs: Rec[], game: string, puzzle: number): Placed[] {
  const cmp = better(game);
  const rows = recs.filter((r) => r.game === game && r.puzzle === puzzle).sort((a, b) => cmp(a.score, b.score));
  return rows.map((r) => {
    const place = rows.findIndex((o) => o.score === r.score) + 1;
    return { userId: r.userId, score: r.score, place, won: place === 1 };
  });
}

export type PlayerStats = { userId: string; days: number; average: number; best: { score: number; puzzle: number }; won: number };

/** Per player, for one game: days played, average, best day (the earliest of a tie), days on top. */
export function playerStats(recs: Rec[], game: string): PlayerStats[] {
  const cmp = better(game);
  const mine = recs.filter((r) => r.game === game);
  const top = new Map<number, number>();
  for (const r of mine) {
    const t = top.get(r.puzzle);
    if (t === undefined || cmp(r.score, t) < 0) top.set(r.puzzle, r.score);
  }
  const byUser = new Map<string, Rec[]>();
  for (const r of mine) byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), r]);
  return [...byUser].map(([userId, list]) => {
    const sorted = [...list].sort((a, b) => cmp(a.score, b.score) || a.puzzle - b.puzzle);
    return {
      userId,
      days: list.length,
      average: list.reduce((sum, r) => sum + r.score, 0) / list.length,
      best: { score: sorted[0].score, puzzle: sorted[0].puzzle },
      won: list.filter((r) => r.score === top.get(r.puzzle)).length,
    };
  });
}

/** The games with records, in a stable order (the games table's, then editions alphabetically). */
export const gamesIn = (recs: Rec[]) => [...new Set(recs.map((r) => r.game))].sort();
