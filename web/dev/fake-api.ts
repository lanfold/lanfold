import { callPlugin, getPlugins, resetFakePlugins } from "./fake-plugins.ts";
import { applyWan, configureFakeWan, confirmWan, discardWan, getWanStatus, getWanView, planWan, rollbackWan, saveWan } from "./fake-wan.ts";
import { applyWifi, configureFakeWifi, confirmWifi, discardWifi, getWifiNetworks, getWifiRadios, getWifiView, joinWifi, planWifi, resetFakeJoin, rollbackWifi, saveWifi } from "./fake-wifi.ts";
import { applyDhcp, configureFakeDhcp, confirmDhcp, discardDhcp, getDhcpLeases, getDhcpView, planDhcp, rollbackDhcp, saveDhcp } from "./fake-dhcp.ts";
import type { ApplyHandle, UsersView } from "../src/api/types.ts";
// Dev-only stand-in for lanfold-web's /api/v1 until the Rust server exists.
// Registered with `apply: "serve"`, so `vite build` never includes it.
//
// Platform data is the real `lanfold detect --json --fixture <name>` output
// (dev/fixtures/*.platform.json). Everything else is shaped after the design
// canvas (gw-pi) and jittered so auto-refresh is visible.
//
//   LANFOLD_FIXTURE=ubuntu-24.04-netplan pnpm dev   # pick a fixture
//   LANFOLD_FAKE_FAIL=overview pnpm dev            # make one endpoint 503

import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import {
  applyFirewall,
  configureFakeFirewall,
  confirmFirewall,
  discardFirewall,
  getFirewallView,
  planFirewall,
  rollbackFirewall,
  saveFirewall,
  type FakeError,
} from "./fake-firewall.ts";
import {
  applyNetwork,
  configureFakeAddressing,
  confirmNetwork,
  discardNetwork,
  getNetworkView,
  planNetwork,
  rollbackNetwork,
  saveNetwork,
} from "./fake-addressing.ts";
import { changeOwnPassword, changeUser, createUser, getUsersView, removeUser, resetFakeUsers } from "./fake-users.ts";
import {
  flushArp,
  getBandwidth,
  getDevices,
  getRoutes,
  resetDevices,
  saveDevices,
  saveRoutes,
} from "./fake-m4.ts";
import {
  getDiagnostics,
  getGuest,
  getIpv6,
  getSqm,
  resetGuest,
  resetIpv6,
  resetSqm,
  runDiagnostic,
  saveGuest,
  saveIpv6,
  saveSqm,
} from "./fake-m4-services.ts";
import {
  actionService,
  createBackupArchive,
  dismissAlert,
  getAdmin,
  getAlerts,
  getBackup,
  getLanguageSettings,
  getSoftware,
  getStartup,
  getSystemSettings,
  getTerminal,
  markAllAlertsRead,
  refreshSoftwareLists,
  resetAdmin,
  resetLanguageSettings,
  resetSystemSettings,
  saveAdmin,
  saveBackup,
  saveLanguageSettings,
  saveStartup,
  saveSystemSettings,
  saveTerminal,
  upgradePackage,
} from "./fake-m4-system.ts";
import {
  addFleetMachine,
  fleetAction,
  getAudit,
  getFleet,
  putAuditSettings,
  rollbackAuditSnapshot,
} from "./fake-m5.ts";
import {
  handleSession,
  hasCsrf,
  historyForRange,
  isAuthed,
  loginOptions,
  logs,
  metricsStream,
  processes,
  readJson,
  send as sendJson,
  signalProcess,
  startLogGenerator,
} from "./fake-extra.ts";

const FIXTURES = ["debian-13-nm-rpi4", "ubuntu-24.04-netplan", "alpine-openrc"] as const;
type Fixture = (typeof FIXTURES)[number];

function pickFixture(): Fixture {
  const want = process.env.LANFOLD_FIXTURE ?? "debian-13-nm-rpi4";
  const hit = FIXTURES.find((f) => f === want);
  if (!hit) throw new Error(`unknown LANFOLD_FIXTURE ${want}; one of ${FIXTURES.join(", ")}`);
  return hit;
}

const GB = 1024 ** 3;
const MB = 1024 ** 2;
const started = Date.now();
const jitter = (base: number, spread: number) => Math.max(0, base + (Math.random() - 0.5) * 2 * spread);

function host() {
  const uptime = 3 * 86400 + 4 * 3600 + 12 * 60 + Math.floor((Date.now() - started) / 1000);
  return {
    hostname: "gw-pi",
    address: "10.0.0.1",
    uptime_s: uptime,
    boot_time: new Date(Date.now() - uptime * 1000).toISOString(),
    load: [Number(jitter(0.42, 0.08).toFixed(2)), 0.38, 0.31],
    cpu_percent: Math.round(jitter(11, 4)),
    cpu_temp_c: Number(jitter(51.6, 0.8).toFixed(1)),
    mem_total_b: 3.7 * GB,
    mem_used_b: jitter(1.4, 0.05) * GB,
    wan: { name: "uplink", health: "ok" },
    unapplied: 2,
  };
}

function overview() {
  return {
    lan_clients: 4,
    lan_fixed: 2,
    wan_rx_bps: jitter(18.4e6, 3e6),
    wan_tx_bps: jitter(2.1e6, 0.5e6),
    wan_device: "wlan1",
    memory: [
      { label_key: "overview.mem.available", used_b: 2.3 * GB, total_b: 3.7 * GB },
      { label_key: "overview.mem.used", used_b: 1.4 * GB, total_b: 3.7 * GB },
      { label_key: "overview.mem.buffered", used_b: 96 * MB, total_b: 3.7 * GB },
      { label_key: "overview.mem.cached", used_b: 812 * MB, total_b: 3.7 * GB },
      { label_key: "overview.mem.swap", used_b: 0, total_b: 1 * GB },
    ],
    storage: [
      { mount: "/", device: "mmcblk0p2 · ext4", used_b: 11.8 * GB, total_b: 29 * GB },
      { mount: "/boot/firmware", device: "vfat", used_b: 68 * MB, total_b: 510 * MB },
      { mount: "/tmp", device: "tmpfs", used_b: 4 * MB, total_b: 1880 * MB },
    ],
    services: [
      { name: "Tailscale", health: "ok", state: "running", detail: "100.101.12.7 · route + exit node" },
      { name: "Docker", health: "warn", state: "4/5 running", detail: "nextapp exited (1)" },
      { name: "portal-login.timer", health: "info", state: "waiting", detail: "next 12:05:02" },
      { name: "dnsmasq (NM shared)", health: "ok", state: "running", detail: "4 leases" },
    ],
    leases: [
      { hostname: "ARMZI-PC", ip: "10.0.0.10", mac: "3c:7c:3f:aa:10:01", expires_s: 42540 },
      { hostname: "iPhone", ip: "10.0.0.57", mac: "a4:83:e7:12:34:56", expires_s: 37140 },
      { hostname: "nas", ip: "10.0.0.20", mac: "00:11:32:ab:cd:ef", expires_s: null },
      { hostname: null, ip: "10.0.0.188", mac: "b8:27:eb:00:11:22", expires_s: 25320 },
    ],
  };
}

function backends() {
  return [
    {
      id: "network",
      active: { name: "NetworkManager", version: "1.52.1" },
      candidates: [
        { name: "NetworkManager", state: "active" },
        { name: "systemd-networkd", state: "available" },
        { name: "netplan", state: "missing" },
        { name: "ifupdown", state: "missing" },
      ],
      health: "ok",
      mode: "auto",
    },
    {
      id: "firewall",
      active: { name: "nftables", version: "1.1.3" },
      candidates: [
        { name: "nftables", state: "active" },
        { name: "iptables-nft", state: "available" },
        { name: "iptables-legacy", state: "missing" },
      ],
      health: "ok",
      mode: "auto",
    },
    {
      id: "dhcp_dns",
      active: { name: "dnsmasq", version: "2.91" },
      candidates: [
        { name: "dnsmasq", state: "active" },
        { name: "systemd-resolved", state: "available" },
        { name: "kea", state: "missing" },
      ],
      health: "ok",
      mode: "auto",
    },
    {
      id: "wifi_ap",
      active: { name: "NetworkManager", version: "AP mode" },
      candidates: [
        { name: "NetworkManager", state: "active" },
        { name: "hostapd", state: "missing" },
      ],
      health: "warn",
      mode: "auto",
    },
    {
      id: "services",
      active: { name: "systemd", version: "257" },
      candidates: [
        { name: "systemd", state: "active" },
        { name: "OpenRC", state: "missing" },
      ],
      health: "ok",
      mode: "auto",
    },
    {
      id: "packages",
      active: { name: "apt", version: "3.0" },
      candidates: [
        { name: "apt", state: "active" },
        { name: "dnf", state: "missing" },
        { name: "pacman", state: "missing" },
        { name: "apk", state: "missing" },
      ],
      health: "ok",
      mode: "auto",
    },
    {
      id: "logs",
      active: { name: "journald", version: "volatile" },
      candidates: [
        { name: "journald", state: "active" },
        { name: "/var/log", state: "available" },
      ],
      health: "ok",
      mode: "auto",
    },
    {
      id: "vpn",
      active: { name: "WireGuard", version: "kernel" },
      candidates: [
        { name: "wireguard (kernel)", state: "active" },
        { name: "wireguard-go", state: "missing" },
      ],
      health: "ok",
      mode: "auto",
    },
    {
      id: "sensors",
      active: { name: "hwmon + rpi", version: "board profile" },
      candidates: [
        { name: "hwmon", state: "active" },
        { name: "thermal_zone", state: "active" },
        { name: "rpi firmware", state: "active" },
      ],
      health: "ok",
      mode: "auto",
    },
  ];
}

function interfaces() {
  const up = 3 * 86400 + 4 * 3600 + 12 * 60 + Math.floor((Date.now() - started) / 1000);
  return [
    {
      name: "uplink", zone: "wan", device: "wlan1", protocol: "dhcp", managed_by: null, health: "ok",
      uptime_s: up, mac: "00:E0:4C:88:22:BB", rx_b: 41.2 * GB, tx_b: 6.9 * GB,
      ipv4: ["172.16.41.87/22"], ipv6: ["fe80::2e0:4cff:fe88:22bb/64"],
    },
    {
      name: "lan", zone: "lan", device: "eth0", protocol: "static", managed_by: null, health: "ok",
      uptime_s: up, mac: "DC:A6:32:01:02:03", rx_b: 5.1 * GB, tx_b: 38.7 * GB,
      ipv4: ["10.0.0.1/24"], ipv6: ["fe80::dea6:32ff:fe01:203/64"],
    },
    {
      name: "tailscale", zone: "vpn", device: "tailscale0", protocol: "unmanaged", managed_by: "tailscaled",
      health: "ok", uptime_s: up - 60, mac: null, rx_b: 1.8 * GB, tx_b: 2.3 * GB,
      ipv4: ["100.101.12.7/32"], ipv6: ["fd7a:115c:a1e0::1/128"],
    },
    {
      name: "docker", zone: "docker", device: "docker0", protocol: "unmanaged", managed_by: "dockerd",
      health: "ok", uptime_s: up - 60, mac: "02:42:5E:7A:90:11", rx_b: 312 * MB, tx_b: 1.1 * GB,
      ipv4: ["172.17.0.1/16"], ipv6: [],
    },
    {
      name: "wifi-builtin", zone: null, device: "wlan0", protocol: "unmanaged", managed_by: null, health: "off",
      uptime_s: null, mac: "DC:A6:32:01:02:04", rx_b: 0, tx_b: 0, ipv4: [], ipv6: [],
    },
  ];
}

export function fakeApi(): Plugin {
  return {
    name: "lanfold-fake-api",
    apply: "serve",
    configureServer(server) {
      const fixture = pickFixture();
      const platformPath = fileURLToPath(new URL(`./fixtures/${fixture}.platform.json`, import.meta.url));
      const platform: unknown = JSON.parse(readFileSync(platformPath, "utf8"));
      const failing = new Set((process.env.LANFOLD_FAKE_FAIL ?? "").split(",").filter(Boolean));

      startLogGenerator();

      server.middlewares.use("/api/v1", (req, res) => {
        void handle(req, res).catch(() => sendJson(res, 500, { code: "internal", message_key: "error.agent_unavailable" }));
      });

      const handle = async (req: IncomingMessage, res: ServerResponse) => {
        const url = new URL(req.url ?? "/", "http://localhost");
        const path = url.pathname;
        const method = req.method ?? "GET";
        const notFound = () => sendJson(res, 404, { code: "not_found", message_key: "error.not_found" });

        // Public: login options and the session endpoint itself.
        if (path === "/login-options" && method === "GET") return sendJson(res, 200, loginOptions());
        // Dev-only hook for the users tests: start over (a separate hook from the firewall's, so
        // test files running side by side never reset each other).
        if (path === "/users/dev" && method === "POST") {
          resetFakeUsers();
          return sendJson(res, 200, { ok: true });
        }
        if (path === "/plugins/dev" && method === "POST") {
          resetFakePlugins();
          return sendJson(res, 200, { ok: true });
        }
        if (path === "/wan/dev" && method === "POST") {
          configureFakeWan(((await readJson(req).catch(() => null)) as Parameters<typeof configureFakeWan>[0] | null) ?? {});
          return sendJson(res, 200, { ok: true });
        }
        if (path === "/wifi/dev" && method === "POST") {
          configureFakeWifi(((await readJson(req).catch(() => null)) as Parameters<typeof configureFakeWifi>[0] | null) ?? {});
          resetFakeJoin();
          return sendJson(res, 200, { ok: true });
        }
        if (path === "/wifi/networks" && method === "GET") {
          const r = getWifiNetworks(url.searchParams.get("interface") ?? "");
          return "status" in r ? sendJson(res, r.status, r.body) : sendJson(res, 200, r);
        }
        if (path === "/dhcp/dev" && method === "POST") {
          configureFakeDhcp(((await readJson(req).catch(() => null)) as Parameters<typeof configureFakeDhcp>[0] | null) ?? {});
          return sendJson(res, 200, { ok: true });
        }
        if (path === "/network/dev" && method === "POST") {
          const body = (await readJson(req).catch(() => null)) as Parameters<typeof configureFakeAddressing>[0] | null;
          configureFakeAddressing(body ?? {});
          return sendJson(res, 200, { ok: true });
        }
        // Dev-only hook for the end-to-end tests: reset the fake firewall or shorten its confirmation window.
        if (path === "/firewall/dev" && method === "POST") {
          const body = (await readJson(req).catch(() => null)) as { windowS?: number; reset?: boolean } | null;
          configureFakeFirewall(body ?? {});
          return sendJson(res, 200, { ok: true });
        }
        if (path === "/session" && ["GET", "POST", "DELETE"].includes(method)) {
          if (method !== "GET" && method !== "POST" && !hasCsrf(req)) {
            return sendJson(res, 403, { code: "csrf", message_key: "error.csrf" });
          }
          return handleSession(req, res, method);
        }

        if (!isAuthed(req)) return sendJson(res, 401, { code: "unauthenticated", message_key: "error.unauthenticated" });

        if (method === "POST" || method === "PUT" || method === "DELETE") {
          if (!hasCsrf(req)) return sendJson(res, 403, { code: "csrf", message_key: "error.csrf" });
          const m = /^\/processes\/(\d+)\/signal$/.exec(path);
          if (m && method === "POST") {
            const body = (await readJson(req).catch(() => null)) as { signal?: unknown } | null;
            const r = signalProcess(Number(m[1]), typeof body?.signal === "string" ? body.signal : "");
            return sendJson(res, r.status, r.body);
          }
          const reply = (r: { ok: true } | ApplyHandle | FakeError) =>
            "status" in r ? sendJson(res, r.status, r.body) : sendJson(res, 200, r);
          if (path === "/firewall/config" && method === "PUT") {
            return reply(saveFirewall(await readJson(req).catch(() => null)));
          }
          if (path === "/firewall/apply" && method === "POST") return reply(applyFirewall());
          if (path === "/firewall/discard" && method === "POST") return reply(discardFirewall());
          if ((path === "/firewall/confirm" || path === "/firewall/rollback") && method === "POST") {
            const body = (await readJson(req).catch(() => null)) as { id?: unknown } | null;
            const id = typeof body?.id === "string" ? body.id : "";
            return reply(path === "/firewall/confirm" ? confirmFirewall(id) : rollbackFirewall(id));
          }
          if (path === "/dhcp/config" && method === "PUT") return reply(saveDhcp(await readJson(req).catch(() => null)));
          if (path === "/dhcp/apply" && method === "POST") return reply(applyDhcp());
          if (path === "/dhcp/discard" && method === "POST") return reply(discardDhcp());
          if ((path === "/dhcp/confirm" || path === "/dhcp/rollback") && method === "POST") {
            const body = (await readJson(req).catch(() => null)) as { id?: unknown } | null;
            const id = typeof body?.id === "string" ? body.id : "";
            return reply(path === "/dhcp/confirm" ? confirmDhcp(id) : rollbackDhcp(id));
          }
          if (path === "/network/config" && method === "PUT") {
            return reply(saveNetwork(await readJson(req).catch(() => null)));
          }
          if (path === "/network/apply" && method === "POST") return reply(applyNetwork());
          if (path === "/network/discard" && method === "POST") return reply(discardNetwork());
          if ((path === "/network/confirm" || path === "/network/rollback") && method === "POST") {
            const body = (await readJson(req).catch(() => null)) as { id?: unknown } | null;
            const id = typeof body?.id === "string" ? body.id : "";
            return reply(path === "/network/confirm" ? confirmNetwork(id) : rollbackNetwork(id));
          }
          if (path === "/routes/flush-arp" && method === "POST") {
            return sendJson(res, 200, flushArp());
          }
          if (path === "/routes" && method === "PUT") {
            const body = (await readJson(req).catch(() => null)) as Parameters<typeof saveRoutes>[0] | null;
            return body ? sendJson(res, 200, saveRoutes(body)) : notFound();
          }
          if (path === "/devices" && method === "PUT") {
            const body = (await readJson(req).catch(() => null)) as Parameters<typeof saveDevices>[0] | null;
            return body ? sendJson(res, 200, saveDevices(body, false)) : notFound();
          }
          if (path === "/devices/apply" && method === "POST") {
            const body = (await readJson(req).catch(() => null)) as Parameters<typeof saveDevices>[0] | null;
            return sendJson(res, 200, saveDevices(body ?? getDevices(), true));
          }
          if (path === "/devices/reset" && method === "POST") {
            return sendJson(res, 200, resetDevices());
          }
          if (path === "/wan/config" && method === "PUT") return reply(saveWan(await readJson(req).catch(() => null)));
          if (path === "/wan/apply" && method === "POST") return reply(applyWan());
          if (path === "/wan/discard" && method === "POST") return reply(discardWan());
          if ((path === "/wan/confirm" || path === "/wan/rollback") && method === "POST") {
            const body = (await readJson(req).catch(() => null)) as { id?: unknown } | null;
            const id = typeof body?.id === "string" ? body.id : "";
            return reply(path === "/wan/confirm" ? confirmWan(id) : rollbackWan(id));
          }
          if (path === "/wifi/join" && method === "POST") return reply(joinWifi((await readJson(req).catch(() => null)) as Parameters<typeof joinWifi>[0]));
          if (path === "/wifi/config" && method === "PUT") return reply(saveWifi(await readJson(req).catch(() => null)));
          if (path === "/wifi/apply" && method === "POST") return reply(applyWifi());
          if (path === "/wifi/discard" && method === "POST") return reply(discardWifi());
          if ((path === "/wifi/confirm" || path === "/wifi/rollback") && method === "POST") {
            const body = (await readJson(req).catch(() => null)) as { id?: unknown } | null;
            const id = typeof body?.id === "string" ? body.id : "";
            return reply(path === "/wifi/confirm" ? confirmWifi(id) : rollbackWifi(id));
          }
          if (path === "/guest" && method === "PUT") {
            const body = (await readJson(req).catch(() => null)) as Parameters<typeof saveGuest>[0] | null;
            return body ? sendJson(res, 200, saveGuest(body, false)) : notFound();
          }
          if (path === "/guest/apply" && method === "POST") {
            const body = (await readJson(req).catch(() => null)) as Parameters<typeof saveGuest>[0] | null;
            return sendJson(res, 200, saveGuest(body ?? getGuest(), true));
          }
          if (path === "/guest/reset" && method === "POST") {
            return sendJson(res, 200, resetGuest());
          }
          if (path === "/ipv6" && method === "PUT") {
            const body = (await readJson(req).catch(() => null)) as Parameters<typeof saveIpv6>[0] | null;
            return body ? sendJson(res, 200, saveIpv6(body, false)) : notFound();
          }
          if (path === "/ipv6/apply" && method === "POST") {
            const body = (await readJson(req).catch(() => null)) as Parameters<typeof saveIpv6>[0] | null;
            return sendJson(res, 200, saveIpv6(body ?? getIpv6(), true));
          }
          if (path === "/ipv6/reset" && method === "POST") {
            return sendJson(res, 200, resetIpv6());
          }
          if (path === "/sqm" && method === "PUT") {
            const body = (await readJson(req).catch(() => null)) as Parameters<typeof saveSqm>[0] | null;
            return body ? sendJson(res, 200, saveSqm(body, false)) : notFound();
          }
          if (path === "/sqm/apply" && method === "POST") {
            const body = (await readJson(req).catch(() => null)) as Parameters<typeof saveSqm>[0] | null;
            return sendJson(res, 200, saveSqm(body ?? getSqm(), true));
          }
          if (path === "/sqm/reset" && method === "POST") {
            return sendJson(res, 200, resetSqm());
          }
          if (path === "/diagnostics/run" && method === "POST") {
            const body = (await readJson(req).catch(() => null)) as { tool?: string; target?: string } | null;
            return sendJson(res, 200, runDiagnostic(body?.tool ?? "ping", body?.target ?? "1.1.1.1"));
          }
          if (path === "/alerts/read-all" && method === "POST") {
            return sendJson(res, 200, markAllAlertsRead());
          }
          const am = /^\/alerts\/([^/]+)$/.exec(path);
          if (am && method === "DELETE") {
            return sendJson(res, 200, dismissAlert(am[1] ?? ""));
          }
          if (path === "/system/settings" && method === "PUT") {
            const body = (await readJson(req).catch(() => null)) as Parameters<typeof saveSystemSettings>[0] | null;
            return body ? sendJson(res, 200, saveSystemSettings(body, false)) : notFound();
          }
          if (path === "/system/settings/apply" && method === "POST") {
            const body = (await readJson(req).catch(() => null)) as Parameters<typeof saveSystemSettings>[0] | null;
            return sendJson(res, 200, saveSystemSettings(body ?? getSystemSettings(), true));
          }
          if (path === "/system/settings/reset" && method === "POST") {
            return sendJson(res, 200, resetSystemSettings());
          }
          if (path === "/system/admin" && method === "PUT") {
            const body = (await readJson(req).catch(() => null)) as Parameters<typeof saveAdmin>[0] | null;
            return body ? sendJson(res, 200, saveAdmin(body, false)) : notFound();
          }
          if (path === "/system/admin/apply" && method === "POST") {
            const body = (await readJson(req).catch(() => null)) as Parameters<typeof saveAdmin>[0] | null;
            return sendJson(res, 200, saveAdmin(body ?? getAdmin(), true));
          }
          if (path === "/system/admin/reset" && method === "POST") {
            return sendJson(res, 200, resetAdmin());
          }
          if (path === "/system/language" && method === "PUT") {
            const body = (await readJson(req).catch(() => null)) as Parameters<typeof saveLanguageSettings>[0] | null;
            return body ? sendJson(res, 200, saveLanguageSettings(body, false)) : notFound();
          }
          if (path === "/system/language/apply" && method === "POST") {
            const body = (await readJson(req).catch(() => null)) as Parameters<typeof saveLanguageSettings>[0] | null;
            return sendJson(res, 200, saveLanguageSettings(body ?? getLanguageSettings(), true));
          }
          if (path === "/system/language/reset" && method === "POST") {
            return sendJson(res, 200, resetLanguageSettings());
          }
          if (path === "/system/startup" && method === "PUT") {
            const body = (await readJson(req).catch(() => null)) as Parameters<typeof saveStartup>[0] | null;
            return body ? sendJson(res, 200, saveStartup(body)) : notFound();
          }
          const sm = /^\/system\/startup\/([^/]+)\/(start|stop|restart)$/.exec(path);
          if (sm && method === "POST") {
            return sendJson(res, 200, actionService(sm[1] ?? "", (sm[2] ?? "restart") as "start" | "stop" | "restart"));
          }
          if (path === "/system/terminal" && method === "PUT") {
            const body = (await readJson(req).catch(() => null)) as Parameters<typeof saveTerminal>[0] | null;
            return body ? sendJson(res, 200, saveTerminal(body)) : notFound();
          }
          if (path === "/system/software/refresh" && method === "POST") {
            return sendJson(res, 200, refreshSoftwareLists());
          }
          if (path === "/system/software/upgrade" && method === "POST") {
            const body = (await readJson(req).catch(() => null)) as { name?: string } | null;
            return sendJson(res, 200, upgradePackage(body?.name ?? "all"));
          }
          if (path === "/system/backup" && method === "PUT") {
            const body = (await readJson(req).catch(() => null)) as Parameters<typeof saveBackup>[0] | null;
            return body ? sendJson(res, 200, saveBackup(body)) : notFound();
          }
          if (path === "/system/backup/create" && method === "POST") {
            return sendJson(res, 200, createBackupArchive());
          }
          if (path === "/fleet/machines" && method === "POST") {
            const body = (await readJson(req).catch(() => null)) as Parameters<typeof addFleetMachine>[0] | null;
            return body ? sendJson(res, 200, addFleetMachine(body)) : notFound();
          }
          if (path === "/fleet/action" && method === "POST") {
            const body = (await readJson(req).catch(() => null)) as Parameters<typeof fleetAction>[0] | null;
            return body ? sendJson(res, 200, fleetAction(body)) : notFound();
          }
          const usersReply = (r: UsersView | { ok: true } | FakeError) =>
            "status" in r ? sendJson(res, r.status, r.body) : sendJson(res, 200, r);
          if (path === "/users" && method === "POST") return usersReply(createUser(await readJson(req).catch(() => null)));
          const um = /^\/users\/([^/]+)$/.exec(path);
          if (um && method === "PUT") return usersReply(changeUser(decodeURIComponent(um[1] ?? ""), await readJson(req).catch(() => null)));
          if (um && method === "DELETE") return usersReply(removeUser(decodeURIComponent(um[1] ?? "")));
          if (path === "/session/password" && method === "PUT") return usersReply(changeOwnPassword(await readJson(req).catch(() => null)));
          const pc = /^\/plugins\/([^/]+)\/call$/.exec(path);
          if (pc && method === "POST") {
            const body = (await readJson(req).catch(() => null)) as { method?: string; params?: unknown } | null;
            try {
              return sendJson(res, 200, callPlugin(decodeURIComponent(pc[1] ?? ""), body?.method ?? "", body?.params));
            } catch (e) {
              return sendJson(res, 502, { code: "plugin_error", message_key: "error.plugin_error", detail: String(e) });
            }
          }
          if (path === "/audit/settings" && method === "PUT") {
            const body = (await readJson(req).catch(() => null)) as Parameters<typeof putAuditSettings>[0] | null;
            return body ? sendJson(res, 200, putAuditSettings(body)) : notFound();
          }
          if (path === "/audit/rollback" && method === "POST") {
            const body = (await readJson(req).catch(() => null)) as { snapshot_id?: number } | null;
            return body?.snapshot_id ? sendJson(res, 200, rollbackAuditSnapshot(body.snapshot_id)) : notFound();
          }
          return notFound();
        }
        if (method !== "GET") return notFound();

        if (path === "/stream/metrics") return metricsStream(req, res);
        if (path === "/metrics/history") {
          const pts = historyForRange(url.searchParams.get("range") ?? "");
          return pts ? sendJson(res, 200, pts) : sendJson(res, 400, { code: "bad_range", message_key: "error.not_found" });
        }

        const routes: Record<string, () => unknown> = {
          "/host": host,
          "/overview": overview,
          "/platform": () => platform,
          "/backends": backends,
          "/interfaces": interfaces,
          "/logs": () => logs(url),
          "/processes": processes,
          "/dhcp/config": getDhcpView,
          "/dhcp/plan": planDhcp,
          "/dhcp/leases": getDhcpLeases,
          "/firewall/config": getFirewallView,
          "/firewall/plan": planFirewall,
          "/network/config": getNetworkView,
          "/network/plan": planNetwork,
          "/bandwidth": () => getBandwidth(url.searchParams.get("range") ?? "today", url.searchParams.get("wan") ?? "all"),
          "/routes": getRoutes,
          "/devices": getDevices,
          "/wan/config": getWanView,
          "/wan/plan": planWan,
          "/wan/status": getWanStatus,
          "/wifi/config": getWifiView,
          "/wifi/plan": planWifi,
          "/wifi/radios": getWifiRadios,
          "/guest": getGuest,
          "/ipv6": getIpv6,
          "/sqm": getSqm,
          "/diagnostics": getDiagnostics,
          "/alerts": getAlerts,
          "/system/settings": getSystemSettings,
          "/system/admin": getAdmin,
          "/system/language": getLanguageSettings,
          "/system/startup": getStartup,
          "/system/terminal": getTerminal,
          "/system/software": getSoftware,
          "/system/backup": getBackup,
          "/fleet": getFleet,
          "/users": getUsersView,
          "/plugins": getPlugins,
          "/audit": getAudit,
        };
        const route = routes[path];
        if (!route) return notFound();
        if (failing.has(path.slice(1))) {
          return sendJson(res, 503, { code: "agent_unavailable", message_key: "error.agent_unavailable" });
        }
        // Small delay so loading skeletons are exercised.
        setTimeout(() => sendJson(res, 200, route()), 150 + Math.random() * 250);
      };
      server.config.logger.info(`  lanfold fake API: fixture ${fixture}`);
    },
  };
}
