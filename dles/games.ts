// The games dles reads, and the parser for score posts. Adding a game is one entry in GAMES.

import { dateOf, numberOf, type Orbs, readDay, shortDate } from './orbs.js';

export type Game = {
  /** Stored key; with editions, the edition is appended: `boreen-us`. Never change it once there are scores. */
  id: string;
  name: string;
  /** The result whose header is `lines[i]`, or null. `numbered` covers "Name #123" with the score below. */
  read: (lines: string[], i: number) => Omit<Result, 'game'> & { flag?: string } | null;
  better: 'high' | 'low';
  /** Shown after the score: "485 miles". */
  unit?: string;
  /** Its puzzles are days, not numbers. */
  dated?: true;
};

/**
 * A game posted as a header line with the puzzle number, then the score on the next non-empty line. `header`'s
 * named groups: `n` (the number) and, for editions, `flag`; `score`'s group 1 is the score.
 */
const numbered =
  (header: RegExp, score: RegExp): Game['read'] =>
  (lines, i) => {
    const m = header.exec(lines[i]);
    if (!m?.groups) return null;
    let j = i + 1;
    while (j < lines.length && !lines[j]) j++;
    const s = j < lines.length ? score.exec(lines[j]) : null;
    return s && { puzzle: Number(m.groups.n), score: Number(s[1].replace(/,/g, '')), flag: m.groups.flag };
  };

export const GAMES: Game[] = [
  { id: 'krillion', name: 'Krillion', read: numbered(/^krillion\s*#\s*(?<n>\d+)/iu, /^(\d[\d,]*)\s*$/u), better: 'high' },
  {
    id: 'boreen',
    name: 'Boreen',
    // A flag in front is the country edition (🇺🇸 Boreen #025): ranked separately.
    read: numbered(/^(?:(?<flag>[\u{1F1E6}-\u{1F1FF}]{2})\s*)?boreen\s*#\s*(?<n>\d+)/iu, /^(\d[\d,]*)\s*miles?\b/iu),
    better: 'high',
    unit: 'miles',
  },
  { id: 'orbs', name: 'Daily Orbs', read: readDay, better: 'high', unit: 'orbs', dated: true },
];

export type Result = { game: string; puzzle: number; score: number; orbs?: Orbs };

const A = 0x1f1e6; // regional indicator A
const flagLetters = (flag: string) =>
  [...flag].map((c) => String.fromCharCode((c.codePointAt(0) ?? A) - A + 97)).join('');
const flagOf = (letters: string) => [...letters].map((c) => String.fromCodePoint(c.charCodeAt(0) - 97 + A)).join('');

/** The game behind a stored key (`boreen-us` → Boreen). */
export function gameOf(key: string): Game | undefined {
  return GAMES.find((g) => key === g.id || key.startsWith(`${g.id}-`));
}

/** How a stored key reads: `Boreen 🇺🇸`, `Krillion`. */
export function labelOf(key: string): string {
  const game = gameOf(key);
  if (!game) return key;
  const edition = key.slice(game.id.length + 1);
  return edition ? `${game.name} ${flagOf(edition)}` : game.name;
}

/** A score as shown: `485 miles`. */
export const showScore = (key: string, score: number) => {
  const unit = score === 1 ? gameOf(key)?.unit?.replace(/s$/, '') : gameOf(key)?.unit;
  return `${score.toLocaleString('en-US')}${unit ? ` ${unit}` : ''}`;
};

/** A puzzle as shown: `#160`, or `Dec 29` for a game with a puzzle per date. */
export const showPuzzle = (key: string, puzzle: number) => (gameOf(key)?.dated ? shortDate(puzzle) : `#${puzzle}`);

/** A puzzle as typed in a command: `160`, `#160`, or `2026-12-29`. NaN if it isn't one. */
export function puzzleArg(key: string, text: string) {
  if (!gameOf(key)?.dated) return Number(text.replace(/^#/, '') || Number.NaN);
  const n = /^\d{4}-\d{2}-\d{2}$/.test(text) ? numberOf(text) : Number.NaN;
  return dateOf(n) === text ? n : Number.NaN;
}

/** Markdown and stray spacing around a line: `**Krillion #160**` reads as `Krillion #160`. */
const clean = (line: string) => line.replace(/[*_~`>|]/g, '').trim();

/**
 * Every result in a post, in order. A header line starts a block; its first non-empty line must be the
 * score, or the block doesn't count. Emoji grids are ignored. The same game twice: the first one counts.
 */
export function parse(text: string): Result[] {
  const lines = text.split(/\r?\n/).map(clean);
  const results: Result[] = [];
  for (let i = 0; i < lines.length; i++) {
    for (const game of GAMES) {
      const found = game.read(lines, i);
      if (!found) continue;
      const { flag, ...result } = found;
      const key = flag ? `${game.id}-${flagLetters(flag)}` : game.id;
      if (Number.isFinite(result.score) && !results.some((r) => r.game === key)) results.push({ game: key, ...result });
      break;
    }
  }
  return results;
}
