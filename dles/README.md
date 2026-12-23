# dles

Reads the daily -dle score posts in a channel, records each player's results, posts yesterday's rankings
every morning, and keeps running stats per game: average, best day and days won.

Games: Krillion and Boreen (each Boreen country edition, 🇺🇸 Boreen and so on, is ranked on its own). A post
can hold several games:

```
Krillion #160 🦐
415

🇺🇸 Boreen #025
485 miles
```

## Setup

```
!admin config set dles channel_id <channel id>
```

The settings are per guild in the database; until guild rules let chat set them per guild, the value set
here is every guild's.

Optional: `post_channel_id` (default: the same channel), `post_time` (default `08:00`), `timezone`
(default `America/New_York`), `min_days` (default 5, the days a player needs to be ranked by average).

The bot needs Send messages, Embed links and Read message history in the channel.

## How it works

- A post is read **2 minutes after it's sent**: edits until then count, a post deleted by then doesn't. Then
  the bot replies (without a ping): "Recorded Boreen 🇺🇸 #25 @ 485 miles & Krillion #160 @ 415".
- A player's **first post per puzzle** counts; a later one gets "… was already recorded".
- Each morning at `post_time`, the bot posts yesterday's ranking per game (🏆 on the winners, ties all win)
  with the running leaders. Yesterday's puzzle is the one posted most yesterday; a late post still counts
  toward the stats.

## Commands

- `!dles stats [game] [@user]`: average, best day and days won (default: you, every game).
- `!dles top [game]`: days won, best averages, best days.
- `!dles today`, `!dles yesterday`: the rankings so far.
- `!dles remove <@user> <game> <puzzle>` (Manage messages): delete a bad record.

`game` is `krillion`, `boreen` (every edition) or one edition, like `boreen-us`.

## Adding a game

One entry in `GAMES` (`games.ts`): a header pattern with the puzzle number, a score pattern, and whether
higher or lower is better.
