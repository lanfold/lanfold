#!/usr/bin/env bash
# Tries Multi-WAN on THIS machine with a real agent running as root, through the web API.
# It is deliberately gentle, because it changes the real routing table for a few seconds:
#   - failover only (never load balance: that would send traffic into the test link);
#   - the machine's own uplink stays the preferred one (priority 1), the second uplink is a
#     veth link whose far end lives in a private namespace, so nothing real is behind it;
#   - the health checks are slowed down so the monitor does not act during the test;
#   - everything is undone on exit, also on failure (routes tagged proto 99, the link, processes).
# It starts its own agent and web on /tmp-style temp paths and port 8081; your own are left alone.
#   cargo build -p lanfold-agent -p lanfold-web   # first, as yourself
#   sudo bash tests/e2e/wan-host.sh
# Needs the test web user from /tmp/lf (login-tester.txt, users.toml), iproute2, curl, python3.
set -euo pipefail
cd "$(dirname "$0")/../.."

[ "$(id -u)" = 0 ] || { echo "run with sudo" >&2; exit 1; }
me=${SUDO_USER:?run it with sudo, not as a root login}
for f in target/debug/lanfold-agent target/debug/lanfold-web web/dist/index.html /tmp/lf/users.toml /tmp/lf/login-tester.txt; do
  [ -e "$f" ] || { echo "missing $f" >&2; exit 1; }
done
ip link show lfwan0 >/dev/null 2>&1 && { echo "lfwan0 exists already; not touching it" >&2; exit 1; }
[ -z "$(ip -4 route show proto 99)" ] || { echo "there are proto 99 routes already; not touching them" >&2; exit 1; }

dev=$(ip -4 route show default | awk '/proto dhcp|default/ {for(i=1;i<NF;i++) if($i=="dev") {print $(i+1); exit}}')
gw=$(ip -4 route show default | awk '{for(i=1;i<NF;i++) if($i=="via") {print $(i+1); exit}}')
[ -n "$dev" ] && [ -n "$gw" ] || { echo "no default route to start from" >&2; exit 1; }
echo "primary uplink: $dev via $gw"
before=$(ip -4 route show)

tmp=$(mktemp -d); pids=()
cleanup() {
  set +e
  for p in "${pids[@]}"; do kill "$p" 2>/dev/null; done
  ip -4 route flush proto 99
  ip link del lfwan0 2>/dev/null
  rm -rf "$tmp"
  after=$(ip -4 route show)
  [ "$before" = "$after" ] && echo "routes are as they were" || { echo "ROUTES DIFFER FROM THE START:"; echo "$after"; }
}
trap cleanup EXIT

unshare -n sleep 600 & far=$!; pids+=("$far"); sleep 0.3
ip link add lfwan0 type veth peer name lffar0
ip link set lffar0 netns "$far"
ip addr add 10.81.0.2/24 dev lfwan0; ip link set lfwan0 up
nsenter -t "$far" -n ip addr add 10.81.0.1/24 dev lffar0
nsenter -t "$far" -n ip link set lffar0 up
nsenter -t "$far" -n ip link set lo up

target/debug/lanfold-agent --socket "$tmp/agent.sock" --state-dir "$tmp/state" --audit-log "$tmp/audit.log" \
  --network-backend off --wan-backend routes 2>"$tmp/agent.log" & pids+=("$!")
for _ in $(seq 50); do [ -S "$tmp/agent.sock" ] && break; sleep 0.1; done
[ -S "$tmp/agent.sock" ] || { cat "$tmp/agent.log"; echo "agent did not start" >&2; exit 1; }
chmod 666 "$tmp/agent.sock"

cp /tmp/lf/users.toml "$tmp/users.toml"; chown "$me" "$tmp" "$tmp/users.toml"
sudo -u "$me" target/debug/lanfold-web serve --listen 127.0.0.1:8081 --agent-socket "$tmp/agent.sock" \
  --users-file "$tmp/users.toml" --web-root web/dist 2>"$tmp/web.log" & pids+=("$!")
for _ in $(seq 50); do curl -s -o /dev/null http://127.0.0.1:8081/ && break; sleep 0.1; done

B=http://127.0.0.1:8081/api/v1; J=$tmp/cj
pass=$(sed -n 2p /tmp/lf/login-tester.txt | cut -d' ' -f2)
csrf=$(curl -sf -c "$J" -X POST "$B/session" -H 'content-type: application/json' \
  -d "{\"username\":\"tester\",\"password\":\"$pass\"}" | python3 -c 'import sys,json;print(json.load(sys.stdin)["csrf_token"])')
unset pass
call() { curl -sf -b "$J" -H "x-csrf-token: $csrf" -H 'content-type: application/json' "$@"; }

cfg() { # $1 = JSON list of wans
  echo "{\"mode\":\"failover\",\"wans\":$1,\"health\":{\"targets\":[\"1.1.1.1\"],\"interval_s\":300,\"fail_count\":20,\"recover_count\":20}}"
}
apply_and_confirm() {
  call -X PUT "$B/wan/config" -d "$1" >/dev/null
  id=$(call -X POST "$B/wan/apply" | python3 -c 'import sys,json;print(json.load(sys.stdin)["id"])')
  call -X POST "$B/wan/confirm" -d "{\"id\":\"$id\"}" >/dev/null
}

echo "--- apply: $dev (priority 1) + lfwan0 (priority 2)"
apply_and_confirm "$(cfg "[{\"interface\":\"$dev\",\"gateway\":\"$gw\",\"priority\":1,\"weight\":50,\"enabled\":true},{\"interface\":\"lfwan0\",\"gateway\":\"10.81.0.1\",\"priority\":2,\"weight\":50,\"enabled\":true}]")"
ip -4 route show proto 99
ip -4 route show proto 99 | grep -q "default via $gw dev $dev .*metric 11" || { echo "FAIL: primary route missing" >&2; exit 1; }
ip -4 route show proto 99 | grep -q "default via 10.81.0.1 dev lfwan0 .*metric 12" || { echo "FAIL: backup route missing" >&2; exit 1; }
ping -n -c1 -W2 "$gw" >/dev/null && echo "gateway still answers"
echo "status (interfaces seen as up): $(call "$B/wan/status")"

echo "--- remove every WAN"
apply_and_confirm "$(cfg '[]')"
[ -z "$(ip -4 route show proto 99)" ] || { echo "FAIL: proto 99 routes remain" >&2; exit 1; }
echo "wan-host: ok"
