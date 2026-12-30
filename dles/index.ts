// dles: reads the daily -dle score posts in a channel, records each player's results, posts yesterday's
// rankings every morning, and keeps running stats (average, best day, days on top) per game.
//
// A post is read 30 seconds after it's sent (a job per post): edits until then count, a post deleted by then
// doesn't. A player's first post per puzzle counts. The daily post is a cron job per guild, scheduled when a
// result is recorded (and at setup), so a changed post time applies from the next post in the channel.
import type { Client, Message } from '@fluxerjs/core';
import type { BotAPI, Command, CommandContext, Job, PluginFactory } from 'barista';
import { GAMES, gameOf, labelOf, parse, puzzleArg, showPuzzle, showScore, type Result } from './games.js';
import { lineups } from './lineup.js';
import { categoryBest, COLORS, heartTotal, isWin, numberOf, ORB, type Played, type SeriesStats, seriesStats, shortDate, winStreak } from './orbs.js';
import { dateIn, dayBefore, gamesIn, playerStats, puzzlesOn, ranking, recordKey, toRecs, type Rec, type Stored } from './stats.js';

const EDIT_WINDOW = 30_000;
const MEDALS = ['🥇', '🥈', '🥉'];
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

type PostPayload = { guildId: string; channelId: string; messageId: string; userId: string; text: string; at: number };

const plugin: PluginFactory = (bot) => {
  const { EmbedBuilder, Events, parseUserMention } = bot.fluxer;
  const warned = new Set<string>();
  const warnOnce = (kind: string, text: string, fields?: Record<string, unknown>) => {
    if (warned.has(kind)) return;
    warned.add(kind);
    bot.log.warn(text, fields);
  };

  const cfg = {
    channel: (g: string) => bot.config.get<string>('channel_id', g) || null,
    postChannel: (g: string) => bot.config.get<string>('post_channel_id', g) || cfg.channel(g),
    timezone: (g: string) => bot.config.get<string>('timezone', g) ?? 'America/New_York',
    minDays: (g: string) => bot.config.get<number>('min_days', g) ?? 5,
    orbsCategories: (g: string) => bot.config.get<boolean>('orbs_categories', g) ?? true,
    postTime: (g: string) => {
      const value = bot.config.get<string>('post_time', g) ?? '08:00';
      if (TIME.test(value)) return value;
      warnOnce(`time:${g}`, `post_time "${value}" isn't HH:MM; using 08:00`, { guildId: g });
      return '08:00';
    },
  };

  /** Daily Orbs' category names, by day. */
  const orbsLineups = lineups(bot);

  /** Every recorded result in a guild. */
  const recsOf = async (g: string): Promise<Rec[]> => toRecs(await bot.store.guild(g).listUsers<Stored>('r:'));

  /** One record at a time, so two posts a second apart can't both be "first". */
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>) => {
    const next = chain.then(work, work);
    chain = next.catch(() => {});
    return next;
  };

  // ---- The daily job -----------------------------------------------------------------------------

  const dailyKey = (g: string) => `daily:${g}`;

  /** Schedule (or fix) a guild's daily post. Replaces it only when the time or zone changed. */
  async function ensureDaily(g: string) {
    if (!cfg.channel(g)) return;
    const [hh, mm] = cfg.postTime(g).split(':').map(Number);
    const cron = `${mm} ${hh} * * *`;
    const timezone = cfg.timezone(g);
    const job = await bot.jobs.get(dailyKey(g));
    if (job && !job.gaveUp && job.cron === cron && job.timezone === timezone) return;
    await bot.jobs.schedule('daily', {
      key: dailyKey(g),
      cron,
      timezone,
      maxLate: 6 * 3_600_000,
      ifInterrupted: 'rerun',
      guildId: g,
      payload: { guildId: g },
    });
  }

  /** Names by ID: the member's display name, else their account name, else a mention. */
  function namer(client: Client, g: string) {
    const cache = new Map<string, Promise<string>>();
    const guild = client.guilds.get(g);
    return (id: string) => {
      let name = cache.get(id);
      if (!name) {
        name = (async () => {
          const member = guild ? await guild.members.resolve(id).catch(() => null) : null;
          if (member) return member.displayName;
          const user = await client.users.fetch(id).catch(() => null);
          return user ? (user.globalName ?? user.username) : `<@${id}>`;
        })();
        cache.set(id, name);
      }
      return name;
    };
  }

  /** One puzzle's ranking, as embed text. */
  async function rankingText(recs: Rec[], game: string, puzzle: number, name: (id: string) => Promise<string>) {
    const lines: string[] = [];
    for (const p of ranking(recs, game, puzzle))
      lines.push(`${MEDALS[p.place - 1] ?? `**${p.place}.**`} ${await name(p.userId)}: ${showScore(game, p.score)}${p.won ? ' 🏆' : ''}`);
    return lines.join('\n');
  }

  /** The running leaders of a game, one line: most days on top, best average (with enough days). */
  async function leadersText(recs: Rec[], game: string, minDays: number, name: (id: string) => Promise<string>) {
    const stats = playerStats(recs, game);
    const low = gameOf(game)?.better === 'low';
    const wins = [...stats].sort((a, b) => b.won - a.won)[0];
    const ranked = stats.filter((s) => s.days >= minDays).sort((a, b) => (low ? a.average - b.average : b.average - a.average));
    const parts: string[] = [];
    if (wins?.won) parts.push(`Most days on top: ${await name(wins.userId)} (${wins.won})`);
    if (ranked[0]) parts.push(`Best average: ${await name(ranked[0].userId)} (${fmt(ranked[0].average)}, ${ranked[0].days} days)`);
    return parts.join(' · ');
  }

  const fmt = (n: number) => (Math.round(n * 10) / 10).toLocaleString('en-US');

  /** The Daily Orbs results, with their orbs by color. */
  const orbsDays = (recs: Rec[]): Played[] =>
    recs.flatMap((r) => (r.game === 'orbs' && r.orbs ? [{ userId: r.userId, puzzle: r.puzzle, orbs: r.orbs }] : []));

  /** Who did best in each Daily Orbs category of a day, a line each (just the color if its name isn't known). */
  async function categoriesText(days: Played[], puzzle: number, name: (id: string) => Promise<string>) {
    if (!days.length) return '';
    const lineup = await orbsLineups.get(puzzle);
    const best = categoryBest(days);
    const lines: string[] = [];
    for (const color of COLORS) {
      const { orbs, userIds } = best[color];
      const names = await Promise.all(userIds.slice(0, 3).map(name));
      const more = userIds.length > 3 ? ` and ${userIds.length - 3} more` : '';
      const title = lineup ? ` **${lineup[color].title}**` : '';
      lines.push(`${ORB[color]}${title}: ${userIds.length ? `${names.join(', ').slice(0, 120)}${more} (${orbs}/3)` : 'nobody got one'}`);
    }
    return lines.join('\n');
  }

  /** Embeds for each game's puzzle of a day. */
  async function dayEmbeds(client: Client, g: string, recs: Rec[], puzzles: Map<string, number>, leaders: boolean) {
    const name = namer(client, g);
    const embeds = [];
    for (const game of [...puzzles.keys()].sort()) {
      const puzzle = puzzles.get(game)!;
      const embed = new EmbedBuilder().setTitle(`${labelOf(game)} ${showPuzzle(game, puzzle)}`).setDescription(await rankingText(recs, game, puzzle, name));
      const footer = leaders ? await leadersText(recs, game, cfg.minDays(g), name) : '';
      if (footer) embed.setFooter({ text: footer });
      if (game === 'orbs' && cfg.orbsCategories(g)) {
        const value = await categoriesText(orbsDays(recs.filter((r) => r.puzzle === puzzle)), puzzle, name);
        if (value) embed.addFields({ name: 'Best by category', value });
      }
      embeds.push(embed);
    }
    return embeds;
  }

  async function daily(job: Job, { client }: { client: Client }) {
    const g = (job.payload as { guildId: string }).guildId;
    const channelId = cfg.postChannel(g);
    if (!cfg.channel(g) || !channelId) {
      await bot.jobs.cancel(job.key); // the guild stopped tracking
      return;
    }
    const store = bot.store.guild(g);
    const zone = cfg.timezone(g);
    const yesterday = dayBefore(dateIn(Date.now(), zone));
    if (await store.get(`posted:${yesterday}`)) return; // a rerun after the post went out
    const recs = await recsOf(g);
    const puzzles = puzzlesOn(recs, yesterday, zone);
    for (const [game, puzzle] of [...puzzles]) if (await store.get(`reported:${game}:${puzzle}`)) puzzles.delete(game);
    if (puzzles.size) {
      const embeds = await dayEmbeds(client, g, recs, puzzles, true);
      // Fluxer, like Discord, takes up to 10 embeds a message.
      for (let i = 0; i < embeds.length; i += 10)
        await client.channels.send(channelId, { content: i ? undefined : "Yesterday's results", embeds: embeds.slice(i, i + 10) });
      for (const [game, puzzle] of puzzles) await store.set(`reported:${game}:${puzzle}`, true);
    }
    await store.set(`posted:${yesterday}`, true);
  }

  // ---- Recording a post ----------------------------------------------------------------------------

  /** A post's edit window is up: read it as it is now and record what's new. */
  async function record(job: Job, { client }: { client: Client }) {
    const p = job.payload as PostPayload;
    let message: Message | null = null;
    try {
      message = await client.channels.fetchMessage(p.channelId, p.messageId);
    } catch (error) {
      if ((error as { statusCode?: number }).statusCode === 404) return; // deleted in its window
      warnOnce('fetch', "Couldn't re-read a post (does the bot have Read message history?); using it as first sent", {
        error: (error as Error).message,
      });
    }
    // Edited after its window (read late, after downtime): the post as first sent.
    const late = message?.editedAt && message.editedAt.getTime() > p.at + EDIT_WINDOW;
    const results = parse(message && !late ? message.content : p.text);
    if (!results.length) return;

    const recorded: Result[] = [];
    const already: { r: Result; score: number }[] = [];
    await serial(async () => {
      const store = bot.store.guild(p.guildId).user(p.userId);
      for (const r of results) {
        const key = recordKey(r.game, r.puzzle);
        const prior = await store.get<Stored>(key);
        if (prior && prior.messageId !== p.messageId) already.push({ r, score: prior.score });
        else {
          await store.set(key, { score: r.score, messageId: p.messageId, at: p.at, ...(r.orbs ? { orbs: r.orbs } : {}) });
          recorded.push(r);
        }
      }
    });

    const show = (r: Result) => `${labelOf(r.game)} ${showPuzzle(r.game, r.puzzle)}`;
    const hearts = (r: Result) => {
      const lost = r.orbs ? heartTotal(r.orbs) : 0;
      return lost ? ` (${lost} heart${lost === 1 ? '' : 's'} lost)` : '';
    };
    const parts: string[] = [];
    if (recorded.length) parts.push(`Recorded ${recorded.map((r) => `${show(r)} @ ${showScore(r.game, r.score)}${r.orbs && isWin(r.orbs) ? ' 🏆' : ''}${hearts(r)}`).join(' & ')}.`);
    for (const { r, score } of already) parts.push(`${show(r)} was already recorded (${showScore(r.game, score)}).`);
    const content = parts.join(' ');
    try {
      if (message) await message.reply(content, { ping: false });
      else await client.channels.send(p.channelId, content);
    } catch (error) {
      // No reply reference without Read message history: a plain message instead.
      await client.channels.send(p.channelId, content).catch(() => {
        warnOnce('reply', "Couldn't reply in the dles channel", { error: (error as Error).message });
      });
    }
    // Its categories' names, while the day is current (kept for the daily post and `orbs`).
    for (const r of recorded) if (r.orbs) await orbsLineups.get(r.puzzle);
    await ensureDaily(p.guildId).catch((error) => bot.log.warn("Couldn't schedule the daily post", { error: String(error) }));
  }

  // ---- Commands ----------------------------------------------------------------------------------

  /** `krillion`, `boreen` (every edition), `boreen-us`. */
  const matches = (arg: string | undefined, game: string) => !arg || game === arg || game.startsWith(`${arg}-`);
  const gameArg = (arg: string | undefined) => (arg && !parseUserMention(arg) && !/^\d{15,}$/.test(arg) ? arg.toLowerCase() : undefined);

  async function dayCommand(ctx: CommandContext, which: 'today' | 'yesterday') {
    const g = ctx.guildId!;
    const zone = cfg.timezone(g);
    const today = dateIn(Date.now(), zone);
    const recs = await recsOf(g);
    const puzzles = puzzlesOn(recs, which === 'today' ? today : dayBefore(today), zone);
    if (!puzzles.size) return ctx.reply(which === 'today' ? 'Nothing recorded today yet.' : 'Nothing was recorded yesterday.');
    return ctx.reply({ embeds: await dayEmbeds(ctx.client, g, recs, puzzles, false) });
  }

  const stats: Command = {
    name: 'stats',
    description: "A player's average, best day and days on top, per game.",
    usage: '[game] [@user]',
    botPermissions: ['EmbedLinks'],
    run: async (ctx) => {
      const g = ctx.guildId!;
      const game = gameArg(ctx.args.find((a) => gameArg(a)));
      const mention = ctx.args.find((a) => parseUserMention(a) || /^\d{15,}$/.test(a));
      const userId = mention ? (parseUserMention(mention) ?? mention) : ctx.user.id;
      const recs = (await recsOf(g)).filter((r) => matches(game, r.game));
      const name = namer(ctx.client, g);
      const fields = [];
      for (const key of gamesIn(recs)) {
        const mine = playerStats(recs, key).find((s) => s.userId === userId);
        if (!mine) continue;
        fields.push({
          name: labelOf(key),
          value: `Average ${fmt(mine.average)} over ${mine.days} day${mine.days === 1 ? '' : 's'}\nBest: ${showScore(key, mine.best.score)} (${showPuzzle(key, mine.best.puzzle)})\nDays on top: ${mine.won}`,
          inline: true,
        });
      }
      if (!fields.length) return ctx.reply(`${await name(userId)} has no results recorded${game ? ` for ${game}` : ''}.`);
      return ctx.reply({ embeds: [new EmbedBuilder().setTitle(`${await name(userId)}'s stats`).addFields(...fields)] });
    },
  };

  const top: Command = {
    name: 'top',
    description: 'The standings: days on top, best averages and best days.',
    usage: '[game]',
    botPermissions: ['EmbedLinks'],
    run: async (ctx) => {
      const g = ctx.guildId!;
      const game = gameArg(ctx.args[0]);
      const recs = (await recsOf(g)).filter((r) => matches(game, r.game));
      if (!recs.length) return ctx.reply('No results recorded yet.');
      const name = namer(ctx.client, g);
      const minDays = cfg.minDays(g);
      const embeds = [];
      for (const key of gamesIn(recs).slice(0, 10)) {
        const all = playerStats(recs, key);
        const low = gameOf(key)?.better === 'low';
        const byAvg = (a: number, b: number) => (low ? a - b : b - a);
        const list = async (rows: typeof all, line: (s: (typeof all)[number]) => string) => {
          const out: string[] = [];
          for (const [i, s] of rows.slice(0, 10).entries()) out.push(`${MEDALS[i] ?? `${i + 1}.`} ${await name(s.userId)}: ${line(s)}`);
          return out.join('\n') || 'Nobody yet.';
        };
        embeds.push(
          new EmbedBuilder()
            .setTitle(labelOf(key))
            .addFields(
              { name: 'Days on top', value: await list([...all].sort((a, b) => b.won - a.won).filter((s) => s.won), (s) => `${s.won}`), inline: true },
              {
                name: `Average (${minDays}+ days)`,
                value: await list(all.filter((s) => s.days >= minDays).sort((a, b) => byAvg(a.average, b.average)), (s) => `${fmt(s.average)} (${s.days})`),
                inline: true,
              },
              {
                name: 'Best day',
                value: await list([...all].sort((a, b) => byAvg(a.best.score, b.best.score)), (s) => `${showScore(key, s.best.score)} (${showPuzzle(key, s.best.puzzle)})`),
                inline: true,
              },
            ),
        );
      }
      return ctx.reply({ embeds });
    },
  };

  const orbs: Command = {
    name: 'orbs',
    description: "A player's Daily Orbs: days won and lost, best and worst categories, and how each sequel went.",
    usage: '[@user]',
    botPermissions: ['EmbedLinks'],
    run: async (ctx) => {
      const [who] = ctx.args;
      const userId = who ? (parseUserMention(who) ?? (/^\d{15,}$/.test(who) ? who : null)) : ctx.user.id;
      if (!userId) return ctx.usage();
      const player = await namer(ctx.client, ctx.guildId!)(userId);
      const days = orbsDays(await recsOf(ctx.guildId!)).filter((d) => d.userId === userId);
      if (!days.length) return ctx.reply(`${player} has no Daily Orbs recorded.`);
      await ctx.typing().catch(() => {});
      const known = await orbsLineups.all(days.map((d) => d.puzzle));
      const series = seriesStats(days, known);
      const n = days.length;
      const won = days.filter((d) => isWin(d.orbs)).length;
      const streak = winStreak(days, numberOf(dateIn(Date.now(), cfg.timezone(ctx.guildId!))));
      const perfect = days.filter((d) => COLORS.every((c) => d.orbs[c][0] === 3)).length;
      const byColor = COLORS.map((c) => `${ORB[c]} ${fmt(days.reduce((sum, d) => sum + d.orbs[c][0], 0) / n)}`).join(' · ');
      const hearts = days.reduce((sum, d) => sum + heartTotal(d.orbs), 0) / n;
      const embed = new EmbedBuilder()
        .setTitle(`${player}'s Daily Orbs`)
        .setDescription(
          `${n} day${n === 1 ? '' : 's'} · ${won} won, ${n - won} lost${streak > 1 ? ` (${streak} in a row)` : ''} · ${perfect} perfect · ${fmt(hearts)} heart${hearts === 1 ? '' : 's'} lost a day\nAverage orbs by color: ${byColor}`,
        );
      const line = (s: SeriesStats) =>
        `**${s.name}**: ${fmt(s.orbs)}/3 orbs, ${fmt(s.hearts)} heart${s.hearts === 1 ? '' : 's'} lost${s.plays.length > 1 ? ` (${s.plays.length} times)` : ''}`;
      // Few enough: one list. Otherwise both ends of it.
      if (series.length && series.length <= 8) embed.addFields({ name: 'Categories', value: fit(series.map(line)) });
      else if (series.length)
        embed.addFields(
          { name: 'Best categories', value: fit(series.slice(0, 5).map(line)) },
          { name: 'Worst categories', value: fit(series.slice(-3).reverse().map(line)) },
        );
      // The ones played most recently first.
      const last = (s: SeriesStats) => s.plays.at(-1)!.puzzle;
      const sequels = series.filter((s) => s.plays.length > 1).sort((a, b) => last(b) - last(a));
      if (sequels.length)
        embed.addFields({
          name: 'Sequels',
          value: fit(sequels.map((s) => `**${s.name}**: ${s.plays.map((p) => `#${p.edition} ${p.orbs}/3 (${shortDate(p.puzzle)})`).join(' → ')}`)),
        });
      const unknown = days.filter((d) => !known.has(d.puzzle)).length;
      if (unknown) embed.setFooter({ text: `Categories unknown for ${unknown} day${unknown === 1 ? '' : 's'}.` });
      return ctx.reply({ embeds: [embed] });
    },
  };

  /** As many whole lines as an embed field holds. */
  function fit(lines: string[]) {
    let out = '';
    for (const l of lines) {
      const next = `${out}${out ? '\n' : ''}${l.slice(0, 1000)}`;
      if (next.length > 1024) break;
      out = next;
    }
    return out;
  }

  /** A mention, an ID, or the name of someone with results here (a copied `@Name` arrives as plain text). */
  async function playerCalled(ctx: CommandContext, text: string): Promise<string | null> {
    const id = parseUserMention(text) ?? (/^\d{15,}$/.test(text) ? text : null);
    if (id) return id;
    const wanted = text.replace(/^@/, '').toLowerCase();
    const name = namer(ctx.client, ctx.guildId!);
    const found = [];
    for (const userId of new Set((await recsOf(ctx.guildId!)).map((r) => r.userId)))
      if ((await name(userId)).toLowerCase() === wanted) found.push(userId);
    return found.length === 1 ? found[0] : null; // two with one name: they have to be mentioned
  }

  const remove: Command = {
    name: 'remove',
    description: 'Delete a recorded result (a bad read, a wrong post).',
    usage: '<@user> <game> <puzzle>',
    userPermissions: ['ManageMessages'],
    botPermissions: ['EmbedLinks', 'AddReactions'],
    run: async (ctx) => {
      // The last two are the game and puzzle; a name before them may have spaces.
      const who = ctx.args.slice(0, -2).join(' ');
      const [typed, number] = ctx.args.slice(-2);
      if (!who || !typed || !number) return ctx.usage();
      let game = typed.toLowerCase();
      if (!gameOf(game)) return ctx.reply(`I don't know the game \`${typed.replace(/`/g, '')}\`. Try ${GAMES.map((g) => `\`${g.id}\``).join(', ')}.`);
      const puzzle = puzzleArg(game, number);
      if (!Number.isInteger(puzzle)) return ctx.reply(`The puzzle is ${gameOf(game)?.dated ? 'its date, like `2026-12-29`' : 'its number, like `32`'}.`);
      const userId = await playerCalled(ctx, who);
      if (!userId) return ctx.reply("I can't tell who that is. Mention them (pick them from the list as you type), or use their ID.");
      const store = bot.store.guild(ctx.guildId!).user(userId);
      // `boreen` means the edition they posted, when there's only one for that puzzle.
      if (game === gameOf(game)?.id && !(await store.get(recordKey(game, puzzle)))) {
        const end = recordKey('', puzzle).slice(2); // ":000025"
        const posted = (await store.list(`r:${game}-`)).filter((e) => e.key.endsWith(end)).map((e) => e.key.split(':')[1]);
        if (posted.length > 1) return ctx.reply(`They posted more than one edition: use ${posted.map((g) => `\`${g}\``).join(' or ')}.`);
        game = posted[0] ?? game;
      }
      const key = recordKey(game, puzzle);
      const prior = await store.get<Stored>(key);
      const name = await namer(ctx.client, ctx.guildId!)(userId);
      if (!prior) return ctx.reply(`${name} has no result for ${labelOf(game)} ${showPuzzle(game, puzzle)}.`);
      const what = `${name}'s ${labelOf(game)} ${showPuzzle(game, puzzle)} (${showScore(game, prior.score)})`;
      // One message: the question, then what became of it.
      const say = (title: string) => ({ embeds: [new EmbedBuilder().setTitle(title).setDescription(what)] });
      const menu = ctx.menu();
      if (!(await menu.confirm(say('Delete this result?')))) return;
      await store.delete(key);
      await menu.done(say('Result deleted'));
    },
  };

  const dles: Command = {
    name: 'dles',
    description: 'Daily -dle scores: stats, standings, and the day so far.',
    guildOnly: true,
    subcommands: [
      stats,
      top,
      orbs,
      { name: 'today', description: "Today's results so far.", botPermissions: ['EmbedLinks'], run: (ctx) => dayCommand(ctx, 'today') },
      { name: 'yesterday', description: "Yesterday's results.", botPermissions: ['EmbedLinks'], run: (ctx) => dayCommand(ctx, 'yesterday') },
      remove,
    ],
  };

  return {
    commands: [dles],
    jobs: { record, daily },
    setup: async ({ client }) => {
      client.on(Events.MessageCreate, (message: Message) => onPost(bot, message));
      for (const guild of client.guilds.values())
        await ensureDaily(guild.id).catch((error) => bot.log.warn("Couldn't schedule the daily post", { guildId: guild.id, error: String(error) }));
    },
  };
};

/** A post in a tracked channel with results in it: read it again once its edit window is up. */
async function onPost(bot: BotAPI, message: Message) {
  const g = message.guildId;
  if (!g || message.author.bot || !message.content) return;
  if (message.channelId !== (bot.config.get<string>('channel_id', g) || null)) return;
  if (!parse(message.content).length) return;
  const payload: PostPayload = {
    guildId: g,
    channelId: message.channelId,
    messageId: message.id,
    userId: message.author.id,
    text: message.content,
    at: message.createdAt.getTime(),
  };
  await bot.jobs
    .schedule('record', {
      key: `post:${message.id}`,
      at: payload.at + EDIT_WINDOW,
      payload,
      maxLate: 7 * 86_400_000,
      ifInterrupted: 'rerun',
      guildId: g,
      userId: payload.userId, // deleted with their data (bot 0.13)
    })
    .catch((error) => bot.log.warn("Couldn't schedule reading a post", { error: String(error) }));
}

export default plugin;
