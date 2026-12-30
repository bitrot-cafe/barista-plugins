// The names of a day's Daily Orbs categories. They aren't in the share text, so they're read from the address the
// site itself loads its lineup from (not a documented API: it may change, and everything works without it).
// Asked once per day played; kept in the plugin's store, the same for every guild.
import type { BotAPI } from 'barista';
import { dateOf, type Lineup, readLineup } from './orbs.js';

const FIRST = 20260417; // the first day the site has
const RETRY = 60 * 60_000;

export function lineups(bot: BotAPI, fetcher: typeof fetch = fetch) {
  const asking = new Map<number, Promise<Lineup | null>>();
  const failed = new Map<number, number>();
  let warned = false;

  async function ask(puzzle: number): Promise<Lineup | null> {
    const date = dateOf(puzzle);
    try {
      const res = await fetcher(`https://api.dailyorbs.com/api/game-day?date=${date}`, {
        headers: { accept: 'application/json', 'user-agent': 'barista-dles' },
        signal: AbortSignal.any([bot.signal, AbortSignal.timeout(10_000)]),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const lineup = readLineup(await res.json(), date);
      if (!lineup) throw new Error("the answer isn't in the form it used to be");
      await bot.store.set(`orbs:${puzzle}`, lineup);
      return lineup;
    } catch (error) {
      if (bot.signal.aborted) return null;
      failed.set(puzzle, Date.now());
      if (!warned) bot.log.warn("Couldn't get Daily Orbs' category names; scores are still recorded", { date, error: (error as Error).message });
      warned = true;
      return null;
    }
  }

  /** A day's lineup, or null (not available now). */
  async function get(puzzle: number): Promise<Lineup | null> {
    const kept = await bot.store.get<Lineup>(`orbs:${puzzle}`);
    if (kept) return kept;
    // A date typed into a post isn't a reason to ask: only days the site can have (its day may start before ours).
    const tomorrow = Number(new Date(Date.now() + 86_400_000).toISOString().slice(0, 10).replace(/-/g, ''));
    if (puzzle < FIRST || puzzle > tomorrow || Date.now() - (failed.get(puzzle) ?? 0) < RETRY) return null;
    let one = asking.get(puzzle);
    if (!one) {
      one = ask(puzzle).finally(() => asking.delete(puzzle));
      asking.set(puzzle, one);
    }
    return one;
  }

  /** The lineups of these days. Missing ones are asked for together (a slow site costs one timeout, not ten), at most 10 per call. */
  async function all(puzzles: number[]): Promise<Map<number, Lineup>> {
    const kept = await bot.store.list<Lineup>('orbs:');
    const out = new Map(kept.map(({ key, value }) => [Number(key.slice(5)), value]));
    const missing = [...new Set(puzzles)].filter((p) => !out.has(p)).sort((a, b) => b - a);
    await Promise.all(
      missing.slice(0, 10).map(async (p) => {
        const lineup = await get(p);
        if (lineup) out.set(p, lineup);
      }),
    );
    return out;
  }

  return { get, all };
}
