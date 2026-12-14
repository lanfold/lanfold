// Dev-only fake endpoints for M2 pages: session, logs, processes, metrics stream.
// Same contract as fake-api.ts: never part of a production build.

import type { IncomingMessage, ServerResponse } from "node:http";

export const SESSION_COOKIE = "lanfold_session";
// Dev-only session marker; carries no authority outside `vite dev`.
const SESSION_VALUE = "dev-session";
const CSRF_TOKEN = "dev-csrf-token";

export function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(JSON.stringify(body));
}

export function isAuthed(req: IncomingMessage): boolean {
  const cookie = req.headers.cookie ?? "";
  return cookie.split(/;\s*/).includes(`${SESSION_COOKIE}=${SESSION_VALUE}`);
}

export function hasCsrf(req: IncomingMessage): boolean {
  return req.headers["x-csrf-token"] === CSRF_TOKEN;
}

const MAX_BODY = 4096;
export function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {});
      } catch (e) {
        reject(e instanceof Error ? e : new Error("bad json"));
      }
    });
    req.on("error", reject);
  });
}

// ───────────────────────── session ─────────────────────────

let failedLogins = 0;
let lockedUntil = 0;

function session(via: "password" | "tailscale" = "password") {
  return { user: { name: "admin", role: "admin", via }, csrf_token: CSRF_TOKEN };
}

export async function handleSession(req: IncomingMessage, res: ServerResponse, method: string): Promise<void> {
  const cookie = `${SESSION_COOKIE}=${SESSION_VALUE}; HttpOnly; SameSite=Strict; Path=/`;
  if (method === "GET") {
    if (!isAuthed(req)) return send(res, 401, { code: "unauthenticated", message_key: "error.unauthenticated" });
    return send(res, 200, session());
  }
  if (method === "DELETE") {
    return send(res, 200, { ok: true }, { "set-cookie": `${SESSION_COOKIE}=; Max-Age=0; HttpOnly; SameSite=Strict; Path=/` });
  }
  // POST: login. Any non-empty password works, except the literal "wrong" which exercises
  // the error and lockout states (5 failures lock for 60 s, as in the design).
  const body = (await readJson(req).catch(() => null)) as { username?: unknown; password?: unknown } | null;
  const now = Date.now();
  if (now < lockedUntil) {
    return send(res, 429, {
      code: "locked",
      message_key: "error.locked",
      params: { seconds: Math.ceil((lockedUntil - now) / 1000) },
    });
  }
  const u = typeof body?.username === "string" ? body.username : "";
  const p = typeof body?.password === "string" ? body.password : "";
  if (!u || !p || p === "wrong") {
    failedLogins++;
    if (failedLogins >= 5) {
      failedLogins = 0;
      lockedUntil = now + 60_000;
    }
    return send(res, 401, { code: "invalid_credentials", message_key: "error.invalid_credentials" });
  }
  failedLogins = 0;
  return send(res, 200, session(), { "set-cookie": cookie });
}

export function tailscaleLogin(res: ServerResponse) {
  send(res, 200, session("tailscale"), {
    "set-cookie": `${SESSION_COOKIE}=${SESSION_VALUE}; HttpOnly; SameSite=Strict; Path=/`,
  });
}

export function loginOptions() {
  return { host: "gw-pi", address: "10.0.0.1:8080", tailscale: { login: "krisana@" } };
}

// ───────────────────────── logs ─────────────────────────

type Level = "debug" | "info" | "warn" | "err";
const LEVEL_RANK: Record<Level, number> = { debug: 0, info: 1, warn: 2, err: 3 };

interface LogLine {
  ts: number;
  level: Level;
  unit: string;
  message: string;
  source: "system" | "kernel" | "audit";
}

const BOOT_AGO_S = 3 * 86400 + 4 * 3600 + 12 * 60;
const now0 = Date.now();
const ago = (s: number) => now0 - s * 1000;

const SEED: LogLine[] = [
  { ts: ago(35), level: "info", unit: "portal-login.sh", message: "already online, skip", source: "system" },
  { ts: ago(56), level: "info", unit: "NetworkManager", message: "dhcp4 (eth0): lease 10.0.0.188 → b8:27:eb:00:11:22", source: "system" },
  { ts: ago(95), level: "info", unit: "portal-login.sh", message: "already online, skip", source: "system" },
  { ts: ago(380), level: "info", unit: "tailscaled", message: "magicsock: endpoints changed: 172.16.41.87:41641 (local)", source: "system" },
  { ts: ago(1080), level: "warn", unit: "portal-login.sh", message: "captive detected (HTTP 302 → http://portal.example.local/login)", source: "system" },
  { ts: ago(1079), level: "info", unit: "portal-login.sh", message: "login OK in 812 ms", source: "system" },
  { ts: ago(2100), level: "err", unit: "dockerd", message: "container nextapp exited with code 1", source: "system" },
  { ts: ago(2100), level: "err", unit: "nextapp", message: "Error: DATABASE_URL is not set", source: "system" },
  { ts: ago(6700), level: "warn", unit: "lanfold", message: "login failed from 10.0.0.57 (1/5)", source: "system" },
  { ts: ago(14400), level: "warn", unit: "NetworkManager", message: "dhcp4 (wlan1): request timed out, retrying", source: "system" },
  { ts: ago(14404), level: "warn", unit: "kernel", message: "rtw88_8822bu 1-1.3:1.0: failed to get tx report from firmware", source: "kernel" },
  { ts: ago(14406), level: "info", unit: "kernel", message: "usb 1-1.3: new high-speed USB device number 4 using xhci_hcd", source: "kernel" },
  { ts: ago(BOOT_AGO_S), level: "info", unit: "systemd", message: "Startup finished in 3.112s (kernel) + 14.508s (userspace)", source: "system" },
  { ts: ago(3600), level: "info", unit: "lanfold", message: "admin: apply #141 (dhcp: static lease nas) confirmed", source: "audit" },
  { ts: ago(7200), level: "info", unit: "lanfold", message: "admin: login via tailscale", source: "audit" },
];

const LIVE_MESSAGES: [Level, string, string][] = [
  ["info", "portal-login.sh", "already online, skip"],
  ["info", "tailscaled", "magicsock: derp-1 connected"],
  ["debug", "NetworkManager", "device (wlan1): state change: activated"],
  ["warn", "NetworkManager", "dhcp4 (wlan1): lease renew delayed"],
  ["info", "docker", "container portainer health_status: healthy"],
];

const live: LogLine[] = [];
let liveTimer: NodeJS.Timeout | undefined;
export function startLogGenerator() {
  if (liveTimer) return;
  liveTimer = setInterval(() => {
    const entry = LIVE_MESSAGES[Math.floor(Math.random() * LIVE_MESSAGES.length)] ?? LIVE_MESSAGES[0];
    if (!entry) return;
    const [level, unit, message] = entry;
    live.push({ ts: Date.now(), level, unit, message, source: "system" });
    if (live.length > 200) live.shift();
  }, 4000);
  liveTimer.unref();
}

const RANGE_S: Record<string, number> = { "15m": 900, "1h": 3600 };

export function logs(url: URL) {
  const source = url.searchParams.get("source") ?? "system";
  const unit = url.searchParams.get("unit") ?? "";
  const minLevel = (url.searchParams.get("level") ?? "debug") as Level;
  const range = url.searchParams.get("range") ?? "15m";
  const q = (url.searchParams.get("q") ?? "").toLowerCase();

  // "system" is the whole journal (kernel lines included); "kernel" and "audit" are subsets.
  const all = [...SEED, ...live].filter((l) => (source === "system" ? l.source !== "audit" : l.source === source));
  const horizon = range in RANGE_S ? Date.now() - (RANGE_S[range] ?? 0) * 1000 : 0;
  const shown = all
    .filter((l) => l.ts >= horizon)
    .filter((l) => !unit || l.unit === unit)
    .filter((l) => LEVEL_RANK[l.level] >= (LEVEL_RANK[minLevel] ?? 0))
    .filter((l) => !q || `${l.unit} ${l.message}`.toLowerCase().includes(q))
    .sort((a, b) => b.ts - a.ts)
    .slice(0, 500);

  const everything = [...SEED, ...live];
  const errs = everything.filter((l) => l.level === "err");
  return {
    lines: shown.map((l) => ({ ts: new Date(l.ts).toISOString(), level: l.level, unit: l.unit, message: l.message })),
    shown: shown.length,
    total: 4812 + live.length,
    units: [...new Set(SEED.map((l) => l.unit))].sort(),
    volatile: true,
    max_b: 50 * 1024 ** 2,
    journal_b: 18.2 * 1024 ** 2,
    errors_since_boot: errs.length,
    error_units: [...new Set(errs.map((l) => l.unit))],
    warnings_since_boot: everything.filter((l) => l.level === "warn").length,
  };
}

// ───────────────────────── processes ─────────────────────────

interface Proc {
  pid: number;
  owner: string;
  command: string;
  cpu: number;
  mem: number;
}

let procs: Proc[] = [
  { pid: 1, owner: "root", command: "/sbin/init", cpu: 0, mem: 0.3 },
  { pid: 412, owner: "root", command: "/usr/sbin/NetworkManager --no-daemon", cpu: 0.4, mem: 0.6 },
  { pid: 498, owner: "root", command: "/usr/sbin/tailscaled --state=/var/lib/tailscale/tailscaled.state", cpu: 1.8, mem: 1.4 },
  { pid: 533, owner: "root", command: "/usr/bin/dockerd -H fd://", cpu: 0.7, mem: 2.3 },
  { pid: 601, owner: "nobody", command: "/usr/sbin/dnsmasq --conf-file=/dev/null --listen-address=10.0.0.1 …", cpu: 0.1, mem: 0.1 },
  { pid: 622, owner: "root", command: "python3 /opt/lanfold/app.py", cpu: 0.3, mem: 0.7 },
  { pid: 1204, owner: "root", command: "/portainer", cpu: 0.5, mem: 1.6 },
  { pid: 1288, owner: "1000", command: "filebrowser --port 80", cpu: 0, mem: 0.6 },
  { pid: 1350, owner: "201", command: "/usr/sbin/netdata -D", cpu: 4.2, mem: 4.9 },
  { pid: 1402, owner: "root", command: "node /app/server.js (bgutil-pot)", cpu: 0.2, mem: 2.1 },
  { pid: 2211, owner: "root", command: "wpa_supplicant -u -s -O /run/wpa_supplicant", cpu: 0, mem: 0.2 },
  { pid: 3015, owner: "krisana", command: "sshd: krisana@pts/0", cpu: 0, mem: 0.2 },
];

const jitter = (base: number, spread: number) => Math.max(0, base + (Math.random() - 0.5) * 2 * spread);

export function processes() {
  const list = procs.map((p) => ({
    ...p,
    cpu: p.cpu === 0 ? 0 : Number(jitter(p.cpu, p.cpu * 0.3).toFixed(1)),
  }));
  const top = [...list].sort((a, b) => b.cpu - a.cpu)[0];
  return {
    summary: {
      cpu_percent: Math.round(jitter(11, 3)),
      user: 7,
      sys: 3,
      iowait: 1,
      count: 128 - (12 - procs.length),
      running: 2,
      sleeping: 126 - (12 - procs.length),
      threads: 312,
      containers: 5,
      container_mem_b: 612 * 1024 ** 2,
      top: top ? { name: top.command.split(/[ /]/).filter(Boolean).pop() ?? "", cpu: top.cpu, mem: top.mem } : null,
    },
    processes: list,
  };
}

export function signalProcess(pid: number, signal: string): { status: number; body: unknown } {
  if (!["HUP", "TERM", "KILL"].includes(signal)) {
    return { status: 400, body: { code: "bad_signal", message_key: "error.bad_signal" } };
  }
  const p = procs.find((x) => x.pid === pid);
  if (!p) return { status: 404, body: { code: "no_such_process", message_key: "error.no_such_process" } };
  if (p.pid === 1) {
    return { status: 409, body: { code: "protected_process", message_key: "error.protected_process" } };
  }
  if (signal !== "HUP") procs = procs.filter((x) => x.pid !== pid);
  return { status: 200, body: { ok: true } };
}

// ───────────────────────── metrics ─────────────────────────

const IFACES = ["wlan1", "eth0", "tailscale0", "docker0"] as const;
const STEP_MS = 2000;

interface Point {
  t: number;
  traffic: Record<string, { rx: number; tx: number }>;
  load: [number, number, number];
  conn: { tcp: number; udp: number; other: number };
  wifi: { signal: number; noise: number; bitrate: number };
}

const BASE_RX: Record<string, number> = { wlan1: 18e6, eth0: 2.5e6, tailscale0: 0.4e6, docker0: 0.2e6 };

function makePoint(t: number, prev?: Point): Point {
  const walk = (cur: number | undefined, base: number, spread: number, min = 0) =>
    Math.max(min, (cur ?? base) + (Math.random() - 0.5) * spread + (base - (cur ?? base)) * 0.1);
  const traffic: Point["traffic"] = {};
  for (const i of IFACES) {
    const base = BASE_RX[i] ?? 1e5;
    traffic[i] = {
      rx: walk(prev?.traffic[i]?.rx, base, base * 0.5),
      tx: walk(prev?.traffic[i]?.tx, base * 0.12, base * 0.08),
    };
  }
  return {
    t,
    traffic,
    load: [
      Number(walk(prev?.load[0], 0.42, 0.12).toFixed(2)),
      Number(walk(prev?.load[1], 0.38, 0.04).toFixed(2)),
      Number(walk(prev?.load[2], 0.31, 0.02).toFixed(2)),
    ],
    conn: {
      tcp: Math.round(walk(prev?.conn.tcp, 160, 24, 1)),
      udp: Math.round(walk(prev?.conn.udp, 50, 10, 1)),
      other: Math.round(walk(prev?.conn.other, 2, 1)),
    },
    wifi: {
      signal: Math.round(walk(Math.abs(prev?.wifi.signal ?? 58), 58, 4, 30)) * -1,
      noise: -92,
      bitrate: Math.round(walk(prev?.wifi.bitrate, 420, 60, 100)),
    },
  };
}

/** Series of `n` points ending now, `stepMs` apart. */
export function history(n: number, stepMs: number): Point[] {
  const end = Date.now();
  const out: Point[] = [];
  for (let i = n - 1; i >= 0; i--) out.push(makePoint(end - i * stepMs, out[out.length - 1]));
  return out;
}

export function historyForRange(range: string): Point[] | null {
  switch (range) {
    case "1h":
      return history(120, 30_000);
    case "24h":
      return history(144, 600_000);
    case "7d":
      return history(168, 3_600_000);
    default:
      return null;
  }
}

/** Server-sent events: a snapshot of the last 3 minutes, then a point every 2 s. */
export function metricsStream(req: IncomingMessage, res: ServerResponse) {
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-store",
    connection: "keep-alive",
  });
  const snapshot = history(90, STEP_MS);
  res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
  let last = snapshot[snapshot.length - 1];
  const timer = setInterval(() => {
    last = makePoint(Date.now(), last);
    res.write(`event: point\ndata: ${JSON.stringify(last)}\n\n`);
  }, STEP_MS);
  req.on("close", () => clearInterval(timer));
}
