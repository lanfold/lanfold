import type { FirewallState, LanState } from "../src/api/types.ts";

const initialLan = (): LanState => ({
  backend: "dnsmasq",
  subnet: "10.0.0.0/24",
  wan_iface: "wlan1",
  lan_iface: "eth0",
  unapplied: 2,
  general: {
    domain_required: true,
    authoritative: true,
    local_server: "/lan/",
    local_domain: "lan",
    expand_hosts: true,
    rebind_protection: true,
    dns_forwardings: ["1.1.1.1", "8.8.8.8"],
    cache_size: 1000,
  },
  static_leases: [
    { id: "sl-1", hostname: "armzi-pc", mac: "3c:7c:3f:aa:10:01", ip: "10.0.0.10", lease_time: "infinite", tag: null, status: "online" },
    { id: "sl-2", hostname: "nas", mac: "00:11:32:ab:cd:ef", ip: "10.0.0.20", lease_time: "infinite", tag: null, status: "offline" },
    { id: "sl-3", hostname: "iphone", mac: "a4:83:e7:12:34:56", ip: "10.0.0.30", lease_time: "12h", tag: null, status: "pending" },
  ],
  hostnames: [
    { id: "hn-1", hostname: "pi.lan", ip: "10.0.0.1" },
    { id: "hn-2", hostname: "portainer.lan", ip: "10.0.0.1" },
    { id: "hn-3", hostname: "ads.example.com", ip: "0.0.0.0" },
  ],
  dhcp: {
    enabled: true,
    start: 100,
    limit: 150,
    lease_time: "12h",
    options: ["6,10.0.0.1", "3,10.0.0.1"],
  },
  active_leases: [
    { hostname: "ARMZI-PC", ip: "10.0.0.10", mac: "3c:7c:3f:aa:10:01", expires_s: null, is_static: true },
    { hostname: "iPhone", ip: "10.0.0.57", mac: "a4:83:e7:12:34:56", expires_s: 37_140, is_static: false },
    { hostname: null, ip: "10.0.0.188", mac: "b8:27:eb:00:11:22", expires_s: 25_320, is_static: false },
  ],
  resolv: {
    ignore_resolv: false,
    resolv_file: "/tmp/resolv.conf.d/resolv.conf.auto",
    hosts_files: ["/etc/hosts"],
  },
  advanced: {
    log_queries: false,
    sequential_ip: true,
    max_leases: 150,
  },
});

const initialFirewall = (): FirewallState => ({
  unapplied: 0,
  defaults: {
    syn_flood: true,
    drop_invalid: true,
    input: "reject",
    output: "accept",
    forward: "reject",
    backend: "nftables (table inet lanfold)",
  },
  status: {
    nftables_active: true,
    total_rules: 47,
    dropped_today: 1284,
    conntrack_used: 213,
    conntrack_max: 65536,
    docker_forward_policy: "DROP (DOCKER-USER)",
  },
  zones: [
    { id: "z-lan", name: "lan", forwardings: ["wan"], input: "accept", output: "accept", forward: "accept", masquerading: false, mss_clamping: false, covered: "eth0" },
    { id: "z-wan", name: "wan", forwardings: ["REJECT"], input: "reject", output: "accept", forward: "reject", masquerading: true, mss_clamping: true, covered: "wlan1" },
    { id: "z-ts", name: "vpn", forwardings: ["lan", "wan"], input: "accept", output: "accept", forward: "accept", masquerading: true, mss_clamping: false, covered: "tailscale0" },
    { id: "z-dk", name: "docker", forwardings: ["wan"], input: "accept", output: "accept", forward: "accept", masquerading: true, mss_clamping: false, covered: "docker0 (DOCKER-USER)" },
  ],
  traffic_rules: [
    { id: "tr-1", name: "Allow-DHCP-Renew", match: "IPv4 UDP wan:67 → Pi:68", action: "accept", enabled: true },
    { id: "tr-2", name: "Allow-Ping", match: "ICMP echo-request from wan", action: "accept", enabled: true },
    { id: "tr-3", name: "Block-Panel-From-WAN", match: "TCP wan → Pi:8080,9443,19999,22", action: "drop", enabled: true },
    { id: "tr-4", name: "Allow-Tailscale-UDP", match: "UDP wan → Pi:41641", action: "accept", enabled: true },
    { id: "tr-5", name: "Docker-LAN-Forward", match: "forward lan ⇄ wan (DOCKER-USER)", action: "accept", enabled: true },
  ],
  port_forwards: [
    { id: "pf-1", name: "nas-web", match: "TCP tailscale:8443", target: "10.0.0.20:443", enabled: false },
  ],
  nat_rules: [
    { id: "nr-1", name: "Masquerade-WAN", outbound_zone: "wan", source: "10.0.0.0/24", target: "MASQUERADE", enabled: true },
  ],
  custom_rules: "# Additional nftables statements (inet lanfold)\n# add rule inet lanfold input tcp dport 9100 drop\n",
});

let lanState: LanState = initialLan();
let firewallState: FirewallState = initialFirewall();

export function getLan(): LanState {
  return lanState;
}

export function saveLan(next: LanState, apply: boolean): LanState {
  lanState = {
    ...next,
    unapplied: apply ? 0 : next.unapplied + 1,
    static_leases: apply
      ? next.static_leases.map((s) => (s.status === "pending" ? { ...s, status: "offline" as const } : s))
      : next.static_leases,
  };
  return lanState;
}

export function resetLan(): LanState {
  lanState = { ...initialLan(), unapplied: 0 };
  return lanState;
}

export function getFirewall(): FirewallState {
  return firewallState;
}

export function saveFirewall(next: FirewallState, apply: boolean): FirewallState {
  firewallState = {
    ...next,
    unapplied: apply ? 0 : next.unapplied + 1,
  };
  return firewallState;
}

export function resetFirewall(): FirewallState {
  firewallState = initialFirewall();
  return firewallState;
}

export function getFirewallRuleset(): { ruleset: string } {
  return {
    ruleset: `table inet lanfold {
  chain input {
    type filter hook input priority filter; policy ${firewallState.defaults.input};
    ct state invalid drop
    ct state established,related accept
    iif "lo" accept
    iif "eth0" accept
    iif "tailscale0" accept
    udp dport 68 accept comment "Allow-DHCP-Renew"
    icmp type echo-request accept comment "Allow-Ping"
    udp dport 41641 accept comment "Allow-Tailscale-UDP"
    tcp dport { 8080, 9443, 19999, 22 } iif "wlan1" drop comment "Block-Panel-From-WAN"
  }
  chain forward {
    type filter hook forward priority filter; policy ${firewallState.defaults.forward};
    ct state established,related accept
    iif "eth0" oif "wlan1" accept
    iif "tailscale0" oif { "eth0", "wlan1" } accept
  }
  chain postrouting {
    type nat hook postrouting priority srcnat; policy accept;
    oif "wlan1" masquerade
  }
}`,
  };
}
