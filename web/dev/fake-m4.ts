import type {
  BandwidthState,
  DevicesState,
  RoutesState,
  WanState,
  WifiState,
} from "../src/api/types.ts";

const GB = 1024 ** 3;
const MB = 1024 ** 2;

const HOURLY_RX = [0.22, 0.23, 0.23, 0.17, 0.26, 0.27, 0.22, 0.28, 0.3, 0.41, 0.76, 0.94, 0.99, 0.66, 0.9, 1.17, 0.85, 0.99, 0.71, 0.83, 0.87, 0.55, 0.38, 0.28];
const HOURLY_TX = [0.06, 0.07, 0.07, 0.04, 0.07, 0.04, 0.04, 0.07, 0.05, 0.13, 0.13, 0.15, 0.16, 0.2, 0.16, 0.36, 0.28, 0.26, 0.23, 0.27, 0.16, 0.09, 0.06, 0.07];

export function getBandwidth(range: string, wan: string): BandwidthState {
  const mult = range === "7d" ? 6.4 : range === "month" ? 24.5 : 1;
  const wanMult = wan === "all" ? 1 : wan === "uplink" ? 0.91 : 0.09;
  const scale = mult * wanMult;

  return {
    range: (["today", "7d", "month", "custom"].includes(range) ? range : "today") as BandwidthState["range"],
    wan,
    summary: {
      rx_b: Math.round(18.7 * GB * scale),
      tx_b: Math.round(2.6 * GB * scale),
      top_name: "ARMZI-PC",
      top_pct: 52,
      peak_window: "21:00–22:00",
      peak_mbps: 86,
      total_devices: 9,
      online_devices: 5,
    },
    hourly: HOURLY_RX.map((rx, h) => ({
      label: `${String(h).padStart(2, "0")}:00`,
      rx_b: Math.round(rx * GB * scale),
      tx_b: Math.round((HOURLY_TX[h] ?? 0.1) * GB * scale),
    })),
    devices: [
      { id: "d1", name: "ARMZI-PC", ip: "10.0.0.10", kind: "pc", rx_b: Math.round(9.8 * GB * scale), tx_b: Math.round(1.2 * GB * scale), pct: 52, conns: 412, quota_label: null, quota_pct: null },
      { id: "d2", name: "Living-TV", ip: "10.0.0.31", kind: "tv", rx_b: Math.round(4.1 * GB * scale), tx_b: Math.round(0.1 * GB * scale), pct: 20, conns: 38, quota_label: null, quota_pct: null },
      { id: "d3", name: "iPhone", ip: "10.0.0.57", kind: "phone", rx_b: Math.round(2.3 * GB * scale), tx_b: Math.round(0.4 * GB * scale), pct: 13, conns: 96, quota_label: null, quota_pct: null },
      { id: "d4", name: "Switch", ip: "10.0.0.44", kind: "game", rx_b: Math.round(1.6 * GB * scale), tx_b: Math.round(0.2 * GB * scale), pct: 9, conns: 22, quota_label: "60 GB/mo", quota_pct: 78 },
      { id: "d5", name: "gw-pi (containers)", ip: "172.17.0.0/16", kind: "container", rx_b: Math.round(0.9 * GB * scale), tx_b: Math.round(0.6 * GB * scale), pct: 7, conns: 57, quota_label: null, quota_pct: null },
    ],
    protocols: [
      { name: "HTTPS (443/tcp)", rx_b: Math.round(11.2 * GB * scale), tx_b: Math.round(1.4 * GB * scale), pct: 60 },
      { name: "QUIC (443/udp)", rx_b: Math.round(5.4 * GB * scale), tx_b: Math.round(0.5 * GB * scale), pct: 28 },
      { name: "Tailscale (41641/udp)", rx_b: Math.round(0.8 * GB * scale), tx_b: Math.round(0.6 * GB * scale), pct: 7 },
      { name: "DNS (53)", rx_b: Math.round(0.1 * GB * scale), tx_b: Math.round(0.1 * GB * scale), pct: 1 },
      { name: "Other", rx_b: Math.round(0.7 * GB * scale), tx_b: Math.round(0.2 * GB * scale), pct: 4 },
    ],
    quota: {
      cycle: "monthly_1",
      warn_80: true,
      exceed_action: "throttle_2m",
      retention: "90d",
    },
  };
}

let routesState: RoutesState = {
  neighbours: [
    { ip: "172.16.40.1", mac: "a0:b1:c2:00:00:ff", iface: "wlan1", hostname: "upstream gateway", state: "REACHABLE" },
    { ip: "10.0.0.10", mac: "3c:7c:3f:aa:10:01", iface: "eth0", hostname: "ARMZI-PC", state: "REACHABLE" },
    { ip: "10.0.0.20", mac: "00:11:32:ab:cd:ef", iface: "eth0", hostname: "nas", state: "STALE" },
    { ip: "10.0.0.57", mac: "a4:83:e7:12:34:56", iface: "eth0", hostname: "iPhone", state: "DELAY" },
    { ip: "172.17.0.2", mac: "02:42:ac:11:00:02", iface: "docker0", hostname: "portainer", state: "REACHABLE" },
  ],
  ipv4: [
    { target: "default", gateway: "172.16.40.1", iface: "wlan1", metric: 100, protocol: "dhcp", table: "main" },
    { target: "10.0.0.0/24", gateway: null, iface: "eth0", metric: 100, protocol: "kernel", table: "main" },
    { target: "172.16.40.0/22", gateway: null, iface: "wlan1", metric: 100, protocol: "kernel", table: "main" },
    { target: "172.17.0.0/16", gateway: null, iface: "docker0", metric: 0, protocol: "kernel", table: "main" },
    { target: "100.64.0.0/10", gateway: null, iface: "tailscale0", metric: 0, protocol: "boot", table: "52 (tailscale)" },
    { target: "100.88.1.2", gateway: null, iface: "tailscale0", metric: 0, protocol: "boot", table: "52 (tailscale)" },
  ],
  ipv6: [
    { target: "fd7a:115c:a1e0::/48", gateway: null, iface: "tailscale0", metric: 256 },
    { target: "fe80::/64", gateway: null, iface: "eth0", metric: 1024 },
  ],
  static_routes: [
    { id: "sr-1", iface: "lan", target: "192.168.50.0/24", gateway: "10.0.0.20", metric: 10, table: "main" },
  ],
  policy_rules: `0:      from all lookup local
5210:   from all fwmark 0x80000/0xff0000 lookup main
5230:   from all fwmark 0x80000/0xff0000 lookup default
5250:   from all fwmark 0x80000/0xff0000 unreachable
5270:   from all lookup 52
32766:  from all lookup main
32767:  from all lookup default`,
};

export function getRoutes(): RoutesState {
  return routesState;
}

export function flushArp(): RoutesState {
  routesState = {
    ...routesState,
    neighbours: routesState.neighbours.filter((n) => n.state === "REACHABLE"),
  };
  return routesState;
}

export function saveRoutes(next: RoutesState): RoutesState {
  routesState = next;
  return routesState;
}

const initialDevices = (): DevicesState => ({
  unapplied: 1,
  new_alert: { name: "unknown-b827", vendor: "Raspberry Pi Foundation", seen_at: "12:03" },
  devices: [
    {
      id: "dev-1", name: "ARMZI-PC", vendor: "ASUSTek · Windows", kind: "pc",
      ip: "10.0.0.10", mac: "3c:7c:3f:aa:10:01", is_static: true, status: "online",
      today_b: 11.0 * GB, internet: true, schedule_label: null,
      outbound: "auto", dns_filter: "default", quota: "", notify_first_online: false,
    },
    {
      id: "dev-2", name: "nas", vendor: "Synology", kind: "nas",
      ip: "10.0.0.20", mac: "00:11:32:ab:cd:ef", is_static: true, status: "offline",
      today_b: 0.3 * GB, internet: true, schedule_label: null,
      outbound: "auto", dns_filter: "default", quota: "", notify_first_online: false,
    },
    {
      id: "dev-3", name: "Living-TV", vendor: "Samsung", kind: "tv",
      ip: "10.0.0.31", mac: "8c:79:f5:22:10:9a", is_static: false, status: "online",
      today_b: 4.2 * GB, internet: true, schedule_label: "01:00–07:00",
      outbound: "auto", dns_filter: "default", quota: "", notify_first_online: false,
    },
    {
      id: "dev-4", name: "Switch", vendor: "Nintendo", kind: "game",
      ip: "10.0.0.44", mac: "98:41:5c:10:20:30", is_static: true, status: "online",
      today_b: 1.8 * GB, internet: true, schedule_label: "22:00–07:00",
      outbound: "auto", dns_filter: "strict", quota: "60 GB / month", notify_first_online: false,
    },
    {
      id: "dev-5", name: "iPhone", vendor: "Apple · Random MAC", kind: "phone",
      ip: "10.0.0.57", mac: "a4:83:e7:12:34:56", is_static: false, status: "online",
      today_b: 2.7 * GB, internet: true, schedule_label: null,
      outbound: "auto", dns_filter: "default", quota: "", notify_first_online: false,
    },
    {
      id: "dev-6", name: "unknown-b827", vendor: "Raspberry Pi Foundation", kind: "other",
      ip: "10.0.0.188", mac: "b8:27:eb:00:11:22", is_static: false, status: "new",
      today_b: 12 * MB, internet: false, schedule_label: null,
      outbound: "auto", dns_filter: "default", quota: "", notify_first_online: false,
    },
  ],
  defaults: {
    unknown_policy: "approve",
    notify_new: true,
  },
});

let devicesState: DevicesState = initialDevices();
export const getDevices = () => devicesState;
export const saveDevices = (next: DevicesState, apply: boolean) => {
  devicesState = {
    ...next,
    unapplied: apply ? 0 : next.unapplied + 1,
    new_alert: apply ? null : next.new_alert,
    devices: apply ? next.devices.map((d) => (d.status === "new" ? { ...d, status: "online" as const } : d)) : next.devices,
  };
  return devicesState;
};
export const resetDevices = () => {
  devicesState = { ...initialDevices(), unapplied: 0 };
  return devicesState;
};

const initialWan = (): WanState => ({
  unapplied: 0,
  summary: {
    active_name: "uplink",
    active_detail: "WiFi client · 14 ms",
    mode: "failover",
    standby_label: "phone (usb0)",
    last_switch: "09:15",
    last_outage: "2m 41s",
    uptime_30d: "99.82%",
    downtime_30d_m: 78,
  },
  wans: [
    {
      id: "w-1", priority: 1, name: "uplink", iface: "wlan1", kind: "WiFi client",
      status: "active", ip: "172.16.41.87", latency_ms: 14, loss_pct: 0, weight: 3, enabled: true,
      protocol: "WiFi client", device: "wlan1", mtu: 1500, vlan_id: "", note: "Primary 5 GHz uplink",
    },
    {
      id: "w-2", priority: 2, name: "phone", iface: "usb0", kind: "USB tethering",
      status: "standby", ip: "172.20.10.4", latency_ms: 38, loss_pct: 0, weight: 1, enabled: true,
      protocol: "USB tethering", device: "usb0", mtu: 1500, vlan_id: "", note: "Phone tethering backup",
    },
    {
      id: "w-3", priority: 3, name: "fiber", iface: "eth1 (USB Ethernet)", kind: "PPPoE",
      status: "unplugged", ip: null, latency_ms: null, loss_pct: null, weight: 3, enabled: false,
      protocol: "PPPoE", device: "eth1 (USB Ethernet · RTL8153)", mtu: 1492, vlan_id: "", note: "Bridge ONU via USB Ethernet",
    },
  ],
  policy: {
    mode: "failover",
    failback: "wait_2m",
    flush_conntrack: true,
    use_wan_dns: false,
  },
  health_check: {
    targets: ["1.1.1.1", "8.8.8.8", "9.9.9.9"],
    interval_s: 5,
    fail_count: 3,
    recover_count: 5,
    captive_portal_fail: true,
  },
  routing_rules: [
    { id: "rr-1", name: "Tailscale via primary", match: "UDP port 41641", wan: "uplink" },
    { id: "rr-2", name: "Switch gaming", match: "From 10.0.0.44", wan: "uplink → fiber" },
    { id: "rr-3", name: "Nightly backup", match: "To nas.example.com", wan: "fiber only" },
  ],
  history: [
    { time: "09:15:31", event: "uplink down (loss 100%) → switched to phone", duration: "2m 41s" },
    { time: "09:18:12", event: "uplink recovered → switched back", duration: "—" },
    { time: "12 Dec 23:02", event: "uplink captive portal > 30s → phone", duration: "48s" },
  ],
});

let wanState: WanState = initialWan();
export const getWan = () => wanState;
export const saveWan = (next: WanState, apply: boolean) => {
  wanState = { ...next, unapplied: apply ? 0 : next.unapplied + 1 };
  return wanState;
};
export const resetWan = () => {
  wanState = initialWan();
  return wanState;
};

const initialWifi = (): WifiState => ({
  unapplied: 0,
  radios: [
    {
      id: "radio1",
      hardware: "RTL8822BU (USB)",
      driver: "rtw88_8822bu",
      summary: "802.11ac · 5 GHz · Channel 44 (5.220 GHz) · VHT80 · TX power 20 dBm · Country TH",
      enabled: true,
      note: null,
      band_mode: "5 GHz · AC",
      channel: "auto",
      country: "TH - Thailand",
      tx_power: "auto (20 dBm)",
      power_saving: false,
      ifaces: [
        {
          id: "wifi-uplink",
          mode: "Client",
          essid: "UPSTREAM-5G",
          bssid: "A0:B1:C2:00:00:01",
          encryption: "WPA2-PSK",
          network: "uplink",
          signal_dbm: -58,
          rate: "433 / 390 Mbit/s",
          connected: true,
          enabled: true,
          mac_mode: "permanent",
          auto_connect: true,
        },
      ],
    },
    {
      id: "radio0",
      hardware: "Broadcom BCM43455 (onboard)",
      driver: "brcmfmac",
      summary: "802.11ac · disabled · no networks",
      enabled: false,
      note: "Unused: onboard antenna is weaker than USB adapter",
      band_mode: "5 GHz · AC",
      channel: "auto",
      country: "TH - Thailand",
      tx_power: "auto (20 dBm)",
      power_saving: false,
      ifaces: [],
    },
  ],
  scan_radio: "radio1",
  scan_time: "12:03:58",
  scan: [
    { ssid: "UPSTREAM-2G", bssid: "A0:B1:C2:00:00:03", channel: "6 (2.437 GHz)", mode: "Master", encryption: "WPA2", signal_dbm: -54, in_use: false },
    { ssid: "UPSTREAM-5G", bssid: "A0:B1:C2:00:00:01", channel: "44 (5.220 GHz)", mode: "Master", encryption: "WPA2", signal_dbm: -58, in_use: true },
    { ssid: "UPSTREAM-5G", bssid: "A0:B1:C2:00:00:02", channel: "149 (5.745 GHz)", mode: "Master", encryption: "WPA2", signal_dbm: -66, in_use: false },
    { ssid: "Room-304", bssid: "11:22:33:44:55:66", channel: "11 (2.462 GHz)", mode: "Master", encryption: "WPA2/3", signal_dbm: -77, in_use: false },
    { ssid: "TrueMove H Free WiFi", bssid: "77:88:99:AA:BB:CC", channel: "1 (2.412 GHz)", mode: "Master", encryption: "open", signal_dbm: -84, in_use: false },
  ],
});

let wifiState: WifiState = initialWifi();
export const getWifi = () => wifiState;
export const saveWifi = (next: WifiState, apply: boolean) => {
  wifiState = { ...next, unapplied: apply ? 0 : next.unapplied + 1 };
  return wifiState;
};
export const resetWifi = () => {
  wifiState = initialWifi();
  return wifiState;
};
export const rescanWifi = () => {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");
  wifiState = { ...wifiState, scan_time: `${hh}:${mm}:${ss}` };
  return wifiState;
};
