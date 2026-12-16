#!/usr/bin/env bash
# Runs lanfold-backend-hostapd against a real hostapd on virtual Wi-Fi radios (the kernel's
# mac80211_hwsim), one acting as the access point and one scanning for it. This CHANGES the
# machine a little, so it needs root and is never run by CI or `cargo test`:
#   cargo test -p lanfold-backend-hostapd --test real_hostapd --no-run
#   sudo bash tests/e2e/hostapd.sh
# It loads mac80211_hwsim (and unloads it again if it was not loaded before), moves its two
# radios into a private network namespace, and leaves the machine's own Wi-Fi alone: the
# radios it uses are the ones the module has just created. Needs hostapd, iw and the module.
set -euo pipefail
cd "$(dirname "$0")/../.."

[ "$(id -u)" = 0 ] || { echo "run with sudo (this loads a kernel module)" >&2; exit 1; }
command -v hostapd >/dev/null || { echo "install hostapd first (apt install hostapd)" >&2; exit 1; }
bin=$(find target/debug/deps -maxdepth 1 -type f -name 'real_hostapd-*' -perm -u+x ! -name '*.d' \
  -printf '%T@ %p\n' | sort -n | tail -1 | cut -d' ' -f2)
[ -n "$bin" ] || { echo "build the test binary first (see the top of this file)" >&2; exit 1; }
[ ! -d /sys/module/mac80211_hwsim ] || { echo "mac80211_hwsim is loaded already; not touching it" >&2; exit 1; }

before=$(ls /sys/class/ieee80211)
modprobe mac80211_hwsim radios=2
holder=
cleanup() {
  [ -z "$holder" ] || kill "$holder" 2>/dev/null || true
  sleep 1
  modprobe -r mac80211_hwsim 2>/dev/null || true
}
trap cleanup EXIT
sleep 1
new=$(comm -13 <(echo "$before" | sort) <(ls /sys/class/ieee80211 | sort))
set -- $new
[ "$#" = 2 ] || { echo "expected two new radios, got: $new" >&2; exit 1; }

unshare -n sleep 600 &
holder=$!
sleep 0.5
for phy in "$@"; do iw phy "$phy" set netns "$holder"; done
sleep 0.5
ns() { nsenter -t "$holder" -n "$@"; }
ifaces=($(ns iw dev | awk '/Interface/ {print $2}'))
[ "${#ifaces[@]}" = 2 ] || { echo "expected two interfaces in the namespace" >&2; exit 1; }
for i in "${ifaces[@]}"; do ns ip link set "$i" up; done
ns env LF_AP_IFACE="${ifaces[0]}" LF_CLIENT_IFACE="${ifaces[1]}" "$PWD/$bin" --nocapture
echo "hostapd: ok"
