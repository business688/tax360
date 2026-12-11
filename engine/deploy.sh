#!/usr/bin/env bash
# Deploys the TAX360 engine to Cloudflare with plain API calls (no wrangler, no GitHub).
#
#   ./deploy.sh            deploy or update the Worker, database, timer and routes
#
# Auth: a Cloudflare API token with  Workers Scripts:Edit, Workers Routes:Edit,
# D1:Edit (account) and Zone:Read (shdadvisory.com). In a Claude cloud session the
# token is injected by the network proxy; elsewhere export CLOUDFLARE_API_TOKEN.
# The three Worker secrets are generated on the first deploy and never printed.
set -euo pipefail
cd "$(dirname "$0")"

NAME="${TAX360_WORKER:-tax360-engine}"
DBNAME="${TAX360_DB:-tax360}"
ZONE_NAME="shdadvisory.com"
SITE_WORKER="shdadvisory"
API="https://api.cloudflare.com/client/v4"
OUT="${TAX360_DEPLOY_OUT:-.deploy}"          # first-deploy setup link lands here (git-ignored)
mkdir -p "$OUT"; chmod 700 "$OUT"

cf() { curl -sS --fail-with-body -H "Authorization: Bearer ${CLOUDFLARE_API_TOKEN:-injected-by-proxy}" "$@"; }
jq_() { python3 -c "import json,sys; d=json.load(sys.stdin); $1"; }

echo "1/6 account and zone"
ZONE_JSON=$(cf "$API/zones?name=$ZONE_NAME")
ZONE=$(echo "$ZONE_JSON" | jq_ "print(d['result'][0]['id'])")
ACCT=$(echo "$ZONE_JSON" | jq_ "print(d['result'][0]['account']['id'])")

echo "2/6 database"
DB=$(cf "$API/accounts/$ACCT/d1/database?name=$DBNAME" | jq_ "r=[x for x in d['result'] if x['name']=='$DBNAME']; print(r[0]['uuid'] if r else '')")
if [ -z "$DB" ]; then
  DB=$(cf -X POST "$API/accounts/$ACCT/d1/database" -H 'content-type: application/json' -d "{\"name\":\"$DBNAME\"}" | jq_ "print(d['result']['uuid'])")
  echo "    created $DBNAME"
fi
python3 - "$OUT/schema.json" <<'PY'
import json, re, sys
sql = open('schema.sql').read()
sql = '\n'.join(l.split('--')[0] for l in sql.splitlines())
json.dump({'sql': re.sub(r'\s+', ' ', sql).strip()}, open(sys.argv[1], 'w'))
PY
cf -X POST "$API/accounts/$ACCT/d1/database/$DB/query" -H 'content-type: application/json' --data @"$OUT/schema.json" | jq_ "assert d['success'], d"
# columns added after the first release (ignored when already present)
for COL in "site_at TEXT"; do
  curl -sS -o /dev/null -H "Authorization: Bearer ${CLOUDFLARE_API_TOKEN:-injected-by-proxy}" -X POST "$API/accounts/$ACCT/d1/database/$DB/query" \
    -H 'content-type: application/json' -d "{\"sql\":\"ALTER TABLE posts ADD COLUMN $COL\"}" || true
done

echo "3/6 secrets"
FIRST=0
if ! curl -sS -o /dev/null --fail -H "Authorization: Bearer ${CLOUDFLARE_API_TOKEN:-injected-by-proxy}" "$API/accounts/$ACCT/workers/scripts/$NAME/settings"; then FIRST=1; fi
python3 - "$OUT/metadata.json" "$DB" "$FIRST" "$OUT/setup-link.txt" "$SITE_WORKER" <<'PY'
import json, secrets, sys, os
out, db, first, link, site = sys.argv[1:6]
bindings = [
    {'type': 'd1', 'name': 'DB', 'id': db},
    {'type': 'service', 'name': 'SITE', 'service': site},
    {'type': 'plain_text', 'name': 'BASE_URL', 'text': 'https://shdadvisory.com'},
]
meta = {'main_module': 'index.js', 'compatibility_date': '2025-09-01', 'bindings': bindings,
        'observability': {'enabled': True}}
if first == '1':
    admin = secrets.token_hex(24)
    bindings += [{'type': 'secret_text', 'name': 'MASTER_KEY', 'text': secrets.token_hex(32)},
                 {'type': 'secret_text', 'name': 'ADMIN_KEY', 'text': admin},
                 {'type': 'secret_text', 'name': 'DRAFT_KEY', 'text': secrets.token_hex(24)}]
    fd = os.open(link, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    os.write(fd, f'https://shdadvisory.com/tax360/setup?k={admin}\n'.encode()); os.close(fd)
else:
    meta['keep_bindings'] = ['secret_text']
fd = os.open(out, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
os.write(fd, json.dumps(meta).encode()); os.close(fd)
PY

echo "4/6 upload"
ARGS=(-F "metadata=@$OUT/metadata.json;type=application/json")
for f in src/*.js; do ARGS+=(-F "$(basename "$f")=@$f;type=application/javascript+module"); done
cf -X PUT "$API/accounts/$ACCT/workers/scripts/$NAME" "${ARGS[@]}" | jq_ "assert d['success'], d; print('    uploaded', d['result'].get('id'))"
rm -f "$OUT/metadata.json"

echo "5/6 timer (every minute)"
cf -X PUT "$API/accounts/$ACCT/workers/scripts/$NAME/schedules" -H 'content-type: application/json' -d '[{"cron":"* * * * *"}]' | jq_ "assert d['success'], d"

echo "6/6 routes"
ROUTES=$(cf "$API/zones/$ZONE/workers/routes" | jq_ "print(' '.join(r['pattern'] for r in d['result']))")
for PATTERN in "$ZONE_NAME/tax360/*" "www.$ZONE_NAME/tax360/*"; do
  case " $ROUTES " in *" $PATTERN "*) ;; *)
    cf -X POST "$API/zones/$ZONE/workers/routes" -H 'content-type: application/json' -d "{\"pattern\":\"$PATTERN\",\"script\":\"$NAME\"}" | jq_ "assert d['success'], d"
    echo "    added $PATTERN";;
  esac
done

echo "done. health:"
sleep 3
curl -sS "https://$ZONE_NAME/tax360/healthz" || true
echo
[ "$FIRST" = 1 ] && echo "First deploy: the one-time setup link is in $OUT/setup-link.txt" || true
