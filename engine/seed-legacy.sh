#!/usr/bin/env bash
# Loads the topics already published on shdadvisory.com/insights into the engine's
# history, so the "no repeat within 12 months" check knows about them. Safe to re-run.
set -euo pipefail
API="https://api.cloudflare.com/client/v4"
cf() { curl -sS --fail-with-body -H "Authorization: Bearer ${CLOUDFLARE_API_TOKEN:-injected-by-proxy}" "$@"; }
ACCT=$(cf "$API/zones?name=shdadvisory.com" | python3 -c "import json,sys; print(json.load(sys.stdin)['result'][0]['account']['id'])")
DB=$(cf "$API/accounts/$ACCT/d1/database?name=${TAX360_DB:-tax360}" | python3 -c "import json,sys; print(json.load(sys.stdin)['result'][0]['uuid'])")
curl -sS --fail https://shdadvisory.com/insights/registry.json | python3 -c "
import json, sys
rows = [(e['date'], e['title']) for e in json.load(sys.stdin) if e.get('date') and e.get('title')]
sql = 'INSERT INTO legacy (date, title) VALUES ' + ', '.join('(?, ?)' for _ in rows) + ' ON CONFLICT(date) DO UPDATE SET title = excluded.title'
print(json.dumps({'sql': sql, 'params': [x for r in rows for x in r]}))
" > /tmp/tax360-legacy.json
cf -X POST "$API/accounts/$ACCT/d1/database/$DB/query" -H 'content-type: application/json' --data @/tmp/tax360-legacy.json \
  | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['success'], d; print('history loaded:', d['result'][0]['meta'].get('changes'), 'topics')"
rm -f /tmp/tax360-legacy.json
