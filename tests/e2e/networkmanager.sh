#!/usr/bin/env bash
# Runs lanfold-backend-nm against a real NetworkManager. Everything happens in private
# user/mount/network namespaces: its own D-Bus, its own NetworkManager, its own veth pair
# and an empty /etc/NetworkManager, so the machine's network and profiles are not touched.
# Needs NetworkManager, dbus-daemon, iproute2 and nmcli installed; as root or with
# unprivileged user namespaces allowed.
set -euo pipefail
cd "$(dirname "$0")/../.."

# CI builds as a normal user and passes the test binary in BIN; locally it is built here.
if [ -z "${BIN:-}" ]; then
  cargo test -p lanfold-backend-nm --test real_nm --no-run -q
  bin=$(find target/debug/deps -maxdepth 1 -type f -name 'real_nm-*' -perm -u+x ! -name '*.d' \
    -printf '%T@ %p\n' | sort -n | tail -1 | cut -d' ' -f2)
  [ -n "$bin" ] || { echo "real_nm test binary not found" >&2; exit 1; }
  BIN="$PWD/$bin"
fi
export BIN

if [ "$(id -u)" = 0 ]; then ns=(unshare -mn); else ns=(unshare -rUmn); fi
"${ns[@]}" bash -eu -c '
T=$(mktemp -d)
mount -t tmpfs tmpfs /run
mount -t tmpfs tmpfs /etc/NetworkManager   # where NetworkManager keeps its profiles
mount -t tmpfs tmpfs /var/lib/NetworkManager
# Some distros (Ubuntu) make NetworkManager read netplan files it may not be allowed to open
for d in /etc/netplan /usr/lib/netplan; do [ -d $d ] && mount -t tmpfs tmpfs $d; done
[ -d /usr/lib/NetworkManager/conf.d ] && mount -t tmpfs tmpfs /usr/lib/NetworkManager/conf.d
mkdir -p /run/dbus /run/NetworkManager
trap "kill \$(jobs -p) 2>/dev/null || true; rm -rf $T" EXIT

cat >$T/bus.conf <<CONF
<busconfig><type>system</type><listen>unix:path=/run/dbus/system_bus_socket</listen>
<policy context="default"><allow user="*"/><allow own="*"/><allow send_destination="*" eavesdrop="true"/><allow eavesdrop="true"/></policy>
</busconfig>
CONF
cat >$T/nm.conf <<CONF
[main]
plugins=keyfile
auth-polkit=false
no-auto-default=*
[device-lf]
match-device=interface-name:veth*
managed=1
CONF

ip link add veth0 type veth peer name veth1
ip link set veth0 up; ip link set veth1 up
# No udev here, and NetworkManager leaves devices udev has not "initialized" strictly
# unmanaged. sysfs shows the links of this namespace once remounted; a udev database entry
# per link (what udevd writes when it has seen it) stands in for udev.
mount -t sysfs sysfs /sys
mkdir -p /run/udev/data
for i in veth0 veth1 lo; do echo "I:1" >/run/udev/data/n$(cat /sys/class/net/$i/ifindex); done
dbus-daemon --config-file=$T/bus.conf --nofork &
NetworkManager --no-daemon --config=$T/nm.conf >$T/nm.log 2>&1 &
for _ in $(seq 50); do nmcli -t general status >/dev/null 2>&1 && break; sleep 0.2; done
nmcli -t general status >/dev/null || { cat $T/nm.log; echo "NetworkManager did not start" >&2; exit 1; }
# no udev in here, so NetworkManager starts with the veths unmanaged: say so explicitly
for _ in $(seq 50); do nmcli -t -f DEVICE device | grep -q "^veth0$" && break; sleep 0.2; done
nmcli device set veth0 managed yes; nmcli device set veth1 managed yes

LANFOLD_TEST_NM=1 "$BIN" --nocapture || { cat $T/nm.log | tail -30; exit 1; }
echo "networkmanager: ok"
'
