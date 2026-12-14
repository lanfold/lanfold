import type { LanState } from "../src/api/types.ts";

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

let lanState: LanState = initialLan();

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
