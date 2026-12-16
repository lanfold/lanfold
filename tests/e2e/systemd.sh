#!/usr/bin/env bash
# Runs the dnsmasq backend against the real systemd and the real lanfold-dnsmasq.service.
# This CHANGES the machine, so it needs root and is never run by CI or `cargo test`:
#   sudo bash tests/e2e/systemd.sh
# It installs the unit, adds a dummy link `lfdummy0` (10.99.0.1/24) to serve on and removes
# all of it again when it ends. The machine's real links, routes and DNS are not touched;
# dnsmasq binds only the dummy link's address. Needs dnsmasq, dig and a built test binary
# (run the first line below as your normal user, then the second with sudo).
#   cargo test -p lanfold-backend-dnsmasq --test real_systemd --no-run
#   sudo bash tests/e2e/systemd.sh
set -euo pipefail
cd "$(dirname "$0")/../.."

[ "$(id -u)" = 0 ] || { echo "run with sudo (this installs a systemd unit)" >&2; exit 1; }
bin=$(find target/debug/deps -maxdepth 1 -type f -name 'real_systemd-*' -perm -u+x ! -name '*.d' \
  -printf '%T@ %p\n' | sort -n | tail -1 | cut -d' ' -f2)
[ -n "$bin" ] || { echo "build the test binary first (see the top of this file)" >&2; exit 1; }
unit=/etc/systemd/system/lanfold-dnsmasq.service
conf=/etc/lanfold/dnsmasq/lanfold.conf
[ ! -e "$unit" ] && [ ! -e "$conf" ] || { echo "$unit or $conf exists already; not touching it" >&2; exit 1; }
ip link show lfdummy0 >/dev/null 2>&1 && { echo "lfdummy0 exists already" >&2; exit 1; }

cleanup() {
  systemctl stop lanfold-dnsmasq.service 2>/dev/null || true
  systemctl disable lanfold-dnsmasq.service 2>/dev/null || true
  rm -f "$unit" "$conf" /var/lib/lanfold/dnsmasq.leases
  rmdir /etc/lanfold/dnsmasq /etc/lanfold 2>/dev/null || true  # only if empty
  systemctl daemon-reload
  ip link del lfdummy0 2>/dev/null || true
}
trap cleanup EXIT

cp packaging/systemd/lanfold-dnsmasq.service "$unit"
systemctl daemon-reload
mkdir -p /var/lib/lanfold
ip link add lfdummy0 type dummy
ip addr add 10.99.0.1/24 dev lfdummy0
ip link set lfdummy0 up
LANFOLD_TEST_SYSTEMD=1 "$PWD/$bin" --nocapture
echo "systemd: ok"
