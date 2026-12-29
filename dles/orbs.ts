// Daily Orbs: four categories a day (by color), up to 3 orbs each, 3 hearts each to lose. The share text has the
// orbs won and hearts lost by color; the categories' names come from the site's own lineup (lineup.ts).

export const COLORS = ['orange', 'green', 'blue', 'purple'] as const;
export type Color = (typeof COLORS)[number];
/** Per color: [orbs won, hearts lost]. */
export type Orbs = Record<Color, [number, number]>;

export const ORB: Record<Color, string> = { orange: '🟠', green: '🟢', blue: '🔵', purple: '🟣' };
const HEART: Record<Color, string> = { orange: '🧡', green: '💚', blue: '💙', purple: '💜' };
const MAX = 3;

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const HEADER = /^daily\s*orbs\s+([a-z]+)\s+(\d{1,2}),?\s+(\d{4})\b/iu;

/** A day's puzzle number is its date: 2026-12-29 is 20261229. */
export const numberOf = (date: string) => Number(date.replace(/-/g, ''));
/** 20261229 → `2026-12-29`. */
export const dateOf = (puzzle: number) => String(puzzle).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
/** 20261229 → `Dec 29`, with the year when it isn't this one's. */
export function shortDate(puzzle: number, now = Date.now()) {
  const date = new Date(`${dateOf(puzzle)}T00:00:00Z`);
  const year = date.getUTCFullYear() === new Date(now).getUTCFullYear() ? {} : { year: 'numeric' as const };
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', ...year, timeZone: 'UTC' }).format(date);
}

/** The orbs and hearts in a line, or null if it isn't one of theirs (other text, or more than a day can have). */
export function readOrbs(line: string): Orbs | null {
  const orbs: Orbs = { orange: [0, 0], green: [0, 0], blue: [0, 0], purple: [0, 0] };
  let any = false;
  for (const c of line.replace(/[\s\u{FE0F}]/gu, '')) {
    if (c === '🏆') continue; // where the day was won (6 orbs)
    const color = COLORS.find((k) => ORB[k] === c || HEART[k] === c);
    if (!color) return null;
    orbs[color][ORB[color] === c ? 0 : 1]++;
    any = true;
  }
  return any && COLORS.every((k) => orbs[k][0] <= MAX && orbs[k][1] <= MAX) ? orbs : null;
}

/** Orbs that win a day: where the share text has its 🏆. */
const TO_WIN = 6;
export const isWin = (o: Orbs) => orbTotal(o) >= TO_WIN;

const DAY = 86_400_000;
const dayIndex = (puzzle: number) => Date.parse(`${dateOf(puzzle)}T00:00:00Z`) / DAY;

/**
 * Days won in a row, up to the last one played. A day lost or not played ends it; so does not having played
 * since the day before yesterday (`today`: its puzzle number).
 */
export function winStreak(days: Played[], today: number): number {
  const wins = new Map(days.map((d) => [dayIndex(d.puzzle), isWin(d.orbs)]));
  const last = Math.max(...wins.keys());
  if (last < dayIndex(today) - 1) return 0;
  let n = 0;
  while (wins.get(last - n)) n++;
  return n;
}

export const orbTotal = (o: Orbs) => COLORS.reduce((n, k) => n + o[k][0], 0);
export const heartTotal = (o: Orbs) => COLORS.reduce((n, k) => n + o[k][1], 0);

/** The result whose header is `lines[i]`: the date, then (after the link) the emoji line. */
export function readDay(lines: string[], i: number): { puzzle: number; score: number; orbs: Orbs } | null {
  const m = HEADER.exec(lines[i]);
  const month = m ? MONTHS.indexOf(m[1].toLowerCase()) : -1;
  if (!m || month < 0) return null;
  const date = new Date(Date.UTC(Number(m[3]), month, Number(m[2])));
  if (date.getUTCDate() !== Number(m[2])) return null; // February 30
  let j = i + 1;
  while (j < lines.length && (!lines[j] || /^https?:/i.test(lines[j]))) j++;
  const orbs = j < lines.length ? readOrbs(lines[j]) : null;
  return orbs && { puzzle: numberOf(date.toISOString().slice(0, 10)), score: orbTotal(orbs), orbs };
}

// ---- Categories -----------------------------------------------------------------------------------

/** One day's category. `series` links its sequels; `name` is the series' name, `title` the day's. */
export type Category = { title: string; series: string; name: string; edition: number };
export type Lineup = Record<Color, Category>;

const text = (v: unknown) =>
  typeof v === 'string'
    ? v
        .replace(/[\p{Cc}\u2028\u2029]+/gu, ' ')
        .replace(/[*_~`|<>[\]\\@]/g, '')
        .trim()
        .slice(0, 80)
    : '';

/** The lineup out of the site's answer, or null if it isn't what we expect. Only names are kept, no answers. */
export function readLineup(answer: unknown, date: string): Lineup | null {
  const a = answer as { dateKey?: unknown; puzzles?: Record<string, { id?: unknown; title?: unknown; series?: { id?: unknown; edition?: unknown } }> };
  if (a?.dateKey !== date || typeof a.puzzles !== 'object' || !a.puzzles) return null;
  const out: Partial<Lineup> = {};
  for (const color of COLORS) {
    const p = a.puzzles[color];
    const title = text(p?.title);
    const series = text(p?.series?.id) || text(p?.id);
    if (!title || !series) return null;
    const edition = Number.isInteger(p?.series?.edition) ? (p!.series!.edition as number) : 1;
    // "Readings Material III" is edition 3 of "Readings Material".
    out[color] = { title, series, edition, name: edition > 1 ? title.replace(/\s+([IVXL]+|\d+)$/, '') : title };
  }
  return out as Lineup;
}

export type Played = { userId: string; puzzle: number; orbs: Orbs };

export type SeriesStats = {
  series: string;
  name: string;
  plays: { puzzle: number; edition: number; orbs: number; hearts: number }[];
  /** Mean orbs (0 to 3) and hearts lost. */
  orbs: number;
  hearts: number;
};

/** One player's results by series, best first (orbs, then fewer hearts lost). Days without a lineup are left out. */
export function seriesStats(days: Played[], lineups: Map<number, Lineup>): SeriesStats[] {
  const by = new Map<string, SeriesStats>();
  for (const day of [...days].sort((a, b) => a.puzzle - b.puzzle)) {
    const lineup = lineups.get(day.puzzle);
    if (!lineup) continue;
    for (const color of COLORS) {
      const c = lineup[color];
      const s = by.get(c.series) ?? { series: c.series, name: c.name, plays: [], orbs: 0, hearts: 0 };
      s.name = c.name;
      s.plays.push({ puzzle: day.puzzle, edition: c.edition, orbs: day.orbs[color][0], hearts: day.orbs[color][1] });
      by.set(c.series, s);
    }
  }
  const mean = (ns: number[]) => ns.reduce((a, b) => a + b, 0) / ns.length;
  for (const s of by.values()) {
    s.orbs = mean(s.plays.map((p) => p.orbs));
    s.hearts = mean(s.plays.map((p) => p.hearts));
  }
  return [...by.values()].sort((a, b) => b.orbs - a.orbs || a.hearts - b.hearts || b.plays.length - a.plays.length || a.name.localeCompare(b.name));
}

/** Who did best in each category of a day: the most orbs, everyone tied (none if nobody got one). */
export function categoryBest(days: Played[]): Record<Color, { orbs: number; userIds: string[] }> {
  const best = (color: Color) => {
    const orbs = Math.max(0, ...days.map((d) => d.orbs[color][0]));
    return { orbs, userIds: orbs ? days.filter((d) => d.orbs[color][0] === orbs).map((d) => d.userId) : [] };
  };
  return { orange: best('orange'), green: best('green'), blue: best('blue'), purple: best('purple') };
}
