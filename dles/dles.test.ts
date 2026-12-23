import assert from 'node:assert/strict';
import { test } from 'node:test';
import { labelOf, parse, showScore } from './games.js';
import { dateIn, dayBefore, playerStats, puzzlesOn, ranking, recordKey, toRecs, type Rec } from './stats.js';

const EXAMPLE = `Krillion #160 🦐
415

🐟🦑🦑🏮🦑🦑🦑

🇺🇸 Boreen #025

485 miles
🐈🐇🐇🐈🦝🎅🎅`;

test('parse: both games of the example, the flag as the edition, #025 as 25', () => {
  assert.deepEqual(parse(EXAMPLE), [
    { game: 'krillion', puzzle: 160, score: 415 },
    { game: 'boreen-us', puzzle: 25, score: 485 },
  ]);
  assert.equal(labelOf('boreen-us'), 'Boreen 🇺🇸');
  assert.equal(showScore('boreen-us', 1485), '1,485 miles');
});

test('parse: no flag, markdown, a header without its score, a repeat, chatter', () => {
  assert.deepEqual(parse('**Boreen #7**\n\n12 miles'), [{ game: 'boreen', puzzle: 7, score: 12 }]);
  assert.deepEqual(parse('Krillion #160\nso close today\n415'), [], 'the score must be the next line');
  assert.deepEqual(parse('Krillion #1\n10\nKrillion #1\n99'), [{ game: 'krillion', puzzle: 1, score: 10 }]);
  assert.deepEqual(parse('anyone get krillion today?'), []);
  assert.deepEqual(parse('🇨🇦 Boreen #3\n1,020 miles'), [{ game: 'boreen-ca', puzzle: 3, score: 1020 }]);
});

const DAY = Date.UTC(2026, 11, 22, 15); // 10 AM Eastern
const rec = (userId: string, puzzle: number, score: number, at = DAY, game = 'krillion'): Rec => ({ userId, game, puzzle, score, at });

test('days in a zone; the day before crosses months', () => {
  assert.equal(dateIn(Date.UTC(2026, 11, 23, 3), 'America/New_York'), '2026-12-22'); // 10 PM Eastern
  assert.equal(dayBefore('2027-03-01'), '2027-02-28');
});

test("a day's puzzle is the one posted most that day; late posts don't move it", () => {
  const recs = [rec('a', 160, 1), rec('b', 160, 2), rec('c', 159, 3), rec('d', 161, 1, DAY + 86_400_000)];
  assert.deepEqual([...puzzlesOn(recs, '2026-12-22', 'America/New_York')], [['krillion', 160]]);
  assert.deepEqual([...puzzlesOn([rec('a', 1, 1), rec('b', 2, 1)], '2026-12-22', 'America/New_York')], [['krillion', 2]], 'a tie: the newer');
});

test('ranking: best first, ties share a place and all win', () => {
  const r = ranking([rec('a', 1, 300), rec('b', 1, 415), rec('c', 1, 415), rec('d', 2, 999)], 'krillion', 1);
  assert.deepEqual(
    r.map((p) => [p.userId, p.place, p.won]),
    [
      ['b', 1, true],
      ['c', 1, true],
      ['a', 3, false],
    ],
  );
});

test('stats: average, best day (earliest of a tie), days won (solo days count)', () => {
  const recs = [rec('a', 1, 100), rec('b', 1, 200), rec('a', 2, 300), rec('a', 3, 300), rec('b', 4, 50)];
  const [a, b] = playerStats(recs, 'krillion').sort((x, y) => x.userId.localeCompare(y.userId));
  assert.deepEqual(a, { userId: 'a', days: 3, average: 700 / 3, best: { score: 300, puzzle: 2 }, won: 2 });
  assert.deepEqual(b, { userId: 'b', days: 2, average: 125, best: { score: 200, puzzle: 1 }, won: 2 });
});

test('stored keys round-trip', () => {
  assert.equal(recordKey('boreen-us', 25), 'r:boreen-us:000025');
  assert.deepEqual(toRecs([{ userId: 'u', key: 'r:boreen-us:000025', value: { score: 485, messageId: 'm', at: 1 } }]), [
    { userId: 'u', game: 'boreen-us', puzzle: 25, score: 485, at: 1 },
  ]);
});
