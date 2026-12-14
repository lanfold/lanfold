#!/bin/sh
# End-to-end: lanfold-web -> lanfold-agent -> real nftables, over real HTTP.
# Run inside a disposable, privileged container (its own network namespace),
# never on a machine whose firewall you care about:
#   docker run --rm --privileged --network none \
#     -v <dir with lanfold-web and lanfold-agent>:/b:ro \
#     -v <repo>/crates/lanfold-backend-nft/tests:/p:ro \
#     -v <repo>/tests/e2e:/t:ro \
#     <image with nft, curl and jq> sh /t/firewall.sh
# or `sudo unshare --net env WEB=... AGENT=... CFG=... sh firewall.sh` (what CI does).
set -u
WEB=${WEB:-/b/lanfold-web}; AGENT=${AGENT:-/b/lanfold-agent}
ip link set lo up 2>/dev/null
CFG=${CFG:-/p/packets.json}
S=/tmp/e2e; rm -rf $S; mkdir -p $S
fails=0
ok()   { echo "PASS  $1"; }
bad()  { echo "FAIL  $1"; fails=$((fails + 1)); }
check() { name=$1; shift; if "$@" >/dev/null 2>&1; then ok "$name"; else bad "$name"; fi; }
has_table() { nft list table inet lanfold >/dev/null 2>&1; }

start_agent() {
  $AGENT --socket $S/agent.sock --state-dir $S/state --audit-log $S/audit.log --confirm-window 8 >>$S/agent.log 2>&1 &
  AGENT_PID=$!
  for i in 1 2 3 4 5 6 7 8 9 10; do [ -S $S/agent.sock ] && break; sleep 0.3; done
}

# --- users and processes
printf 'correct horse battery\n' | $WEB user add admin1 --role admin --users-file $S/users.toml 2>/dev/null
printf 'correct horse battery\n' | $WEB user add viewer1 --role viewer --users-file $S/users.toml 2>/dev/null
start_agent
$WEB serve --listen 127.0.0.1:8080 --agent-socket $S/agent.sock --users-file $S/users.toml >$S/web.log 2>&1 &
sleep 1.5

BASE=http://127.0.0.1:8080/api/v1
login() { # login <user> <jar> -> csrf
  curl -s -c "$2" -H 'content-type: application/json' -d "{\"username\":\"$1\",\"password\":\"correct horse battery\"}" $BASE/session | jq -r .csrf_token
}
api() { # api <jar> <csrf> <method> <path> [body-file]
  jar=$1; csrf=$2; m=$3; p=$4; shift 4
  if [ $# -gt 0 ]; then curl -s -b "$jar" -H "x-csrf-token: $csrf" -H 'content-type: application/json' -X "$m" --data @"$1" -w '\n%{http_code}' $BASE$p
  else curl -s -b "$jar" -H "x-csrf-token: $csrf" -H 'content-type: application/json' -X "$m" -d '{}' -w '\n%{http_code}' $BASE$p; fi
}
status() { tail -n1; }
body()   { sed '$d'; }

CSRF=$(login admin1 $S/admin.jar); VCSRF=$(login viewer1 $S/viewer.jar)
[ -n "$CSRF" ] && [ "$CSRF" != null ] && ok "admin signs in" || { bad "admin signs in"; exit 1; }

echo "--- reading, and who may write"
[ "$(api $S/admin.jar $CSRF GET /firewall/config | status)" = 200 ] && ok "admin reads the firewall" || bad "admin reads the firewall"
[ "$(api $S/viewer.jar $VCSRF GET /firewall/config | status)" = 200 ] && ok "viewer reads the firewall" || bad "viewer reads the firewall"
[ "$(api $S/viewer.jar $VCSRF PUT /firewall/config $CFG | status)" = 403 ] && ok "viewer cannot save a change (403)" || bad "viewer cannot save a change"
check "nothing was applied by the viewer" sh -c '! nft list table inet lanfold'

echo "--- save is not apply"
[ "$(api $S/admin.jar $CSRF PUT /firewall/config $CFG | status)" = 200 ] && ok "admin saves a pending configuration" || bad "admin saves a pending configuration"
check "saving did not touch the firewall" sh -c '! nft list table inet lanfold'
api $S/admin.jar $CSRF GET /firewall/plan | body | jq -e '.[0].lines | map(select(test("create inet lanfold"))) | length == 1' >/dev/null && ok "plan says it will create our table" || bad "plan"
bad_cfg=$S/bad.json; jq '.custom = "flush ruleset"' $CFG > $bad_cfg
[ "$(api $S/admin.jar $CSRF PUT /firewall/config $bad_cfg | status)" = 422 ] && ok "a config that could flush other tables is refused (422)" || bad "dangerous custom rules refused"

echo "--- apply, and let the confirmation window run out"
r=$(api $S/admin.jar $CSRF POST /firewall/apply); [ "$(echo "$r" | status)" = 200 ] && ok "apply succeeds" || { bad "apply succeeds: $(echo "$r" | body)"; }
ID=$(echo "$r" | body | jq -r .id)
check "our table is loaded" has_table
nft list table inet lanfold | grep -q 'comment "Allow-SSH-from-WAN"' && ok "the rule from the config is in the kernel" || bad "rule loaded"
[ "$(api $S/admin.jar $CSRF POST /firewall/apply | status)" = 409 ] && ok "a second apply while waiting is refused (409)" || bad "second apply refused"
api $S/admin.jar $CSRF GET /firewall/config | body | jq -e '.waiting.id != null and .current == null' >/dev/null && ok "the UI can see the waiting apply" || bad "waiting is visible"
echo "      (waiting 12 s without confirming...)"; sleep 12
check "not confirmed in time: the agent removed our table by itself" sh -c '! nft list table inet lanfold'
api $S/admin.jar $CSRF GET /firewall/config | body | jq -e '.waiting == null and .current == null and .pending != null' >/dev/null && ok "rolled back, nothing committed, the edit is kept" || bad "state after timeout"
[ "$(echo "{\"id\":\"$ID\"}" > $S/id.json; api $S/admin.jar $CSRF POST /firewall/confirm $S/id.json | status)" = 409 ] && ok "confirming the expired apply fails (409)" || bad "late confirm refused"

echo "--- apply and confirm"
r=$(api $S/admin.jar $CSRF POST /firewall/apply); ID=$(echo "$r" | body | jq -r .id)
echo "{\"id\":\"$ID\"}" > $S/id.json
[ "$(api $S/admin.jar $CSRF POST /firewall/confirm $S/id.json | status)" = 200 ] && ok "confirm succeeds" || bad "confirm succeeds"
sleep 10
check "a confirmed change survives the old deadline" has_table
api $S/admin.jar $CSRF GET /firewall/config | body | jq -e '.current != null and .pending == null and .waiting == null' >/dev/null && ok "committed: current set, nothing pending" || bad "committed"
CONFIRMED=$(nft list table inet lanfold)

echo "--- the agent dies while a change waits for confirmation"
jq '.rules += [{"id":"r-web","name":"Allow-Web-WAN","enabled":true,"action":"accept","proto":"tcp","src_zone":"wan","dst_ports":[{"from":443,"to":443}]}]' $CFG > $S/cfg2.json
api $S/admin.jar $CSRF PUT /firewall/config $S/cfg2.json >/dev/null
api $S/admin.jar $CSRF POST /firewall/apply >/dev/null
nft list table inet lanfold | grep -q 'Allow-Web-WAN' && ok "the new rule is live" || bad "new rule live"
kill -9 $AGENT_PID; wait $AGENT_PID 2>/dev/null; rm -f $S/agent.sock
nft list table inet lanfold | grep -q 'Allow-Web-WAN' && ok "(the crash left the unconfirmed rule in place)" || bad "crash state"
start_agent
sleep 1
[ "$(nft list table inet lanfold)" = "$CONFIRMED" ] && ok "restarting the agent rolled back to the last confirmed ruleset" || bad "recovery restored the confirmed ruleset"
grep -q 'rolled back an unconfirmed apply' $S/agent.log && ok "the agent said so" || bad "recovery logged"

echo "--- a reboot: the kernel forgets the ruleset, the confirmed one comes back at start"
kill $AGENT_PID; wait $AGENT_PID 2>/dev/null; rm -f $S/agent.sock
nft delete table inet lanfold
check "the 'reboot' removed our table" sh -c '! nft list table inet lanfold'
start_agent
sleep 1
[ "$(nft list table inet lanfold 2>/dev/null)" = "$CONFIRMED" ] && ok "the confirmed ruleset is back after the agent starts" || bad "boot restore"
grep -q 'restored the confirmed firewall configuration' $S/agent.log && ok "the agent said so" || bad "boot restore logged"
sleep 10
check "and no timer removes it afterwards" has_table
api $S/admin.jar $CSRF GET /firewall/config | body | jq -e '.waiting == null' >/dev/null && ok "nothing is waiting for confirmation after a boot restore" || bad "boot state"

echo "--- audit trail"
for want in '"action":"save firewall"' '"action":"apply"' '"action":"confirm"' '"action":"rollback"' '"action":"recover"' '"action":"boot restore"'; do
  grep -q "$want" $S/audit.log && ok "audit has $want" || bad "audit has $want"
done
grep -q '"actor":"admin1"' $S/audit.log && ok "audit names the web user" || bad "audit names the user"
grep -q '"actor":"system"' $S/audit.log && ok "audit marks the agent's own rollbacks as system" || bad "audit system actor"
[ "$(stat -c %a $S/audit.log)" = 600 ] && ok "audit log is mode 0600" || bad "audit mode"
[ "$(stat -c %a $S/state/firewall.toml)" = 600 ] && ok "state file is mode 0600" || bad "state mode"

[ "$fails" -eq 0 ] && echo "ALL PASSED" || echo "$fails FAILED"
exit "$fails"
