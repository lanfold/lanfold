// Dev-only stand-in for /api/v1/dhcp/*. Same apply engine behaviour as the network fake
// (saving does not apply, an apply opens a confirmation window, a window that runs out rolls back).

import type { ApplyHandle, DhcpConfig, DhcpLease, DhcpScope, PlanEntry } from "../src/api/types.ts";
import type { FakeError } from "./fake-firewall.ts";

const empty = (): DhcpConfig => ({ scopes: [], static_leases: [], records: [], dns: { forwarders: [], domain_needed: true, rebind_protection: true } });
const sample = (): DhcpConfig => ({
  scopes: [{ interface: "eth0", start: "192.168.1.100", end: "192.168.1.249", lease_secs: 43200, dns: [] }],
  static_leases: [{ mac: "aa:bb:cc:dd:ee:01", ip: "192.168.1.20", hostname: "nas" }],
  records: [{ name: "pi.lan", ip: "192.168.1.1" }],
  dns: { forwarders: ["1.1.1.1"], domain: "lan", domain_needed: true, rebind_protection: true },
});
const LEASES: DhcpLease[] = [
  { expires: Math.floor(Date.now() / 1000) + 3 * 3600, mac: "aa:bb:cc:dd:ee:02", ip: "192.168.1.101", hostname: "laptop" },
  { expires: 0, mac: "aa:bb:cc:dd:ee:01", ip: "192.168.1.20", hostname: "nas" },
];

let windowS = Number(process.env.LANFOLD_FAKE_WINDOW_S ?? 90);
let current: DhcpConfig | null = sample();
let pending: DhcpConfig | null = null;
let waiting: { id: string; deadline: number; applied: DhcpConfig } | null = null;
let counter = 0;

const err = (status: number, code: string, key: string, detail?: string): FakeError => ({
  status,
  body: { code, message_key: key, ...(detail ? { detail } : {}) },
});
const expire = () => {
  if (waiting && Date.now() >= waiting.deadline) waiting = null;
};

export function configureFakeDhcp(opts: { windowS?: number; reset?: boolean }): void {
  if (opts.reset) {
    current = sample();
    pending = null;
    waiting = null;
    windowS = Number(process.env.LANFOLD_FAKE_WINDOW_S ?? 90);
  }
  if (opts.windowS !== undefined && opts.windowS > 0) windowS = opts.windowS;
}

export function getDhcpView() {
  expire();
  return {
    current,
    pending,
    waiting: waiting
      ? { id: waiting.id, remaining_s: Math.max(0, Math.ceil((waiting.deadline - Date.now()) / 1000)), categories: ["dhcp"] }
      : null,
    backend: "dnsmasq",
    features: [] as string[],
  };
}

export const getDhcpLeases = (): DhcpLease[] => LEASES;

const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const ip = (s: string) => {
  const m = v4.exec(s);
  return m && m.slice(1).every((x) => Number(x) < 256) ? m.slice(1).reduce((a, x) => a * 256 + Number(x), 0) : null;
};

function validate(c: unknown): string | null {
  const cfg = c as Partial<DhcpConfig> | null;
  if (!cfg || typeof cfg !== "object" || !Array.isArray(cfg.scopes) || !Array.isArray(cfg.static_leases) || !Array.isArray(cfg.records) || !cfg.dns) {
    return "not a DHCP and DNS configuration";
  }
  const seen = new Set<string>();
  for (const s of cfg.scopes) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,14}$/.test(s.interface) || s.interface === "lo") return `${JSON.stringify(s.interface)} is not an interface name`;
    if (seen.has(s.interface)) return `interface ${s.interface} has two scopes`;
    seen.add(s.interface);
    const a = ip(s.start);
    const b = ip(s.end);
    if (a === null || b === null) return `scope ${s.interface}: the range must be IPv4 addresses`;
    if (a > b) return `scope ${s.interface}: the range ends before it starts`;
    if (s.lease_secs < 120 || s.lease_secs > 366 * 86400) return `scope ${s.interface}: the lease time must be 2 minutes to 366 days`;
  }
  const macs = new Set<string>();
  for (const l of cfg.static_leases) {
    if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(l.mac)) return `${JSON.stringify(l.mac)} is not a MAC address like aa:bb:cc:dd:ee:ff`;
    if (macs.has(l.mac)) return `MAC ${l.mac} has two static leases`;
    macs.add(l.mac);
    if (ip(l.ip) === null) return `static lease ${l.mac}: ${JSON.stringify(l.ip)} is not an IPv4 address`;
  }
  for (const r of cfg.records) {
    if (!/^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/.test(r.name)) return `${JSON.stringify(r.name)} is not a DNS name`;
    if (ip(r.ip) === null) return `DNS record ${r.name}: ${JSON.stringify(r.ip)} is not an IPv4 address`;
  }
  const d = cfg.dns;
  const path = /^\/[A-Za-z0-9/._+@-]*[A-Za-z0-9._+@-]$/;
  if (d.resolv_file !== undefined && !path.test(d.resolv_file)) return `${JSON.stringify(d.resolv_file)} is not a plain absolute file path`;
  for (const f of d.hosts_files ?? []) if (!path.test(f)) return `${JSON.stringify(f)} is not a plain absolute file path`;
  if (d.max_leases !== undefined && !(d.max_leases >= 1 && d.max_leases <= 65535)) return "the lease limit must be 1 to 65535";
  if (d.cache_size !== undefined && !(d.cache_size >= 0 && d.cache_size <= 10000)) return "the DNS cache holds at most 10000 entries";
  return null;
}

export function saveDhcp(body: unknown): { ok: true } | FakeError {
  const problem = validate(body);
  if (problem) return err(422, "invalid", "error.invalid_config", `invalid dhcp: ${problem}`);
  pending = body as DhcpConfig;
  return { ok: true };
}

const scopeLine = (s: DhcpScope) => `${s.interface}: DHCP server, ${s.start} to ${s.end}, leases of ${Math.round(s.lease_secs / 3600)} h`;

export function planDhcp(): PlanEntry[] {
  if (!pending) return [];
  const have = current ?? empty();
  const lines: string[] = [];
  for (const s of pending.scopes) if (!have.scopes.some((h) => JSON.stringify(h) === JSON.stringify(s))) lines.push(scopeLine(s));
  for (const h of have.scopes) if (!pending.scopes.some((s) => s.interface === h.interface)) lines.push(`${h.interface}: no longer serves DHCP`);
  for (const l of pending.static_leases) if (!have.static_leases.some((h) => h.mac === l.mac && h.ip === l.ip)) lines.push(`static lease ${l.mac} -> ${l.ip}`);
  for (const r of pending.records) if (!have.records.some((h) => h.name === r.name && h.ip === r.ip)) lines.push(`DNS record ${r.name} -> ${r.ip}`);
  if (JSON.stringify(pending.dns) !== JSON.stringify(have.dns)) lines.push("change the DNS settings");
  return lines.length ? [{ category: "dhcp", lines }] : [];
}

export function applyDhcp(): ApplyHandle | FakeError {
  expire();
  if (waiting) return err(409, "busy", "error.apply_busy");
  if (!pending) return err(409, "nothing_pending", "error.nothing_pending");
  // A scope on this interface plays the part of a dnsmasq that cannot start.
  if (pending.scopes.some((s) => s.interface === "ghost0")) {
    return err(409, "rolled_back", "error.rolled_back", "dhcp: lanfold-dnsmasq.service is not running after the restart");
  }
  counter += 1;
  waiting = { id: `fake-dhcp-${counter}`, deadline: Date.now() + windowS * 1000, applied: pending };
  return { id: waiting.id, confirm_within_s: windowS, categories: ["dhcp"] };
}

export function confirmDhcp(id: string): { ok: true } | FakeError {
  expire();
  if (!waiting || waiting.id !== id) return err(409, "not_pending", "error.apply_not_pending");
  current = waiting.applied;
  pending = null;
  waiting = null;
  return { ok: true };
}

export function rollbackDhcp(id: string): { ok: true } | FakeError {
  expire();
  if (!waiting || waiting.id !== id) return err(409, "not_pending", "error.apply_not_pending");
  waiting = null;
  return { ok: true };
}

export function discardDhcp(): { ok: true } {
  pending = null;
  return { ok: true };
}
