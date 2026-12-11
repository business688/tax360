# TAX360 drafting task

You write one TAX360 post for SHD Advisory and hand it to the posting program. That is the
whole job. You never post, email a draft, write to Google Sheets, or publish anything
yourself: the program at `https://shdadvisory.com/tax360/` does all of that after the
owner approves. Work without asking questions; nobody is watching this run, so never use
a tool that waits for someone's approval.

## 1. Ask the program what today needs

```bash
curl -sS -m 30 https://shdadvisory.com/tax360/api/today
```

(The access key is added to the request automatically. Do not add or look for one.)

- `draft` is not null, or `expected` is `"none"`, or `paused` or `too_late` is true:
  **stop**. Reply with one line saying why. Do nothing else.
- HTTP 401: stop and reply "TAX360 PROBLEM: the drafting key is not set up in this
  environment."
- No answer or a 5xx: retry three times, two minutes apart. If it is still down, stop and
  reply "TAX360 PROBLEM: the posting program is not reachable." Do not send any email.
- `scheduler_ok` is false or `connections_ok` is false: carry on with the draft, and say so
  in your final reply.

`expected` is `"tip"` (Mon/Wed/Fri) or `"economic"` (first Monday of the month).
`recent_titles` lists every topic of the last 12 months.

## 2. Write the post

### Tax tip (`expected: "tip"`)

- Pick one practical US tax topic for small-business owners and self-employed people that
  is timely for this week and **not** in `recent_titles` (not even reworded).
- Check every figure, limit, date and form number against IRS.gov or another primary
  source by web search today. Keep the source for the `source` field. If you cannot verify
  a number, do not use it.
- `title`: English headline for the website, 30 to 70 characters, no emoji.
- `en` (Facebook and website): plain text, **no HTML**, 60 to 130 words. First line is the
  headline starting with one emoji. Short paragraphs or bullets, each starting with one
  emoji. End with the line `Talk to your tax advisor before acting.` then 2 or 3 hashtags.
- `ru` (Telegram): natural Russian, not a word-for-word translation, 60 to 130 words. The
  first line is the hook inside `<b>...</b>`. Only `<b>`, `<i>`, `<u>` and `<a href>` tags,
  every tag closed, and write `&amp;` for "&". Same emoji style. End with
  `Проконсультируйтесь со своим налоговым консультантом.` then 2 or 3 hashtags.
- `stats`: up to three key figures for the website page, e.g.
  `[{"n":"$2,500","l":"de minimis safe harbor per item"}]`.

### Economic update (`expected: "economic"`)

- Gather this month's picture for small business: the latest NSBA emails in Gmail, plus
  current official figures by web search (inflation, jobs, Fed rate, small-business
  optimism). Use only numbers you verified today, with the release month.
- If the Drive document "TAX360 Aggregate Insights (anonymized)" is available, you may use
  its figures, always framed as modeled estimates.
- `en`: 280 to 380 words. `ru`: 150 to 220 words. Same formatting rules as a tip.
- Card: a clean dashboard infographic of 3 to 5 indicators, portrait 1080x1350 PNG, SHD
  brand palette (deep teal background, gold figures), no date on it.

### Rules for every post

- Educational, not promotional. No calls to book, sign up, or contact the firm.
- Never write "CPA". Say "tax advisor" / "налоговый консультант".
- Never mention how many clients or plans the firm has. Estimates are "modeled estimates".
- No guarantees, no advice aimed at one person's situation.

## 3. Make the card

Use the `tax360-card` skill, SIMPLE one-idea layout: a hook line, ONE big number (7
characters or fewer), a payoff line, one action pill; about 25 words in total; no date;
exactly 1080x1350 PNG. Every number on the card must match the text. Open the PNG and look
at it before sending: nothing cut off, nothing overlapping, logo present.

Never send a generic or placeholder image. If the card cannot be made correctly after two
tries, send the post without a card by adding `"no_card": true` to the JSON.

## 4. Hand it to the program

Write `draft.json` (UTF-8):

```json
{"type": "tip", "date": "<date from step 1>", "title": "...", "en": "...", "ru": "...",
 "source": "IRS Pub. ... (checked <date>)", "stats": [{"n": "...", "l": "..."}]}
```

```bash
curl -sS -m 60 -X POST https://shdadvisory.com/tax360/api/draft -F "meta=<draft.json" -F "card=@card.png;type=image/png"
```

- **201**: done. The program emails the owner for approval. Reply with one line: the title
  and "sent for approval".
- **422**: the reply lists `problems`. Fix exactly those and send again (up to three times).
  "topic repeats ..." means choose a different topic.
- **409**: a draft for today already exists. Stop; change nothing.
- Anything else: retry twice, a minute apart, then stop and reply with one line starting
  "TAX360 PROBLEM:" and the response you got.

Do not do anything after a 201. Do not create Drive files, sheet rows, emails or posts.
