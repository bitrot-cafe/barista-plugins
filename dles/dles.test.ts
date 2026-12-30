import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as fluxer from '@fluxerjs/core';
import factory from './index.js';
import { labelOf, parse, puzzleArg, showPuzzle, showScore } from './games.js';
import { lineups } from './lineup.js';
import { categoryBest, isWin, type Orbs, readLineup, seriesStats, shortDate, winStreak } from './orbs.js';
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

// ---- Daily Orbs ----

const ORBS = `DailyOrbs December 29 2026
https://dailyorbs.com/2026-12-29?utm_source=share
🟠🧡🟠🧡🟠🟢🟢💚🟢🏆💙🔵🔵💙🔵💜🟣💜💜`;
const o = (orange: [number, number], green: [number, number], blue: [number, number], purple: [number, number]): Orbs => ({ orange, green, blue, purple });

test('orbs: the example, on its own and in a post with other games', () => {
  const day = { game: 'orbs', puzzle: 20261229, score: 10, orbs: o([3, 2], [3, 1], [3, 2], [1, 3]) };
  assert.deepEqual(parse(ORBS), [day]);
  assert.deepEqual(parse(`${EXAMPLE}\n\n${ORBS}`).map((r) => r.game), ['krillion', 'boreen-us', 'orbs']);
  assert.equal(showScore('orbs', 10), '10 orbs');
  assert.equal(showScore('orbs', 1), '1 orb');
  assert.equal(recordKey('orbs', 20261229), 'r:orbs:20261229');
  assert.deepEqual(toRecs([{ userId: 'u', key: 'r:orbs:20261229', value: { score: 10, messageId: 'm', at: 1, orbs: day.orbs } }])[0].orbs, day.orbs);
});

test('orbs: a lost day, spaces and variation selectors; not a date, no emoji, or too many: nothing', () => {
  const day = (line: string, date = 'December 29 2026') => parse(`Daily Orbs ${date}\n\n${line}`);
  assert.deepEqual(day('🧡🧡🧡 💚💚💚 💙💙💙 💜💜💜')[0], { game: 'orbs', puzzle: 20261229, score: 0, orbs: o([0, 3], [0, 3], [0, 3], [0, 3]) });
  assert.equal(day('🟠\u{FE0F}🟢')[0].score, 2);
  assert.deepEqual(day('🟠🟠🟠🟠'), []);
  assert.deepEqual(day('🟠 nice'), []);
  assert.deepEqual(day('🏆'), []);
  assert.deepEqual(day('🟠', 'February 30 2026'), []);
  assert.deepEqual(day('🟠', 'Smarch 1 2026'), []);
  assert.deepEqual(parse('DailyOrbs December 29 2026\nhttps://dailyorbs.com/2026-12-29'), [], 'nothing played');
});

test('puzzles shown and typed: numbers, or dates for Daily Orbs', () => {
  assert.equal(showPuzzle('krillion', 160), '#160');
  assert.equal(shortDate(20261229, Date.UTC(2026, 11, 30)), 'Dec 29');
  assert.equal(shortDate(20261229, Date.UTC(2027, 0, 2)), 'Dec 29, 2026');
  assert.equal(puzzleArg('krillion', '#160'), 160);
  assert.equal(puzzleArg('orbs', '2026-12-29'), 20261229);
  assert.ok(Number.isNaN(puzzleArg('orbs', '29')));
  assert.ok(Number.isNaN(puzzleArg('krillion', 'x')));
});

/** The site's answer, as it looks (cut down). */
const answer = (date: string, orange: object) => ({
  dateKey: date,
  puzzles: {
    orange,
    green: { id: 'house-style-ii', title: 'House Style II', series: { id: 'house-style', edition: 2 } },
    blue: { id: 'coast-check', title: 'Coast Check', series: { id: 'coast-check', edition: 1 } },
    purple: { id: 'decathlon', title: 'Decathlon', pairs: ['an answer'] }, // not in a series
  },
});
const readings = (edition: number, roman: string) => ({ id: `r-${edition}`, title: `Readings Material${roman}`, series: { id: 'readings-material', edition } });

test('lineup: series, edition and name; only names kept; an unexpected answer is refused', () => {
  const l = readLineup(answer('2026-12-29', readings(3, ' III')), '2026-12-29')!;
  assert.deepEqual(l.orange, { title: 'Readings Material III', series: 'readings-material', edition: 3, name: 'Readings Material' });
  assert.deepEqual(l.purple, { title: 'Decathlon', series: 'decathlon', edition: 1, name: 'Decathlon' });
  assert.equal(readLineup(answer('2026-12-28', readings(1, '')), '2026-12-29'), null, 'another day');
  assert.equal(readLineup({ error: 'no' }, '2026-12-29'), null);
  assert.equal(readLineup(null, '2026-12-29'), null);
  assert.equal(readLineup(answer('2026-12-29', { title: 5 }), '2026-12-29'), null);
  assert.equal(readLineup(answer('2026-12-29', { id: 'x', title: '**[x](y)** @everyone' }), '2026-12-29')!.orange.title, 'x(y) everyone');
});

test('category stats: series across sequels, best first; a day without a lineup is left out; ties in a category', () => {
  const known = new Map([
    [20261201, readLineup(answer('2026-12-01', readings(2, ' II')), '2026-12-01')!],
    [20261229, readLineup(answer('2026-12-29', readings(3, ' III')), '2026-12-29')!],
  ]);
  const days = [
    { userId: 'a', puzzle: 20261229, orbs: o([3, 0], [1, 3], [3, 1], [0, 3]) },
    { userId: 'a', puzzle: 20261201, orbs: o([1, 3], [2, 3], [3, 0], [0, 3]) },
    { userId: 'a', puzzle: 20261230, orbs: o([3, 0], [3, 0], [3, 0], [3, 0]) },
  ];
  const s = seriesStats(days, known);
  assert.deepEqual(s.map((x) => [x.name, x.orbs, x.hearts]), [['Coast Check', 3, 0.5], ['Readings Material', 2, 1.5], ['House Style', 1.5, 3], ['Decathlon', 0, 3]]);
  assert.deepEqual(s[1].plays.map((p) => [p.edition, p.orbs]), [[2, 1], [3, 3]]);
  const best = categoryBest([days[0], { userId: 'b', puzzle: 20261229, orbs: o([3, 2], [2, 0], [0, 3], [0, 3]) }]);
  assert.deepEqual(best.orange, { orbs: 3, userIds: ['a', 'b'] }, 'hearts don’t break a tie');
  assert.deepEqual(best.green.userIds, ['b']);
  assert.deepEqual(best.purple, { orbs: 0, userIds: [] });
});

test('lineups: asked once per day and kept; a failure is told once and not retried at once; impossible dates never asked', async () => {
  const kept = new Map<string, unknown>();
  const warnings: string[] = [];
  const bot = {
    signal: new AbortController().signal,
    log: { warn: (t: string) => warnings.push(t) },
    store: {
      get: async (k: string) => kept.get(k),
      set: async (k: string, v: unknown) => void kept.set(k, v),
      list: async (p: string) => [...kept].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value })),
    },
  } as never;
  const asked: string[] = [];
  let down = false;
  const get = lineups(bot, (async (url: string) => {
    const date = new URL(url).searchParams.get('date')!;
    asked.push(date);
    return down ? new Response('no', { status: 500 }) : Response.json(answer(date, readings(3, ' III')));
  }) as never);
  const [x, y] = await Promise.all([get.get(20261220), get.get(20261220)]);
  assert.equal(x!.orange.edition, 3);
  assert.deepEqual(x, y);
  await get.get(20261220);
  assert.deepEqual(asked, ['2026-12-20'], 'once');
  assert.ok(!JSON.stringify([...kept.values()]).includes('an answer'), 'no answers stored');
  down = true;
  assert.equal(await get.get(20261221), null);
  assert.equal(await get.get(20261221), null);
  assert.equal(await get.get(20261222), null);
  assert.equal(await get.get(20250101), null);
  assert.equal(await get.get(20990101), null);
  assert.deepEqual(asked, ['2026-12-20', '2026-12-21', '2026-12-22']);
  assert.equal(warnings.length, 1);
  assert.deepEqual([...(await get.all([20261220, 20261221])).keys()], [20261220]);
});

test('lineups: missing days are asked for together, at most 10 a call', async () => {
  const bot = {
    signal: new AbortController().signal,
    log: { warn: () => {} },
    store: { get: async () => undefined, set: async () => {}, list: async () => [] },
  } as never;
  let open = 0;
  let most = 0;
  const days = lineups(bot, (async () => {
    most = Math.max(most, ++open);
    await new Promise((r) => setTimeout(r, 10));
    open--;
    return new Response('no', { status: 500 });
  }) as never);
  await days.all(Array.from({ length: 15 }, (_, i) => 20261201 + i));
  assert.equal(most, 10);
});

test('orbs: 6 win the day; the streak ends at a loss, a missed day, or not playing', () => {
  const won = o([3, 0], [3, 1], [0, 3], [0, 3]);
  const lost = o([3, 0], [2, 3], [0, 3], [0, 3]);
  assert.equal(isWin(won), true);
  assert.equal(isWin(lost), false);
  const days = (...list: [number, Orbs][]) => list.map(([puzzle, orbs]) => ({ userId: 'a', puzzle, orbs }));
  assert.equal(winStreak(days([20270101, won], [20261230, won], [20261231, won], [20261229, lost]), 20270101), 3, 'across a year, any order');
  assert.equal(winStreak(days([20261231, won], [20261230, won]), 20270101), 2, 'today not played yet');
  assert.equal(winStreak(days([20261230, won]), 20270101), 0, 'yesterday missed');
  assert.equal(winStreak(days([20261231, won], [20261229, won]), 20261231), 1);
  assert.equal(winStreak(days([20261231, lost], [20261230, won]), 20261231), 0);
});

test('remove: a mention, an ID or a plain name; boreen for the one edition posted; says what it could not read', async () => {
  const G = '700000000000000001';
  const TEST = '700000000000000011';
  const OTHER = '700000000000000012';
  const rows = new Map<string, unknown>();
  const store = (user = '') => ({
    get: async (key: string) => rows.get(`${user}|${key}`) ?? null,
    delete: async (key: string) => rows.delete(`${user}|${key}`),
    list: async (prefix: string) =>
      [...rows].filter(([k]) => k.startsWith(`${user}|${prefix}`)).map(([k, value]) => ({ key: k.slice(user.length + 1), value })),
    listUsers: async (prefix: string) =>
      [...rows].map(([k, value]) => ({ userId: k.split('|')[0], key: k.split('|')[1], value })).filter((r) => r.key.startsWith(prefix)),
    guild: () => store(),
    user: (id: string) => store(id),
  });
  const bot = { fluxer, store: store(), config: { get: () => undefined }, log: { warn() {}, info() {} }, jobs: {} };
  const plugin = await factory(bot as never);
  const command = plugin.commands[0].subcommands!.find((c) => c.name === 'remove')!;
  const names: Record<string, string> = { [TEST]: 'Test', [OTHER]: 'Two Words' };
  const member = (id: string) => ({ id, displayName: names[id], nick: null, user: { id, username: names[id], globalName: null } });
  const guild = { id: G, members: { get: member, resolve: async (id: string) => member(id), fetch: async (id: string) => member(id) } };
  const client = {
    guilds: { get: () => guild, resolve: async () => guild },
    users: { get: (id: string) => member(id).user, resolve: async (id: string) => member(id).user },
  };
  const run = async (text: string) => {
    const said: string[] = [];
    const ctx = {
      args: text.split(/\s+/),
      guildId: G,
      client,
      guild: async () => guild,
      usage: async () => void said.push('usage'),
      reply: async (t: string) => void said.push(t),
      menu: () => ({
        confirm: async () => true,
        done: async (m: { embeds: { data: { title: string; description: string } }[] }) => {
          const { title, description } = m.embeds[0]!.data;
          said.push(`${title}: ${description}`);
        },
      }),
    };
    await command.run!(ctx as never);
    return said.join();
  };
  const post = (user: string, game: string, puzzle: number) => rows.set(`${user}|${recordKey(game, puzzle)}`, { score: 70, messageId: '1', at: 0 });
  for (const who of ['@Test', 'test', `<@${TEST}>`, TEST]) {
    for (const game of ['boreen', 'boreen-us']) {
      post(TEST, 'boreen-us', 32);
      assert.match(await run(`${who} ${game} 32`), /^Result deleted: Test's Boreen .* #32 \(70 miles\)/, `${who} ${game}`);
      assert.equal(rows.size, 0);
    }
  }
  post(OTHER, 'boreen-us', 32);
  post(OTHER, 'boreen-gb', 32);
  assert.match(await run('@Two Words boreen 32'), /more than one edition: use `boreen-us` or `boreen-gb`/);
  assert.match(await run('@Two Words boreen 31'), /no result for Boreen #31/);
  assert.match(await run('@Nobody boreen 32'), /can't tell who that is/);
  assert.match(await run('@Test borin 32'), /don't know the game `borin`/);
  assert.match(await run('@Test orbs 32'), /its date/);
  assert.equal(await run('@Test 32'), 'usage');
});
