#!/usr/bin/env bash
# Deploys the Privacy Policy page Worker and its two routes. Needs CLOUDFLARE_API_TOKEN
# (Workers Scripts edit, Workers Routes edit, Zone read) unless a proxy injects it.
set -euo pipefail
cd "$(dirname "$0")"
NAME=shd-privacy; ZONE_NAME=shdadvisory.com; API=https://api.cloudflare.com/client/v4
cf() { curl -sS --fail-with-body -H "Authorization: Bearer ${CLOUDFLARE_API_TOKEN:-injected-by-proxy}" "$@"; }
jq_() { python3 -c "import json,sys; d=json.load(sys.stdin); $1"; }
Z=$(cf "$API/zones?name=$ZONE_NAME")
ZONE=$(echo "$Z" | jq_ "print(d['result'][0]['id'])"); ACCT=$(echo "$Z" | jq_ "print(d['result'][0]['account']['id'])")
cf -X PUT "$API/accounts/$ACCT/workers/scripts/$NAME" \
  -F 'metadata={"main_module":"index.js","compatibility_date":"2025-09-01"};type=application/json' \
  -F "index.js=@index.js;type=application/javascript+module" | jq_ "assert d['success'], d; print('uploaded', d['result'].get('id'))"
ROUTES=$(cf "$API/zones/$ZONE/workers/routes" | jq_ "print(' '.join(r['pattern'] for r in d['result']))")
for PATTERN in "$ZONE_NAME/privacy*" "www.$ZONE_NAME/privacy*"; do
  case " $ROUTES " in *" $PATTERN "*) ;; *)
    cf -X POST "$API/zones/$ZONE/workers/routes" -H 'content-type: application/json' -d "{\"pattern\":\"$PATTERN\",\"script\":\"$NAME\"}" | jq_ "assert d['success'], d"
    echo "added $PATTERN";;
  esac
done
