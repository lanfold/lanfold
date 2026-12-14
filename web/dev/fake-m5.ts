import type {
  AuditState,
  FleetState,
  PluginsState,
  UsersState,
} from "../src/api/types.ts";

const fleetState: FleetState = {
  total_machines: 42,
  online_machines: 39,
  offline_machines: 3,
  needs_update: 28,
  current_version: "1.3.2",
  target_version: "1.4.0",
  open_alerts: 4,
  alerts_summary: "offline 3 · backup WAN 1",
  total_clients: 112,
  machines: [
    {
      id: "m-home",
      name: "home-gateway",
      group: "home",
      status: "online",
      wan: "Fiber 1G",
      version: "1.4.0",
      needs_update: false,
      uptime: "18d 4h",
      temp_c: 47,
      clients: 24,
      last_seen: "now",
      config_match: true,
      template: "home-repeater",
    },
    {
      id: "m-office",
      name: "office-core",
      group: "office",
      status: "online",
      wan: "PPPoE 2G",
      version: "1.4.0",
      needs_update: false,
      uptime: "42d 11h",
      temp_c: 52,
      clients: 38,
      last_seen: "now",
      config_match: true,
      template: "office-pppoe",
    },
    {
      id: "m-van01",
      name: "van-01-bkk",
      group: "vehicles",
      status: "online",
      wan: "5G SIM1",
      version: "1.3.2",
      needs_update: true,
      uptime: "3d 7h",
      temp_c: 58,
      clients: 6,
      last_seen: "12s ago",
      config_match: true,
      template: "vehicle-4g",
    },
    {
      id: "m-van04",
      name: "van-04-cnx",
      group: "vehicles",
      status: "online",
      wan: "4G Backup",
      version: "1.3.2",
      needs_update: true,
      uptime: "6h 14m",
      temp_c: 61,
      clients: 4,
      last_seen: "28s ago",
      config_match: false,
      template: "vehicle-4g",
    },
    {
      id: "m-van09",
      name: "van-09-hkt",
      group: "vehicles",
      status: "offline",
      wan: "—",
      version: "1.3.2",
      needs_update: true,
      uptime: "—",
      temp_c: null,
      clients: 0,
      last_seen: "2h ago",
      config_match: true,
      template: "vehicle-4g",
    },
    {
      id: "m-van12",
      name: "van-12-kbi",
      group: "vehicles",
      status: "offline",
      wan: "—",
      version: "1.3.2",
      needs_update: true,
      uptime: "—",
      temp_c: null,
      clients: 0,
      last_seen: "5h ago",
      config_match: false,
      template: "vehicle-4g",
    },
  ],
  rollout: {
    version: "1.4.0",
    paused: false,
    on_fail: "pause",
    waves: [
      { id: "canary", name: "Canary", done: 4, total: 4, state: "4 / 4 ok" },
      { id: "wave1", name: "Wave 1", done: 10, total: 10, state: "10 / 10 ok" },
      { id: "wave2", name: "Wave 2", done: 14, total: 28, state: "14 / 28 running" },
      { id: "wave3", name: "Wave 3", done: 0, total: 0, state: "queued" },
    ],
  },
  templates: [
    {
      id: "tpl-veh",
      name: "vehicle-4g",
      machines: 40,
      updated: "2d ago",
      diff_summary: "SIM failover 5s, WireGuard keepalive 25s",
    },
    {
      id: "tpl-home",
      name: "home-repeater",
      machines: 1,
      updated: "12d ago",
      diff_summary: "SQM cake 950M/480M, DNS DoH enabled",
    },
    {
      id: "tpl-office",
      name: "office-pppoe",
      machines: 1,
      updated: "19d ago",
      diff_summary: "VLAN 10/20/30, Tailscale subnet router",
    },
  ],
};

let usersState: UsersState = {
  users: [
    {
      id: "u-1",
      username: "krisana",
      role: "Admin",
      two_factor: "TOTP",
      last_login: "14m ago",
    },
    {
      id: "u-2",
      username: "armzi",
      role: "Operator",
      two_factor: "None",
      last_login: "2h ago",
    },
    {
      id: "u-3",
      username: "guest-viewer",
      role: "Viewer",
      two_factor: "None",
      last_login: "5d ago",
    },
  ],
  tailscale_identity: true,
  force_2fa_admin: true,
  session_timeout: "8h",
  tokens: [
    {
      id: "tok-1",
      name: "ha-bridge",
      scope: "read:status, write:devices",
      created: "2026-01-12",
      last_used: "3m ago",
    },
    {
      id: "tok-2",
      name: "telegram-bot",
      scope: "read:alerts",
      created: "2026-02-04",
      last_used: "1h ago",
    },
  ],
};

const pluginsState: PluginsState = {
  installed: [
    {
      id: "plg-captive",
      name: "Captive portal auto-login",
      description: "Re-authenticate hotel and ferry Wi-Fi portals automatically.",
      version: "1.2.0",
      enabled: true,
      status: "running",
    },
    {
      id: "plg-cf",
      name: "Cloudflare Tunnel",
      description: "Expose internal services via zero-trust cloudflared.",
      version: "2.4.1",
      enabled: true,
      status: "running",
    },
    {
      id: "plg-dns",
      name: "DNS filtering",
      description: "Blocklists for ads, trackers, and malware domains.",
      version: "1.8.0",
      enabled: true,
      status: "update",
      update_version: "1.9.0",
    },
    {
      id: "plg-wg",
      name: "WireGuard VPN",
      description: "Peer-to-peer encrypted tunnels and site-to-site routing.",
      version: "3.0.2",
      enabled: true,
      status: "running",
    },
    {
      id: "plg-ddns",
      name: "DDNS & UPnP",
      description: "Dynamic DNS updates and controlled port mapping.",
      version: "1.1.4",
      enabled: false,
      status: "stopped",
    },
    {
      id: "plg-notif",
      name: "Notifications",
      description: "Push alerts to Telegram, Slack, and webhook targets.",
      version: "1.5.0",
      enabled: true,
      status: "running",
    },
  ],
  catalog: [
    {
      id: "cat-speedtest",
      name: "Scheduled speedtest",
      description: "Run periodic Ookla/LibreSpeed benchmarks and log history.",
      version: "1.0.3",
      author: "lanfold-official",
      permissions: ["network:wan-probe", "storage:metrics"],
      sandbox: "seccomp-bpf + unprivileged uid 65534",
    },
    {
      id: "cat-uptime",
      name: "Uptime monitor",
      description: "HTTP/ICMP checks for LAN servers and external endpoints.",
      version: "1.4.2",
      author: "lanfold-official",
      permissions: ["network:icmp", "alerts:emit"],
      sandbox: "seccomp-bpf + read-only rootfs",
    },
    {
      id: "cat-wol",
      name: "Wake-on-LAN scheduler",
      description: "Send magic packets on schedule or via API trigger.",
      version: "0.9.8",
      author: "lanfold-official",
      permissions: ["network:lan-broadcast"],
      sandbox: "seccomp-bpf + cap_net_raw",
    },
    {
      id: "cat-samba",
      name: "Samba / NFS share",
      description: "Share attached USB storage over SMBv3 and NFSv4.",
      version: "2.1.0",
      author: "lanfold-official",
      permissions: ["storage:usb", "network:lan-bind"],
      sandbox: "namespace-isolated",
    },
    {
      id: "cat-ha",
      name: "Home Assistant bridge",
      description: "Publish device presence and router telemetry via MQTT.",
      version: "1.6.1",
      author: "ha-lanfold",
      permissions: ["read:devices", "read:wan", "network:mqtt"],
      sandbox: "seccomp-bpf + unprivileged uid 65534",
    },
    {
      id: "cat-loki",
      name: "Remote syslog / Loki",
      description: "Stream structured journal and firewall logs to Loki.",
      version: "1.1.0",
      author: "lanfold-official",
      permissions: ["read:logs", "network:egress"],
      sandbox: "seccomp-bpf + read-only rootfs",
    },
  ],
  sources: [
    {
      id: "src-1",
      url: "https://plugins.lanfold.dev/index.json",
      verified: true,
      plugins_count: 42,
    },
    {
      id: "src-2",
      url: "https://github.com/ha-lanfold/catalog",
      verified: false,
      plugins_count: 6,
    },
  ],
};

const auditState: AuditState = {
  total_count: 1284,
  entries: [
    {
      id: "aud-1",
      time: "14:32:08",
      user: "krisana",
      ip: "100.64.0.12",
      via: "Tailscale",
      section: "Firewall",
      action: "update_rule",
      target: "allow-wireguard-51820",
      result: "ok",
      is_config_change: true,
      session_id: "sess_8f42a1",
      snapshot_id: 141,
      diff: "--- a/firewall.toml\n+++ b/firewall.toml\n@@ -18,3 +18,4 @@\n [rules.wg]\n-enabled = false\n+enabled = true\n+port = 51820",
    },
    {
      id: "aud-2",
      time: "14:18:44",
      user: "krisana",
      ip: "100.64.0.12",
      via: "Tailscale",
      section: "Fleet",
      action: "push_template",
      target: "vehicle-4g (40 machines)",
      result: "ok",
      is_config_change: true,
      session_id: "sess_8f42a1",
      snapshot_id: 140,
      diff: "--- a/templates/vehicle-4g.toml\n+++ b/templates/vehicle-4g.toml\n-failover_sec = 10\n+failover_sec = 5",
    },
    {
      id: "aud-3",
      time: "13:55:19",
      user: "armzi",
      ip: "192.168.10.24",
      via: "Web UI",
      section: "LAN",
      action: "add_lease",
      target: "nas-backup (192.168.10.50)",
      result: "ok",
      is_config_change: true,
      session_id: "sess_3d91c0",
      snapshot_id: 139,
      diff: "+ [[dhcp.static_leases]]\n+ mac = \"d8:3a:dd:41:09:22\"\n+ ip = \"192.168.10.50\"",
    },
    {
      id: "aud-4",
      time: "13:12:03",
      user: "ha-bridge",
      ip: "192.168.10.15",
      via: "API token",
      section: "Devices",
      action: "block_client",
      target: "unknown-iot-9a",
      result: "ok",
      is_config_change: true,
      session_id: "tok_habridge",
    },
    {
      id: "aud-5",
      time: "12:40:51",
      user: "guest-viewer",
      ip: "192.168.20.88",
      via: "Web UI",
      section: "System",
      action: "update_settings",
      target: "hostname",
      result: "denied",
      is_config_change: false,
      session_id: "sess_1b04e9",
    },
    {
      id: "aud-6",
      time: "11:09:27",
      user: "armzi",
      ip: "192.168.10.24",
      via: "Web UI",
      section: "Terminal",
      action: "exec_command",
      target: "wg show all",
      result: "ok",
      is_config_change: false,
      session_id: "sess_3d91c0",
    },
    {
      id: "aud-7",
      time: "09:44:10",
      user: "krisana",
      ip: "100.64.0.12",
      via: "Tailscale",
      section: "Plugins",
      action: "toggle_plugin",
      target: "DNS filtering -> enabled",
      result: "ok",
      is_config_change: true,
      session_id: "sess_8f42a1",
      snapshot_id: 138,
    },
    {
      id: "aud-8",
      time: "08:15:00",
      user: "system",
      ip: "127.0.0.1",
      via: "Cron",
      section: "Backup",
      action: "create_archive",
      target: "lanfold-auto-20261214.tar.zst",
      result: "ok",
      is_config_change: false,
      session_id: "sys_cron",
    },
    {
      id: "aud-9",
      time: "03:02:11",
      user: "system",
      ip: "127.0.0.1",
      via: "Watchdog",
      section: "WAN",
      action: "failover",
      target: "eth0 -> wwan0",
      result: "error",
      is_config_change: false,
      session_id: "sys_wd",
    },
  ],
  settings: {
    retention: "90d",
    record_terminal: true,
    remote_syslog: false,
    append_only: true,
  },
};

export function getFleet(): FleetState {
  return structuredClone(fleetState);
}

export function addFleetMachine(body: { name: string; group: string; template: string }): FleetState {
  const name = body.name.trim();
  if (name) {
    fleetState.machines.unshift({
      id: `m-${Date.now()}`,
      name,
      group: body.group || "vehicles",
      status: "online",
      wan: "4G LTE",
      version: fleetState.current_version,
      needs_update: true,
      uptime: "1m",
      temp_c: 44,
      clients: 0,
      last_seen: "now",
      config_match: true,
      template: body.template || "vehicle-4g",
    });
    fleetState.total_machines += 1;
    fleetState.online_machines += 1;
    fleetState.needs_update += 1;
  }
  return getFleet();
}

export function fleetAction(body: { action: string; ids?: string[]; template?: string; on_fail?: "pause" | "rollback" | "continue"; paused?: boolean }): FleetState {
  if (body.action === "toggle_pause") {
    fleetState.rollout.paused = body.paused ?? !fleetState.rollout.paused;
  } else if (body.action === "set_on_fail" && body.on_fail) {
    fleetState.rollout.on_fail = body.on_fail;
  } else if (body.action === "update" && body.ids) {
    for (const m of fleetState.machines) {
      if (body.ids.includes(m.id) && m.needs_update) {
        m.version = fleetState.target_version;
        m.needs_update = false;
        fleetState.needs_update = Math.max(0, fleetState.needs_update - 1);
      }
    }
  } else if (body.action === "push_template" && body.ids) {
    for (const m of fleetState.machines) {
      if (body.ids.includes(m.id)) {
        m.config_match = true;
        if (body.template) m.template = body.template;
      }
    }
  }
  return getFleet();
}

export function getUsers(): UsersState {
  return structuredClone(usersState);
}

export function putUsers(body: Partial<UsersState>): UsersState {
  usersState = { ...usersState, ...body };
  return getUsers();
}

export function inviteUser(body: { username: string; role: "Admin" | "Operator" | "Viewer" }): UsersState {
  const username = body.username.trim();
  if (username) {
    usersState.users.push({
      id: `u-${Date.now()}`,
      username,
      role: body.role,
      two_factor: "Pending",
      last_login: "never",
    });
  }
  return getUsers();
}

export function deleteUser(id: string): UsersState {
  usersState.users = usersState.users.filter((u) => u.id !== id);
  return getUsers();
}

export function createApiToken(body: { name: string; scope: string }): UsersState {
  const name = body.name.trim();
  if (name) {
    usersState.tokens.push({
      id: `tok-${Date.now()}`,
      name,
      scope: body.scope || "read:status",
      created: "2026-12-14",
      last_used: "never",
    });
  }
  return getUsers();
}

export function revokeApiToken(id: string): UsersState {
  usersState.tokens = usersState.tokens.filter((t) => t.id !== id);
  return getUsers();
}

export function getPlugins(): PluginsState {
  return structuredClone(pluginsState);
}

export function togglePlugin(id: string, enabled: boolean): PluginsState {
  pluginsState.installed = pluginsState.installed.map((p) =>
    p.id === id
      ? { ...p, enabled, status: enabled ? (p.update_version ? "update" : "running") : "stopped" }
      : p,
  );
  return getPlugins();
}

export function installPlugin(id: string): PluginsState {
  const cat = pluginsState.catalog.find((c) => c.id === id);
  if (cat && !pluginsState.installed.some((p) => p.id === id)) {
    pluginsState.installed.push({
      id: cat.id,
      name: cat.name,
      description: cat.description,
      version: cat.version,
      enabled: true,
      status: "running",
    });
    pluginsState.catalog = pluginsState.catalog.filter((c) => c.id !== id);
  }
  return getPlugins();
}

export function uninstallPlugin(id: string): PluginsState {
  pluginsState.installed = pluginsState.installed.filter((p) => p.id !== id);
  return getPlugins();
}

export function updateAllPlugins(): PluginsState {
  pluginsState.installed = pluginsState.installed.map((p) =>
    p.update_version
      ? {
          id: p.id,
          name: p.name,
          description: p.description,
          version: p.update_version,
          enabled: p.enabled,
          status: p.enabled ? "running" : "stopped",
        }
      : p,
  );
  return getPlugins();
}

export function addPluginSource(url: string): PluginsState {
  const trimmed = url.trim();
  if (trimmed) {
    pluginsState.sources.push({
      id: `src-${Date.now()}`,
      url: trimmed,
      verified: false,
      plugins_count: 3,
    });
  }
  return getPlugins();
}

export function getAudit(): AuditState {
  return structuredClone(auditState);
}

export function putAuditSettings(settings: AuditState["settings"]): AuditState {
  auditState.settings = { ...settings };
  return getAudit();
}

export function rollbackAuditSnapshot(snapshotId: number): AuditState {
  auditState.total_count += 1;
  auditState.entries.unshift({
    id: `aud-${Date.now()}`,
    time: "now",
    user: "krisana",
    ip: "100.64.0.12",
    via: "Web UI",
    section: "Audit",
    action: "rollback_snapshot",
    target: `snapshot #${snapshotId}`,
    result: "ok",
    is_config_change: true,
    session_id: "sess_8f42a1",
  });
  return getAudit();
}
