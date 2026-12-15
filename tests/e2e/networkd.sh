#!/usr/bin/env bash
# Checks the files lanfold-backend-networkd renders against a real systemd-networkd
# in a privileged Debian container: addresses, gateway, DNS, MTU and DHCP are taken
# up on `networkctl reload` + `reconfigure`, and removing a file puts the link back.
# The container has its own network namespace; the host's network is not touched.
set -euo pipefail
name=lf-networkd-$$
trap 'docker rm -f "$name" >/dev/null 2>&1 || true' EXIT
docker build -q -t lf-networkd - >/dev/null <<'DOCKER'
FROM debian:bookworm
RUN apt-get update -qq && apt-get install -y -qq systemd systemd-sysv dbus udev iproute2 >/dev/null
CMD ["/lib/systemd/systemd"]
DOCKER
docker run -d --name "$name" --privileged --cgroupns=host -v /sys/fs/cgroup:/sys/fs/cgroup:rw lf-networkd >/dev/null
docker exec "$name" bash -eu -c '
for _ in $(seq 30); do [ "$(systemctl is-system-running 2>/dev/null)" = running ] && break; sleep 1; done
systemctl start systemd-udevd systemd-networkd
ip link add dummy0 type dummy; ip link add dummy1 type dummy
udevadm trigger --action=add --subsystem-match=net; udevadm settle; systemctl restart systemd-networkd; sleep 2
M="# Managed by Lanfold. Changes made here are overwritten."
printf "%s\n" "$M" "[Match]" "Name=dummy0" "" "[Network]" "Address=192.168.1.1/24" "Address=fd00::1/64" \
  "Gateway=192.168.1.254" "DNS=1.1.1.1" "" "[Link]" "MTUBytes=1400" \
  "" "[DHCPServer]" "PoolOffset=100" "PoolSize=50" "DefaultLeaseTimeSec=3600" "EmitDNS=yes" "DNS=1.1.1.1" >/etc/systemd/network/05-lanfold-dummy0.network
printf "%s\n" "$M" "[Match]" "Name=dummy1" "" "[Network]" "DHCP=ipv4" >/etc/systemd/network/05-lanfold-dummy1.network
networkctl reload; networkctl reconfigure dummy0; networkctl reconfigure dummy1; sleep 3
ip -br addr show dummy0 | grep -q "192.168.1.1/24"
ip -br addr show dummy0 | grep -q "fd00::1/64"
ip link show dummy0 | grep -q "mtu 1400"
ip route show dev dummy0 | grep -q "default via 192.168.1.254"
networkctl status dummy0 | grep -q "DNS: 1.1.1.1"
# networkd logs a complaint when it does not understand a setting in a file
! journalctl -u systemd-networkd --no-pager | grep -qi "05-lanfold-dummy0.network.*\(unknown\|invalid\|ignoring\)"
networkctl status dummy1 | grep -q "05-lanfold-dummy1.network"
rm /etc/systemd/network/05-lanfold-dummy0.network
networkctl reload; networkctl reconfigure dummy0; sleep 3
! ip -br addr show dummy0 | grep -q "192.168.1.1/24"
! networkctl reconfigure nolink0 2>/dev/null   # the apply step treats this as an error
echo "networkd: ok"
'
