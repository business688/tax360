# TAX360 engine

One small program on Cloudflare (next to shdadvisory.com) that runs the TAX360 posting
process end to end. It replaces the old chain of scheduled tasks, Mac jobs, Zapier and
hand-written instruction files.

## How a post day works (Eastern time)

| When | What | Who |
|---|---|---|
| ~8:20 AM Mon/Wed/Fri | One Claude task writes the post and card and hands them to this program | drafting task (`drafter/brief.md`) |
| on arrival | Draft is checked (both languages, card size, no repeat topic, no "CPA", valid Telegram formatting) and the review email is sent | engine |
| 9:45 AM | If no draft arrived: one alert | engine |
| 11:30 AM | If still not approved: one reminder | engine |
| 12:00 PM | If approved: posts to Telegram and Facebook, each exactly once. Approved later (until 8 PM): posts right away | engine |
| + 2-3 min | Reads both channels back, saves post + card to Drive, adds the website row, confirms the Insights page, sends one "Posted" email | engine |
| 8:00 PM | Not approved: expires. Nothing posts | engine |
| 7:00 AM daily | Tests the Telegram, Facebook and Google connections; alerts if one is broken | engine |
| Fri 5:00 PM | Week scorecard email | engine |

The first Monday of the month is the economic update instead of a tip.

## Why it cannot double-post or silently lose a post

- One row per date (database primary key): a second draft for a day is refused.
- Before each send the row is claimed in the database; only the run that wins the claim
  sends. An Approve click and the timer firing together still produce one post.
- A refusal from Telegram/Facebook is retried (4 tries). An unclear outcome (timeout, 5xx)
  is never retried blind: the channel is read back first. If it cannot be read, the
  program stops and alerts.
- Every failure ends in an alert to the owner. If email is down, alerts go to the owner's
  private Telegram chat.

## Layout

- `src/index.js` web routes (`/tax360/*`) and the every-minute timer
- `src/engine.js` the state machine: intake, review, decide, publish, finalize, self-checks
- `src/store.js` database access (D1); secrets are AES-GCM encrypted at rest
- `src/telegram.js`, `src/facebook.js`, `src/google.js` direct API clients
- `src/pages.js` emails, review page, control room
- `schema.sql`, `deploy.sh` (plain Cloudflare API, no wrangler), `seed-legacy.sh`
- `test/` simulated clock + fake services; `npm test`

## Operating it

- Control room: `https://shdadvisory.com/tax360/setup` (passphrase). Connections, test/live
  switch, pause, recent posts, activity log.
- Test mode: approved posts go to the owner's private Telegram chat and an unpublished
  Facebook post; the website is not touched.
- Website: the site Worker already builds `/insights/` pages from the feed Google Sheet.
  The engine writes one row per tab there after posting; nothing else writes to it.
- Deploy: `./deploy.sh` (needs a Cloudflare API token; see the header of the script).
