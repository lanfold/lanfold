#!/usr/bin/env bash
# Runs lanfold-backend-wan with the real `ip` and a real health monitor, in private user and
# network namespaces (two veth pairs standing in for two uplinks; the far ends answer pings):
# the machine's routes are not touched. Needs iproute2.
set -euo pipefail
cd "$(dirname "$0")/../.."

if [ -z "${BIN:-}" ]; then
  cargo test -p lanfold-backend-wan --test real_routes --no-run -q
  bin=$(find target/debug/deps -maxdepth 1 -type f -name 'real_routes-*' -perm -u+x ! -name '*.d' \
    -printf '%T@ %p\n' | sort -n | tail -1 | cut -d' ' -f2)
  [ -n "$bin" ] || { echo "real_routes test binary not found" >&2; exit 1; }
  BIN="$PWD/$bin"
fi
export BIN

if [ "$(id -u)" = 0 ]; then ns=(unshare -n); else ns=(unshare -rUn); fi
"${ns[@]}" bash -eu -c '
# The far ends live in a namespace of their own, so a ping to them really crosses the link.
unshare -n sleep 600 &
far=$!
trap "kill $far 2>/dev/null || true" EXIT
sleep 0.3
for i in 0 1; do
  ip link add wan$i type veth peer name lan$i
  ip link set lan$i netns $far
  ip addr add 10.80.$i.2/24 dev wan$i
  ip link set wan$i up
  nsenter -t $far -n ip addr add 10.80.$i.1/24 dev lan$i
  nsenter -t $far -n ip link set lan$i up
done
ip link set lo up
LANFOLD_TEST_WAN=$far "$BIN" --nocapture
echo "wan: ok"
'
