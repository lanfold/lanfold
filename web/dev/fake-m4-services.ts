import type {
  ContainersState,
  DiagnosticsState,
  GuestState,
  Ipv6State,
  SqmState,
  TailscaleState,
} from "../src/api/types.ts";

const MB = 1024 ** 2;
const GB = 1024 ** 3;

const initialGuest = (): GuestState => ({
  unapplied: 0,
  networks: [
    { id: "gn-lan", name: "lan", subnet: "10.0.0.0/24", vlan: "untagged", ports: "eth0", clients: 5, status: "active", status_label: "active" },
    { id: "gn-guest", name: "guest", subnet: "10.20.0.0/24", vlan: "20", ports: "eth0.20 + WiFi “Guest” (wlan0)", clients: 2, status: "active", status_label: "active" },
    { id: "gn-iot", name: "iot", subnet: "10.30.0.0/24", vlan: "30", ports: "eth0.30", clients: 0, status: "warn", status_label: "Requires managed switch" },
  ],
  matrix: [
    { from: "lan", to_lan: "self", to_guest: "allow", to_iot: "allow", to_internet: "allow", to_router: "All ports" },
    { from: "guest", to_lan: "deny", to_guest: "self", to_iot: "deny", to_internet: "allow", to_router: "DNS + DHCP only" },
    { from: "iot", to_lan: "deny", to_guest: "deny", to_iot: "self", to_internet: "limited", to_router: "DNS + DHCP + MQTT" },
  ],
  wifi: {
    enabled: true,
    radio: "radio0 (onboard) · Access Point",
    ssid: "Guest",
    password: "blue-river-42",
    client_isolation: true,
    rate_limit: "10 / 3 Mbit/s",
    schedule: "always",
    splash_page: false,
  },
  clients: [
    { name: "Galaxy-A54", ip: "10.20.0.103", today_b: 412 * MB },
    { name: "iPad", ip: "10.20.0.117", today_b: Math.round(1.1 * GB) },
  ],
});

let guestState = initialGuest();
export const getGuest = () => guestState;
export const saveGuest = (next: GuestState, apply: boolean) => {
  guestState = { ...next, unapplied: apply ? 0 : next.unapplied + 1 };
  return guestState;
};
export const resetGuest = () => {
  guestState = initialGuest();
  return guestState;
};

const initialIpv6 = (): Ipv6State => ({
  unapplied: 0,
  summary: {
    global_status: "None",
    global_detail: "Not provided by upstream",
    lan_prefix: "ULA /64",
    clients: 4,
    test_passed: false,
    test_detail: "ipv6.google.com unreachable",
  },
  wan6: [
    { name: "uplink (wlan1)", health: "warn", status: "No IPv6", detail: "No RA / DHCPv6 from upstream" },
    { name: "phone (usb0)", health: "info", status: "standby", detail: "" },
    { name: "fiber (eth1)", health: "off", status: "DHCPv6-PD /56 on link", detail: "" },
  ],
  ula_prefix: "fd12:3456:789a::/48",
  tailscale_ip: "fd7a:115c:a1e0::1",
  settings: {
    mode: "auto",
    ula_prefix: "fd12:3456:789a::/48",
    pd_hint: "/56",
    ra: "server",
    dhcpv6: "stateless",
    rdnss: true,
    block_inbound: true,
  },
  leases: [],
});

let ipv6State = initialIpv6();
export const getIpv6 = () => ipv6State;
export const saveIpv6 = (next: Ipv6State, apply: boolean) => {
  ipv6State = { ...next, unapplied: apply ? 0 : next.unapplied + 1 };
  return ipv6State;
};
export const resetIpv6 = () => {
  ipv6State = initialIpv6();
  return ipv6State;
};

const initialSqm = (): SqmState => ({
  unapplied: 0,
  summary: {
    active: true,
    qdisc: "cake",
    iface_label: "uplink (wlan1)",
    grade: "A+",
    loaded_delta: "+9 ms under full load",
    down_mbps: 82,
    up_mbps: 16,
    drops_today: 225,
    drops_pct: "0.004% of packets",
  },
  benchmark: {
    tested_at: "11:52 · ~300 MB used",
    rows: [
      { metric: "Idle latency", before: "14 ms", after: "14 ms", diff: "—" },
      { metric: "Download loaded latency", before: "+186 ms", after: "+9 ms", diff: "−177 ms", bad: true, good: true },
      { metric: "Upload loaded latency", before: "+241 ms", after: "+12 ms", diff: "−229 ms", bad: true, good: true },
      { metric: "Download", before: "91 Mbit/s", after: "82 Mbit/s", diff: "−10%" },
      { metric: "Upload", before: "18 Mbit/s", after: "16 Mbit/s", diff: "−11%" },
    ],
  },
  settings: {
    enabled: true,
    iface: "active",
    down_mbps: 82,
    up_mbps: 16,
    algorithm: "cake + piece_of_cake",
    isolation: "dual-dsthost / dual-srchost",
    overhead: "ethernet (overhead 38)",
    ingress_ecn: true,
    autorate: false,
  },
  tins: [
    { tin: "Bulk", throughput: "1.2 Mbit/s", drops: 14, ecn: 0, delay: "3.1 ms" },
    { tin: "Best effort", throughput: "16.8 Mbit/s", drops: 211, ecn: 38, delay: "4.4 ms" },
    { tin: "Video", throughput: "0.4 Mbit/s", drops: 0, ecn: 0, delay: "1.2 ms" },
    { tin: "Voice", throughput: "0.1 Mbit/s", drops: 0, ecn: 0, delay: "0.6 ms" },
  ],
});

let sqmState = initialSqm();
export const getSqm = () => sqmState;
export const saveSqm = (next: SqmState, apply: boolean) => {
  sqmState = {
    ...next,
    unapplied: apply ? 0 : next.unapplied + 1,
    summary: {
      ...next.summary,
      active: next.settings.enabled,
      down_mbps: next.settings.down_mbps,
      up_mbps: next.settings.up_mbps,
    },
  };
  return sqmState;
};
export const resetSqm = () => {
  sqmState = initialSqm();
  return sqmState;
};

let diagState: DiagnosticsState = {
  output_cmd: "ping 1.1.1.1",
  output_duration: "4.0s",
  output_lines: [
    "PING 1.1.1.1 (1.1.1.1) from 172.16.41.87 wlan1: 56(84) bytes of data.",
    "64 bytes from 1.1.1.1: icmp_seq=1 ttl=56 time=14.2 ms",
    "64 bytes from 1.1.1.1: icmp_seq=2 ttl=56 time=13.8 ms",
    "64 bytes from 1.1.1.1: icmp_seq=3 ttl=56 time=48.1 ms",
    "64 bytes from 1.1.1.1: icmp_seq=4 ttl=56 time=14.0 ms",
    "64 bytes from 1.1.1.1: icmp_seq=5 ttl=56 time=13.9 ms",
    "",
    "--- 1.1.1.1 ping statistics ---",
    "5 packets transmitted, 5 received, 0% packet loss, time 4006ms",
    "rtt min/avg/max/mdev = 13.8/20.8/48.1/13.6 ms",
  ],
  latency_gw: "2.1 ms",
  gw_ip: "172.16.40.1",
  latency_1111: "14.0 ms",
  speedtest_last: "86 / 15 Mbit/s",
  speedtest_detail: "Yesterday 22:10 · ping 13 ms",
};

export const getDiagnostics = () => diagState;
export function runDiagnostic(tool: string, target: string): DiagnosticsState {
  const lines =
    tool === "ping"
      ? [
          `PING ${target} (${target}) from 172.16.41.87 wlan1: 56(84) bytes of data.`,
          `64 bytes from ${target}: icmp_seq=1 ttl=56 time=14.1 ms`,
          `64 bytes from ${target}: icmp_seq=2 ttl=56 time=13.7 ms`,
          `64 bytes from ${target}: icmp_seq=3 ttl=56 time=14.3 ms`,
          "",
          `--- ${target} ping statistics ---`,
          "3 packets transmitted, 3 received, 0% packet loss, time 2003ms",
        ]
      : tool === "traceroute"
        ? [
            `traceroute to ${target}, 30 hops max, 60 byte packets`,
            " 1  172.16.40.1  2.1 ms  1.9 ms  2.0 ms",
            " 2  10.120.0.1   8.4 ms  8.2 ms  8.5 ms",
            ` 3  ${target}  14.2 ms  14.0 ms  14.1 ms`,
          ]
        : tool === "nslookup"
          ? [
              "Server:         127.0.0.1",
              "Address:        127.0.0.1#53",
              "",
              `Name:   ${target}`,
              "Address: 10.0.0.1",
            ]
          : tool === "portal"
            ? [`GET ${target}`, "HTTP/1.1 204 No Content", "Online (no captive portal detected)"]
            : tool === "speedtest"
              ? ["Server: Cloudflare BKK", "Idle latency: 13.2 ms", "Download: 88.4 Mbit/s", "Upload: 16.2 Mbit/s"]
              : [`Sent Wake-on-LAN magic packet to ${target} via eth0`];

  diagState = {
    ...diagState,
    output_cmd: `${tool} ${target}`,
    output_duration: "1.2s",
    output_lines: lines,
  };
  return diagState;
}

const initialTailscale = (): TailscaleState => ({
  unapplied: 0,
  status: {
    running: true,
    tailnet: "tail1234.ts.net",
    hostname: "gw-pi",
    fqdn: "gw-pi.tail1234.ts.net",
    ip4: "100.101.12.7",
    ip6: "fd7a:115c:a1e0::1",
    version: "1.90.x (stable)",
    key_expiry: "disabled",
    derp: "Singapore (sin) · 31 ms",
    tags: ["tag:home"],
  },
  advertised: [
    { route: "10.0.0.0/24", approved: true },
    { route: "Exit node (0.0.0.0/0, ::/0)", approved: false },
  ],
  settings: {
    advertise_routes: true,
    routes: ["10.0.0.0/24"],
    advertise_exit_node: true,
    accept_routes: false,
    accept_dns: false,
    tailscale_ssh: true,
    shields_up: false,
    exit_node: "none",
    auto_update: true,
  },
  peers: [
    { name: "Krisana-Mac-mini", ip: "100.88.1.2", os: "macOS", connection: "direct 49.228.x.x:41641", latency_ms: 18, rx_tx: "1.2 GB / 310 MB", online: true, last_seen: "" },
    { name: "ld-bus-001", ip: "100.66.0.11", os: "Linux", connection: "relay sin", latency_ms: 64, rx_tx: "2 MB / 1 MB", online: true, last_seen: "" },
    { name: "iPhone", ip: "100.77.9.3", os: "iOS", connection: "—", latency_ms: null, rx_tx: "—", online: false, last_seen: "13 Dec 22:02" },
  ],
});

let tailscaleState = initialTailscale();
export const getTailscale = () => tailscaleState;
export const saveTailscale = (next: TailscaleState, apply: boolean) => {
  tailscaleState = { ...next, unapplied: apply ? 0 : next.unapplied + 1 };
  return tailscaleState;
};
export const resetTailscale = () => {
  tailscaleState = initialTailscale();
  return tailscaleState;
};

let containersState: ContainersState = {
  summary: {
    running: 4,
    total: 5,
    exited: 1,
    cpu_pct: 4.9,
    mem_mb: 343,
    mem_pct: 9,
    disk_gb: 6.2,
    reclaimable_mb: 279,
  },
  containers: [
    {
      id: "c-portainer", name: "portainer", compose: "portainer", status: "running", status_label: "running",
      image: "portainer/portainer-ce:lts", cpu_pct: 0.5, mem_label: "61 / 3800 MB", ports: "9443", restart: "unless-stopped",
      container_id: "3a9b1c2d4e5f", created: "10 Dec 14:20", exit_note: null, command: "/portainer",
      env: "PORT=9443", env_warn: null, mounts: "portainer_data → /data", network: "portainer_default · 172.17.0.2",
      logs: ["2026-12-14T04:00:00Z  INF portainer-ce ready on :9443"],
    },
    {
      id: "c-filebrowser", name: "filebrowser", compose: "files", status: "healthy", status_label: "healthy",
      image: "filebrowser/filebrowser", cpu_pct: 0.0, mem_label: "22 / 256 MB", ports: "8081→80", restart: "unless-stopped",
      container_id: "7c4d1e9a8b20", created: "11 Dec 09:00", exit_note: null, command: "/filebrowser",
      env: "FB_BASEURL=/", env_warn: null, mounts: "filebrowser_db → /database", network: "files_default · 172.17.0.3",
      logs: ["2026-12-14T04:10:00Z  Listening on [::]:80"],
    },
    {
      id: "c-netdata", name: "netdata", compose: "monitor", status: "healthy", status_label: "healthy",
      image: "netdata/netdata", cpu_pct: 4.2, mem_label: "182 / 512 MB", ports: "19999", restart: "unless-stopped",
      container_id: "5e1a0b2c3d4f", created: "11 Dec 11:30", exit_note: null, command: "/usr/sbin/run.sh",
      env: "DO_NOT_TRACK=1", env_warn: null, mounts: "netdata_cache → /var/cache/netdata", network: "host",
      logs: ["2026-12-14T04:20:00Z  netdata daemon listening on :19999"],
    },
    {
      id: "c-bgutil", name: "bgutil-pot", compose: null, status: "running", status_label: "running",
      image: "brainicism/bgutil-ytdlp-pot-provider", cpu_pct: 0.2, mem_label: "78 / 3800 MB", ports: "4416", restart: "always",
      container_id: "9d2c3b4a5e6f", created: "12 Dec 08:15", exit_note: null, command: "node build/main.js",
      env: "NODE_ENV=production", env_warn: null, mounts: "—", network: "bridge · 172.17.0.4",
      logs: ["2026-12-14T04:25:00Z  Started server on 0.0.0.0:4416"],
    },
    {
      id: "c-nextapp", name: "nextapp", compose: "nextapp", status: "exited", status_label: "exited (1)",
      image: "nextapp:latest", cpu_pct: 0.0, mem_label: "—", ports: "3000", restart: "on-failure:5",
      container_id: "8f1c2a9b04de", created: "12 Dec 21:10", exit_note: "1 (stopped after 5 restarts)", command: "node server.js",
      env: "NODE_ENV=production · PORT=3000", env_warn: "DATABASE_URL missing", mounts: "/srv/nextapp/.env → /app/.env (ro)", network: "nextapp_default · 172.18.0.2",
      logs: [
        "2026-12-14T04:30:00Z  ▲ Next.js 15 ready on http://0.0.0.0:3000",
        "2026-12-14T04:31:11Z  GET / 200 in 84ms",
        "2026-12-14T04:31:12Z  Error: DATABASE_URL is not set",
        "2026-12-14T04:31:12Z      at loadConfig (/app/.next/server/chunks/412.js:1:2203)",
        "2026-12-14T04:31:12Z  process exited with code 1",
      ],
    },
  ],
  images: [
    { repo_tag: "netdata/netdata:stable", size: "548 MB", created: "3d ago", used_by: "netdata", dangling: false },
    { repo_tag: "portainer/portainer-ce:lts", size: "302 MB", created: "2w ago", used_by: "portainer", dangling: false },
    { repo_tag: "nextapp:latest", size: "281 MB", created: "2d ago", used_by: "nextapp", dangling: false },
    { repo_tag: "<none>:<none>", size: "279 MB", created: "5d ago", used_by: "dangling", dangling: true },
  ],
  volumes: [
    { name: "portainer_data", size: "4.1 MB", used_by: "portainer" },
    { name: "netdata_cache", size: "211 MB", used_by: "netdata" },
    { name: "filebrowser_db", size: "64 KB", used_by: "filebrowser" },
  ],
  networks: [
    { name: "bridge", driver: "bridge", subnet: "172.17.0.0/16" },
    { name: "nextapp_default", driver: "bridge", subnet: "172.18.0.0/16" },
  ],
  compose: [
    { project: "portainer", path: "/srv/portainer/compose.yml", status: "running (1/1)" },
    { project: "files", path: "/srv/files/compose.yml", status: "running (1/1)" },
    { project: "monitor", path: "/srv/monitor/compose.yml", status: "running (1/1)" },
    { project: "nextapp", path: "/srv/nextapp/compose.yml", status: "exited (0/1)" },
  ],
};

export const getContainers = () => containersState;
export function actionContainer(id: string, action: "start" | "stop" | "restart"): ContainersState {
  containersState = {
    ...containersState,
    containers: containersState.containers.map((c) => {
      if (c.id !== id) return c;
      if (action === "stop") return { ...c, status: "exited", status_label: "exited (0)", cpu_pct: 0, mem_label: "—" };
      return { ...c, status: "running", status_label: "running", cpu_pct: 0.4, mem_label: "48 / 512 MB" };
    }),
  };
  return containersState;
}
export function pruneContainers(): ContainersState {
  containersState = {
    ...containersState,
    images: containersState.images.filter((i) => !i.dangling),
    summary: { ...containersState.summary, reclaimable_mb: 0 },
  };
  return containersState;
}
