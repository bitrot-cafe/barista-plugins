// The games dles reads, and the parser for score posts. Adding a game is one entry in GAMES.

export type Game = {
  /** Stored key; with editions, the edition is appended: `boreen-us`. */
  id: string;
  name: string;
  /** A line that starts a result; named groups: `n` (the puzzle number) and, for editions, `flag`. */
  header: RegExp;
  /** The first non-empty line after the header; group 1 is the score. */
  score: RegExp;
  better: 'high' | 'low';
  /** Shown after the score: "485 miles". */
  unit?: string;
};

export const GAMES: Game[] = [
  { id: 'krillion', name: 'Krillion', header: /^krillion\s*#\s*(?<n>\d+)/iu, score: /^(\d[\d,]*)\s*$/u, better: 'high' },
  {
    id: 'boreen',
    name: 'Boreen',
    // A flag in front is the country edition (🇺🇸 Boreen #025): ranked separately.
    header: /^(?:(?<flag>[\u{1F1E6}-\u{1F1FF}]{2})\s*)?boreen\s*#\s*(?<n>\d+)/iu,
    score: /^(\d[\d,]*)\s*miles?\b/iu,
    better: 'high',
    unit: 'miles',
  },
];

export type Result = { game: string; puzzle: number; score: number };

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
  const unit = gameOf(key)?.unit;
  return `${score.toLocaleString('en-US')}${unit ? ` ${unit}` : ''}`;
};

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
      const m = game.header.exec(lines[i]);
      if (!m?.groups) continue;
      let j = i + 1;
      while (j < lines.length && !lines[j]) j++;
      const s = j < lines.length ? game.score.exec(lines[j]) : null;
      if (!s) break;
      const key = m.groups.flag ? `${game.id}-${flagLetters(m.groups.flag)}` : game.id;
      const score = Number(s[1].replace(/,/g, ''));
      if (Number.isFinite(score) && !results.some((r) => r.game === key))
        results.push({ game: key, puzzle: Number(m.groups.n), score });
      break;
    }
  }
  return results;
}
