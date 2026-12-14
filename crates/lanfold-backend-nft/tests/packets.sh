#!/bin/sh
# Sends real packets through the ruleset Lanfold generates.
# Needs root and a disposable network namespace: either a privileged container
#   docker run --rm --privileged --network none -v <dir with render>:/r:ro \
#     -v <this dir>:/t:ro <image with nft, iproute2, netcat-openbsd> sh /t/packets.sh
# or `sudo unshare --net env RENDER=... CFG=... sh packets.sh` (what CI does).
#
# Topology: this namespace is the router (eth0 = wan side, eth1 = lan side);
# namespaces `lan` (10.1.0.2) and `wan` (10.2.0.2) are the hosts behind it.
set -u
RENDER=${RENDER:-/r/render}
CFG=${CFG:-/t/packets.json}
# The suggested default: the same plus what a WAN link needs (DHCP renew, DHCPv6, ICMPv6).
CFG2=${CFG2:-$(dirname "$CFG")/packets-default.json}
ip link set lo up 2>/dev/null
fails=0
check() { # check <expected: ok|blocked> <name> <command...>
  expect=$1; name=$2; shift 2
  if "$@" >/dev/null 2>&1; then got=ok; else got=blocked; fi
  if [ "$got" = "$expect" ]; then echo "PASS  $name ($got)"; else echo "FAIL  $name: expected $expect, got $got"; fails=$((fails + 1)); fi
}
ip netns add lan; ip netns add wan
ip link add eth1 type veth peer name l0 netns lan
ip link add eth0 type veth peer name w0 netns wan
ip addr add 10.1.0.1/24 dev eth1; ip link set eth1 up
ip addr add 10.2.0.1/24 dev eth0; ip link set eth0 up
ip -n lan addr add 10.1.0.2/24 dev l0; ip -n lan link set l0 up; ip -n lan link set lo up; ip -n lan route add default via 10.1.0.1
ip -n wan addr add 10.2.0.2/24 dev w0; ip -n wan link set w0 up; ip -n wan link set lo up; ip -n wan route add 10.1.0.0/24 via 10.2.0.1
echo 1 > /proc/sys/net/ipv4/ip_forward
# IPv6 on the wan side, for the neighbour-discovery checks below.
for ns in "" "ip netns exec wan"; do $ns sysctl -qw net.ipv6.conf.all.disable_ipv6=0 net.ipv6.conf.default.disable_ipv6=0 2>/dev/null; done
ip -6 addr add fd00:2::1/64 dev eth0 nodad 2>/dev/null; ip -n wan -6 addr add fd00:2::2/64 dev w0 nodad 2>/dev/null
nc -l -k 22 >/dev/null 2>&1 &
nc -l -k 8080 >/dev/null 2>&1 &
ip netns exec lan nc -l -k 443 >/dev/null 2>&1 &
sleep 1
ping_from() { ip netns exec "$1" ping -c1 -W1 "$2"; }
port_from() { ip netns exec "$1" nc -z -w2 "$2" "$3"; }

echo "--- control: no ruleset, everything is reachable"
check ok "wan -> router ping" ping_from wan 10.2.0.1
check ok "wan -> router :8080" port_from wan 10.2.0.1 8080
check ok "wan -> lan host (forwarded)" ping_from wan 10.1.0.2

$RENDER < $CFG > /tmp/ruleset.nft || { echo "FAIL  render"; exit 1; }
nft -f /tmp/ruleset.nft || { echo "FAIL  nft refused the generated ruleset"; cat /tmp/ruleset.nft; exit 1; }

echo "--- with the Lanfold ruleset"
check ok      "lan -> router ping (lan input accept)"        ping_from lan 10.1.0.1
check blocked "wan -> router ping (wan input reject)"        ping_from wan 10.2.0.1
check ok      "wan -> router :22 (explicit allow rule)"      port_from wan 10.2.0.1 22
check blocked "wan -> router :8080 (wan input reject)"       port_from wan 10.2.0.1 8080
check ok      "lan -> wan host (forwarding lan->wan + NAT)"  ping_from lan 10.2.0.2
check blocked "wan -> lan host (no forwarding wan->lan)"     ping_from wan 10.1.0.2
check ok      "wan :8443 -> lan host :443 (port forward)"    port_from wan 10.2.0.1 8443
check blocked "wan -> lan host :443 directly (only via DNAT)" port_from wan 10.1.0.2 443

echo "--- IPv6 on the WAN: neighbour discovery is ICMPv6, which a plain reject also blocks"
ping6_from() { ip netns exec "$1" ping -6 -c1 -W1 "$2"; }
nft delete table inet lanfold
ip -n wan neigh flush all 2>/dev/null; ip neigh flush all 2>/dev/null
if ping6_from wan fd00:2::1 >/dev/null 2>&1; then
  ok_control=1; echo "PASS  control: wan -> router over IPv6, no ruleset (ok)"
else
  ok_control=0; echo "SKIP  IPv6 is not usable in this namespace; the IPv6 checks are skipped"
fi
if [ "$ok_control" = 1 ]; then
  nft -f /tmp/ruleset.nft
  ip -n wan neigh flush all 2>/dev/null; ip neigh flush all 2>/dev/null
  check blocked "wan -> router over IPv6 with only SSH and the panel allowed (ND is rejected)" ping6_from wan fd00:2::1
  $RENDER < $CFG2 > /tmp/ruleset2.nft || { echo "FAIL  render the default"; fails=$((fails + 1)); }
  nft -f /tmp/ruleset2.nft && echo "PASS  nft accepts the suggested default (DHCP renew, DHCPv6 and ICMPv6 rules load)" || { echo "FAIL  nft refused the suggested default"; fails=$((fails + 1)); }
  ip -n wan neigh flush all 2>/dev/null; ip neigh flush all 2>/dev/null
  check ok "wan -> router over IPv6 with Allow-ICMPv6" ping6_from wan fd00:2::1
  check blocked "wan -> router :8080 is still refused under the default" port_from wan 10.2.0.1 8080
  check ok "wan -> router :22 is still allowed under the default" port_from wan 10.2.0.1 22
  nft list table inet lanfold | grep -q 'udp dport 68 accept comment "Allow-DHCP-Renew"' && echo "PASS  the DHCP renew rule is in the kernel" || { echo "FAIL  DHCP renew rule missing"; fails=$((fails + 1)); }
  nft list table inet lanfold | grep -q 'ip6 saddr fe80::/10 udp dport 546 accept' && echo "PASS  the DHCPv6 rule is in the kernel" || { echo "FAIL  DHCPv6 rule missing"; fails=$((fails + 1)); }
fi

echo "--- after deleting our table the control behaviour returns"
nft delete table inet lanfold 2>/dev/null
check ok "wan -> router :8080 again" port_from wan 10.2.0.1 8080
check ok "wan -> router ping again" ping_from wan 10.2.0.1

[ "$fails" -eq 0 ] && echo "ALL PASSED" || echo "$fails FAILED"
exit "$fails"
