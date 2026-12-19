#!/usr/bin/env bash
# Loads the topics already published on shdadvisory.com/insights into the engine's
# history, so the "no repeat within 12 months" check knows about them, plus the June to
# September 2026 posts listed in history-before-sept28.json. Safe to re-run.
set -euo pipefail
API="https://api.cloudflare.com/client/v4"
cf() { curl -sS --fail-with-body -H "Authorization: Bearer ${CLOUDFLARE_API_TOKEN:-injected-by-proxy}" "$@"; }
ACCT=$(cf "$API/zones?name=shdadvisory.com" | python3 -c "import json,sys; print(json.load(sys.stdin)['result'][0]['account']['id'])")
DB=$(cf "$API/accounts/$ACCT/d1/database?name=${TAX360_DB:-tax360}" | python3 -c "import json,sys; print(json.load(sys.stdin)['result'][0]['uuid'])")
HERE="$(cd "$(dirname "$0")" && pwd)"
curl -sS --fail https://shdadvisory.com/insights/registry.json | python3 -c "
import json, sys
rows = [(e['date'], e['title']) for e in json.load(sys.stdin) if e.get('date') and e.get('title')]
# Posts from June to September 2026 never reached the website registry; they come from the Drive archive.
have = {d for d, _ in rows}
rows += [(d, t) for d, t in json.load(open('$HERE/history-before-sept28.json')) if d not in have]
# D1 allows at most 100 values per query, so send 40 topics at a time.
for i in range(0, len(rows), 40):
    part = rows[i:i + 40]
    sql = 'INSERT INTO legacy (date, title) VALUES ' + ', '.join('(?, ?)' for _ in part) + ' ON CONFLICT(date) DO UPDATE SET title = excluded.title'
    print(json.dumps({'sql': sql, 'params': [x for r in part for x in r]}))
" > /tmp/tax360-legacy.jsonl
total=0
while IFS= read -r body; do
  n=$(printf '%s' "$body" | cf -X POST "$API/accounts/$ACCT/d1/database/$DB/query" -H 'content-type: application/json' --data @- \
    | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['success'], d; print(d['result'][0]['meta'].get('changes'))")
  total=$((total + n))
done < /tmp/tax360-legacy.jsonl
rm -f /tmp/tax360-legacy.jsonl
echo "history loaded: $total topics"
