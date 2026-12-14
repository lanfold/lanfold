import type {
  AdminState,
  AlertItem,
  BackupState,
  LanguageSettingsState,
  SoftwareState,
  StartupState,
  SystemSettingsState,
  TerminalState,
} from "../src/api/types.ts";

let alertsState: AlertItem[] = [
  { id: "al-1", group: "today", severity: "medium", health: "info", title: "New device connected", detail: "unknown-b827 · 10.0.0.188", time: "12:03", read: false, action: "approve_device" },
  { id: "al-2", group: "today", severity: "medium", health: "warn", title: "Container nextapp stopped", detail: "exit 1 · 5 restarts exhausted", time: "11:31", read: false, action: "view_logs" },
  { id: "al-3", group: "today", severity: "low", health: "ok", title: "uplink recovered", detail: "Downtime 2m 41s", time: "09:18", read: false },
  { id: "al-4", group: "today", severity: "high", health: "bad", title: "uplink down · switched to phone", detail: "Health check failed 3 times", time: "09:15", read: false },
  { id: "al-5", group: "yesterday", severity: "medium", health: "warn", title: "CPU 76 °C for 5 min", detail: "load 3.8 · netdata 41% CPU", time: "21:40", read: true },
  { id: "al-6", group: "yesterday", severity: "low", health: "info", title: "Backup succeeded", detail: "4.8 MB · synced to nas.lan", time: "03:30", read: true },
];

export const getAlerts = () => alertsState;
export function markAllAlertsRead() {
  alertsState = alertsState.map((a) => ({ ...a, read: true }));
  return alertsState;
}
export function dismissAlert(id: string) {
  alertsState = alertsState.filter((a) => a.id !== id);
  return alertsState;
}

const initialSystemSettings = (): SystemSettingsState => ({
  unapplied: 0,
  general: {
    local_time: "2026-12-14 12:04:31",
    hostname: "gw-pi",
    description: "Router + container host",
    timezone: "Asia/Bangkok (UTC+07:00)",
  },
  logging: {
    storage: "volatile",
    max_size: "50M",
    remote_syslog: "",
    panel_level: "info",
  },
  ntp: {
    client: true,
    server: true,
    servers: ["time.cloudflare.com", "th.pool.ntp.org", "time.google.com"],
    synced: true,
    sync_detail: "offset +0.8 ms · stratum 3 · chrony",
  },
  hardware: {
    board: "Raspberry Pi 4",
    act_led: "mmc0",
    pwr_led: "default-on",
    fan_policy: "60c",
    watchdog: true,
  },
});

let sysSettingsState = initialSystemSettings();
export const getSystemSettings = () => sysSettingsState;
export const saveSystemSettings = (next: SystemSettingsState, apply: boolean) => {
  sysSettingsState = { ...next, unapplied: apply ? 0 : next.unapplied + 1 };
  return sysSettingsState;
};
export const resetSystemSettings = () => {
  sysSettingsState = initialSystemSettings();
  return sysSettingsState;
};

const initialAdmin = (): AdminState => ({
  unapplied: 0,
  ssh: {
    enabled: true,
    port: 22,
    ifaces: { lan: true, tailscale: true, wan: false },
    password_auth: false,
    root_login: false,
  },
  ssh_keys: [
    { id: "sk-1", key: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK…q8Lr", name: "krisana@mac-mini", added: "11 Dec" },
    { id: "sk-2", key: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIB…7xWm", name: "armzi-pc", added: "11 Dec" },
  ],
  panel_access: {
    cidrs: ["10.0.0.0/24", "100.64.0.0/10", "fd7a:115c:a1e0::/48"],
    port: 8080,
    https: "off",
    timeout: "12h",
    lockout: "5 / 60s",
  },
  sessions: [
    { id: "ses-1", ip: "100.88.1.2", browser: "Safari · macOS", started: "11:58", last_seen: "Now", current: true },
    { id: "ses-2", ip: "10.0.0.10", browser: "Chrome · Windows", started: "Yesterday 21:14", last_seen: "2h ago", current: false },
  ],
});

let adminState = initialAdmin();
export const getAdmin = () => adminState;
export const saveAdmin = (next: AdminState, apply: boolean) => {
  adminState = { ...next, unapplied: apply ? 0 : next.unapplied + 1 };
  return adminState;
};
export const resetAdmin = () => {
  adminState = initialAdmin();
  return adminState;
};

const initialLangSettings = (): LanguageSettingsState => ({
  unapplied: 0,
  selected: "th",
  default_lang: "th",
  allow_per_user: true,
  detect_browser: true,
  fallback: "en",
  format: {
    calendar: "be_in_th",
    date_format: "d M Y",
    time_format: "24h",
    first_day: "mon",
    number_format: "1,234.5",
    speed_unit: "Mbit/s",
    size_unit: "GB",
    temp_unit: "C",
  },
  translations: [
    { code: "th", name: "ไทย", pct: 100, missing: 0, updated: "Today", builtin: true },
    { code: "en", name: "English", pct: 100, missing: 0, updated: "Today", builtin: true },
    { code: "ja", name: "日本語", pct: 62, missing: 488, updated: "3w ago", builtin: false },
    { code: "zh-Hans", name: "简体中文", pct: 41, missing: 758, updated: "2m ago", builtin: false },
    { code: "lo", name: "ລາວ", pct: 18, missing: 1053, updated: "Yesterday", builtin: false },
  ],
});

let langState = initialLangSettings();
export const getLanguageSettings = () => langState;
export const saveLanguageSettings = (next: LanguageSettingsState, apply: boolean) => {
  langState = { ...next, unapplied: apply ? 0 : next.unapplied + 1 };
  return langState;
};
export const resetLanguageSettings = () => {
  langState = initialLangSettings();
  return langState;
};

let startupState: StartupState = {
  manager: "systemd",
  total_units: 84,
  services: [
    { unit: "NetworkManager", desc: "WAN + LAN + DHCP/DNS", running: true, enabled: true },
    { unit: "tailscaled", desc: "Tailscale node agent", running: true, enabled: true },
    { unit: "docker", desc: "Docker Engine", running: true, enabled: true },
    { unit: "lanfold", desc: "This web panel", running: true, enabled: true },
    { unit: "ssh", desc: "OpenSSH server", running: true, enabled: true },
    { unit: "chrony", desc: "NTP client/server", running: true, enabled: true },
    { unit: "avahi-daemon", desc: "mDNS (gw-pi.local)", running: true, enabled: true },
    { unit: "bluetooth", desc: "Unused", running: false, enabled: false },
  ],
  timers: [
    { name: "portal-login.timer", schedule: "Every 1 min", last: "12:04:02", next: "12:05:02", ok: true },
    { name: "apt-daily-upgrade.timer", schedule: "Daily 06:00", last: "06:12", next: "Tomorrow 06:00", ok: true },
    { name: "fstrim.timer", schedule: "Weekly", last: "Mon 00:00", next: "Next Mon", ok: true },
    { name: "lanfold-backup.timer", schedule: "Daily 03:30", last: "03:30", next: "Tomorrow 03:30", ok: true },
  ],
  crontab: `# m h dom mon dow  command\n0 4 * * 0   docker image prune -f\n*/30 * * * * /usr/local/bin/check-uplink.sh\n`,
  local_startup: `#!/bin/sh -e\n# Executed at the end of each multiuser runlevel.\nexit 0\n`,
};

export const getStartup = () => startupState;
export const saveStartup = (next: StartupState) => {
  startupState = next;
  return startupState;
};
export function actionService(unit: string, action: "start" | "stop" | "restart") {
  startupState = {
    ...startupState,
    services: startupState.services.map((s) =>
      s.unit === unit ? { ...s, running: action !== "stop" } : s,
    ),
  };
  return startupState;
}

let terminalState: TerminalState = {
  tabs: [
    {
      id: "term-1",
      title: "gw-pi #1",
      kind: "shell",
      lines: [
        "Linux gw-pi 6.12.47+rpt-rpi-v8 aarch64 · Lanfold session (audit log enabled)",
        "krisana@gw-pi:~$ nmcli -t dev status",
        "wlan1:wifi:connected:uplink",
        "eth0:ethernet:connected:lan",
        "tailscale0:tun:connected (externally):tailscale0",
        "wlan0:wifi:unmanaged:",
        "krisana@gw-pi:~$ tailscale status | head -3",
        "100.101.12.7    gw-pi              krisana@     linux   -",
        "100.88.1.2      krisana-mac-mini   krisana@     macOS   active; direct 49.228.x.x:41641",
        "100.66.0.11     ld-bus-001         krisana@     linux   idle; relay \"sin\"",
        "krisana@gw-pi:~$ ",
      ],
    },
    {
      id: "term-2",
      title: "nextapp (exec)",
      kind: "exec",
      lines: [
        "root@8f1c2a9b04de:/app# ls -la",
        "drwxr-xr-x  1 nextjs nodejs 4096 Dec 12 21:10 .next",
        "-rw-r--r--  1 nextjs nodejs  421 Dec 12 21:10 server.js",
        "root@8f1c2a9b04de:/app# ",
      ],
    },
  ],
  saved_commands: [
    { id: "sc-1", cmd: "nmcli dev wifi list ifname wlan1" },
    { id: "sc-2", cmd: "journalctl -u portal-login -n 50" },
    { id: "sc-3", cmd: "docker compose -f /srv/compose/nextapp up -d" },
    { id: "sc-4", cmd: "nft list ruleset | less" },
  ],
  shell: "bash (krisana)",
  font_size: "13",
  audit_log: true,
  idle_timeout: true,
};

export const getTerminal = () => terminalState;
export const saveTerminal = (next: TerminalState) => {
  terminalState = next;
  return terminalState;
};

let softwareState: SoftwareState = {
  manager: "apt",
  summary: {
    pending: 5,
    security: 1,
    reboot_required: 2,
    installed_count: 612,
    containers_count: 5,
    lists_age: "2h ago",
    free_gb: "17.2 GB",
  },
  updates: [
    { name: "tailscale", current: "1.90.x", next: "1.92.x", size: "32 MB", security: false, reboot: false },
    { name: "docker-ce", current: "5:29.1.2-1~debian.13", next: "5:29.1.3-1~debian.13", size: "24 MB", security: false, reboot: false },
    { name: "linux-image-rpi-v8", current: "6.12.47", next: "6.12.52", size: "41 MB", security: false, reboot: true },
    { name: "openssl", current: "3.5.1-1", next: "3.5.1-1+deb13u1", size: "2 MB", security: true, reboot: false },
    { name: "raspi-firmware", current: "1:1.20250915", next: "1:1.20251120", size: "18 MB", security: false, reboot: true },
  ],
  installed: [
    { name: "network-manager", version: "1.52.1-1", size: "9.8 MB" },
    { name: "dnsmasq-base", version: "2.91-1", size: "1.1 MB" },
    { name: "chrony", version: "4.6.1-2", size: "1.3 MB" },
    { name: "python3", version: "3.13.5-1", size: "0.1 MB" },
  ],
  available: [
    { name: "iperf3", version: "3.18-1", desc: "Internet Protocol bandwidth measuring tool" },
    { name: "htop", version: "3.4.0-1", desc: "Interactive process viewer" },
    { name: "tcpdump", version: "4.99.5-1", desc: "Command-line network analyzer" },
  ],
};

export const getSoftware = () => softwareState;
export function upgradePackage(name: string | "all") {
  const remaining = name === "all" ? [] : softwareState.updates.filter((u) => u.name !== name);
  softwareState = {
    ...softwareState,
    updates: remaining,
    summary: {
      ...softwareState.summary,
      pending: remaining.length,
      security: remaining.filter((u) => u.security).length,
      reboot_required: remaining.filter((u) => u.reboot).length,
    },
  };
  return softwareState;
}
export function refreshSoftwareLists() {
  softwareState = {
    ...softwareState,
    summary: { ...softwareState.summary, lists_age: "Just now" },
  };
  return softwareState;
}

let backupState: BackupState = {
  auto_daily: true,
  remote_target: "nas.lan:/backup/gw-pi",
  paths: `# Default paths from detected backends
/etc/NetworkManager/system-connections/
/etc/NetworkManager/dnsmasq-shared.d/
/etc/lanfold/
/usr/local/bin/portal-login.sh
/etc/systemd/system/portal-login.*
/etc/nftables.d/
/srv/compose/
`,
  archives: [
    { name: "gw-pi-2026-12-14-0330.tar.gz", size: "4.8 MB", time: "Today 03:30" },
    { name: "gw-pi-2026-12-13-0330.tar.gz", size: "4.8 MB", time: "Yesterday 03:30" },
    { name: "gw-pi-2026-12-12-0330.tar.gz", size: "4.7 MB", time: "12 Dec 03:30" },
  ],
};

export const getBackup = () => backupState;
export const saveBackup = (next: BackupState) => {
  backupState = next;
  return backupState;
};
export function createBackupArchive() {
  const now = new Date();
  const stamp = now.toISOString().slice(0, 16).replace("T", "-").replace(":", "");
  backupState = {
    ...backupState,
    archives: [{ name: `gw-pi-${stamp}.tar.gz`, size: "4.8 MB", time: "Just now" }, ...backupState.archives],
  };
  return backupState;
}
