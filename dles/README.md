# dles

Reads the daily -dle score posts in a channel, records each player's results, posts yesterday's rankings
every morning, and keeps running stats per game: average, best day and days on top (the best score of the channel, ties included).

Games: Krillion, Boreen (each country edition, 🇺🇸 Boreen and so on, is ranked on its own) and Daily Orbs. A post
can hold several games:

```
Krillion #160 🦐
415

🇺🇸 Boreen #025
485 miles

DailyOrbs December 29 2026
https://dailyorbs.com/2026-12-29?utm_source=share
🟠🧡🟠🧡🟠🟢🟢💚🟢🏆💙🔵🔵💙🔵💜🟣💜💜
```

## Setup

```
!admin config set dles channel_id <channel id>
```

The settings are per guild in the database; until guild rules let chat set them per guild, the value set
here is every guild's.

Optional: `post_channel_id` (default: the same channel), `post_time` (default `08:00`), `timezone`
(default `America/New_York`), `min_days` (default 5, the days a player needs to be ranked by average),
`orbs_categories` (default on: the best players of each Daily Orbs category in the daily results; turn it off
with `!admin config set dles orbs_categories false`).

The bot needs Send messages, Embed links and Read message history in the channel.

## How it works

- A post is read **30 seconds after it's sent**: edits until then count, a post deleted by then doesn't. Then
  the bot replies (without a ping): "Recorded Boreen 🇺🇸 #25 @ 485 miles & Krillion #160 @ 415".
- A player's **first post per puzzle** counts; a later one gets "… was already recorded".
- Each morning at `post_time`, the bot posts yesterday's ranking per game (🏆 on the winners, ties all win)
  with the running leaders. Yesterday's puzzle is the one posted most yesterday; a late post still counts
  toward the stats.

## Daily Orbs

The score is the orbs won (12 is perfect, 6 win the day: the 🏆 in the share text); equal orbs are a tie, whatever the hearts. It's read from the share
**text**: a post with only the image isn't recorded. The text doesn't name the day's four categories, so the
bot asks dailyorbs.com for the lineup, once per day played, and keeps only the names. That's the address their own
page uses, not a documented API: if it stops answering, scores are still recorded and categories go by color.

## Commands

- `!dles stats [game] [@user]`: average, best day and days on top (default: you, every game).
- `!dles top [game]`: days on top, best averages, best days.
- `!dles orbs [@user]`: Daily Orbs: days won and lost, win streak, best and worst categories, and how each sequel in a series went.
- `!dles today`, `!dles yesterday`: the rankings so far.
- `!dles remove <@user> <game> <puzzle>` (Manage messages): delete a bad record. Daily Orbs' puzzle is its
  date, `2026-12-29`. `boreen` finds the edition they posted. Their name works too, if they have
  results here.

`game` is `krillion`, `orbs`, `boreen` (every edition) or one edition, like `boreen-us`.

## Adding a game

One entry in `GAMES` (`games.ts`): how to read a result, and whether higher or lower is better. For a game
posted as "Name #123" with the score on the next line, `numbered(header, score)` does the reading; anything
else gets a function of its own (Daily Orbs' is in `orbs.ts`).
