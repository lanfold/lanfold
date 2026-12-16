#!/usr/bin/env bash
# Runs lanfold-backend-dnsmasq against a real dnsmasq, with a real DHCP client and DNS
# queries, in private user/mount/network namespaces (a veth pair, the client on one end):
# the machine's network and any dnsmasq of its own are not touched.
# Needs dnsmasq (dnsmasq-base is enough), dhcpcd, dig and iproute2.
set -euo pipefail
cd "$(dirname "$0")/../.."

if [ -z "${BIN:-}" ]; then
  cargo test -p lanfold-backend-dnsmasq --test real_dnsmasq --no-run -q
  bin=$(find target/debug/deps -maxdepth 1 -type f -name 'real_dnsmasq-*' -perm -u+x ! -name '*.d' \
    -printf '%T@ %p\n' | sort -n | tail -1 | cut -d' ' -f2)
  [ -n "$bin" ] || { echo "real_dnsmasq test binary not found" >&2; exit 1; }
  BIN="$PWD/$bin"
fi
export BIN

if [ "$(id -u)" = 0 ]; then ns=(unshare -mn); else ns=(unshare -rUmn); fi
"${ns[@]}" bash -eu -c '
mount -t tmpfs tmpfs /run
mount -t sysfs sysfs /sys   # shows the links of this namespace
ip link add veth0 type veth peer name veth1
ip addr add 10.77.0.1/24 dev veth0
ip link set veth0 up; ip link set veth1 up; ip link set lo up
LANFOLD_TEST_DNSMASQ=1 "$BIN" --nocapture
echo "dnsmasq: ok"
'
