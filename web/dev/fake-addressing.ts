// Dev-only stand-in for /api/v1/network/*. It follows the real apply engine like
// the firewall's fake does (saving does not apply, an apply opens a confirmation
// window, a window that runs out rolls back) and repeats the server's checks.

import type { ApplyHandle, NetworkConfig, NetworkInterfaceConfig, NetworkView, PlanEntry } from "../src/api/types.ts";
import type { FakeError } from "./fake-firewall.ts";

let windowS = Number(process.env.LANFOLD_FAKE_WINDOW_S ?? 90);

const sample = (): NetworkConfig => ({
  interfaces: [{ name: "eth0", dhcp: false, addresses: ["192.168.1.1/24"], dns: ["1.1.1.1"] }],
});

/** Which backend the fake plays: networkd runs a DHCP server on an interface, NetworkManager cannot. */
type FakeBackend = "systemd-networkd" | "NetworkManager";
const FEATURES: Record<FakeBackend, string[]> = { "systemd-networkd": ["dhcp_server"], NetworkManager: [] };
let backend: FakeBackend = "systemd-networkd";

let current: NetworkConfig | null = sample();
let pending: NetworkConfig | null = null;
let waiting: { id: string; deadline: number; applied: NetworkConfig } | null = null;
let counter = 0;

const err = (status: number, code: string, key: string, detail?: string): FakeError => ({
  status,
  body: { code, message_key: key, ...(detail ? { detail } : {}) },
});

function expire(): void {
  if (waiting && Date.now() >= waiting.deadline) waiting = null;
}

export function configureFakeAddressing(opts: { windowS?: number; reset?: boolean; backend?: FakeBackend }): void {
  if (opts.reset) {
    backend = "systemd-networkd";
    current = sample();
    pending = null;
    waiting = null;
    windowS = Number(process.env.LANFOLD_FAKE_WINDOW_S ?? 90);
  }
  if (opts.windowS !== undefined && opts.windowS > 0) windowS = opts.windowS;
  if (opts.backend) backend = opts.backend;
}

export function getNetworkView(): NetworkView {
  expire();
  return {
    current,
    pending,
    waiting: waiting
      ? { id: waiting.id, remaining_s: Math.max(0, Math.ceil((waiting.deadline - Date.now()) / 1000)), categories: ["network"] }
      : null,
    backend,
    features: FEATURES[backend],
  };
}

const v4 = (s: string): number[] | null => {
  const p = s.split(".");
  if (p.length !== 4 || !p.every((x) => /^\d{1,3}$/.test(x) && Number(x) < 256)) return null;
  return p.map(Number);
};
const num = (a: number[]) => a.reduce((acc, x) => acc * 256 + x, 0);

function check(i: NetworkInterfaceConfig): string | null {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,14}$/.test(i.name) || i.name === "lo") return `interface "${i.name}": invalid name`;
  if (!i.dhcp && i.addresses.length === 0) return `interface ${i.name}: needs DHCP or at least one static address`;
  const nets: { ip: number; prefix: number }[] = [];
  for (const a of i.addresses) {
    const [ip, prefix] = a.split("/");
    const octets = v4(ip ?? "");
    const p = Number(prefix);
    if (!octets || !Number.isInteger(p) || p < 1 || p > 32) return `interface ${i.name}: "${a}" is not an address like 192.168.1.1/24`;
    nets.push({ ip: num(octets), prefix: p });
  }
  if (i.gateway) {
    const g = v4(i.gateway);
    if (!g) return `interface ${i.name}: "${i.gateway}" is not a usable gateway`;
    if (nets.length === 0) return `interface ${i.name}: a gateway needs a static address`;
    const on = nets.some((n) => num(g) >>> (32 - n.prefix) === n.ip >>> (32 - n.prefix));
    if (!on) return `interface ${i.name}: the gateway ${i.gateway} is not on any of the interface's subnets`;
  }
  if (i.mtu !== undefined && (i.mtu < 576 || i.mtu > 9216)) return `interface ${i.name}: the MTU must be 576 to 9216`;
  const s = i.dhcp_server;
  if (s && !FEATURES[backend].includes("dhcp_server")) {
    return `interface ${i.name}: the NetworkManager backend cannot run a DHCP server on an interface`;
  }
  if (s) {
    const first = nets.find((n) => n.prefix <= 32);
    if (!first || i.addresses.some((a) => a.includes(":"))) return `interface ${i.name}: a DHCP server needs a static IPv4 address`;
    if (first.prefix > 30) return `interface ${i.name}: the subnet /${first.prefix} is too small for a DHCP server`;
    const last = 2 ** (32 - first.prefix) - 2;
    if (s.pool_offset < 1 || s.pool_size < 1 || s.pool_offset + s.pool_size - 1 > last) return `interface ${i.name}: the DHCP pool must fit inside the subnet`;
    if (s.lease_secs < 60 || s.lease_secs > 604800) return `interface ${i.name}: the lease time must be 60 seconds to 7 days`;
  }
  return null;
}

function validate(c: unknown): string | null {
  const cfg = c as Partial<NetworkConfig> | null;
  if (!cfg || typeof cfg !== "object" || !Array.isArray(cfg.interfaces)) return "not a network configuration";
  const seen = new Set<string>();
  for (const i of cfg.interfaces) {
    if (seen.has(i.name)) return `interface "${i.name}" is listed twice`;
    seen.add(i.name);
    const p = check(i);
    if (p) return p;
  }
  return null;
}

export function saveNetwork(body: unknown): { ok: true } | FakeError {
  const problem = validate(body);
  if (problem) return err(422, "invalid", "error.invalid_config", problem);
  pending = body as NetworkConfig;
  return { ok: true };
}

const summary = (i: NetworkInterfaceConfig) =>
  [i.dhcp ? "DHCP" : "", i.addresses.join(", "), i.gateway ? `gateway ${i.gateway}` : "", i.dns.length ? `DNS ${i.dns.join(", ")}` : "", i.mtu ? `MTU ${i.mtu}` : "", i.dhcp_server ? `DHCP server ${i.dhcp_server.pool_size} addresses` : ""]
    .filter(Boolean)
    .join("; ");

export function planNetwork(): PlanEntry[] {
  if (!pending) return [];
  const have = current?.interfaces ?? [];
  const lines: string[] = [];
  for (const i of pending.interfaces) {
    const h = have.find((x) => x.name === i.name);
    if (!h) lines.push(`${i.name}: set to ${summary(i)}`);
    else if (JSON.stringify(h) !== JSON.stringify(i)) lines.push(`${i.name}: change to ${summary(i)}`);
  }
  for (const h of have) {
    if (!pending.interfaces.some((i) => i.name === h.name)) {
      lines.push(`${h.name}: no longer managed by Lanfold (the system's own configuration applies)`);
    }
  }
  return lines.length ? [{ category: "network", lines }] : [];
}

export function applyNetwork(): ApplyHandle | FakeError {
  expire();
  if (waiting) return err(409, "busy", "error.apply_busy");
  if (!pending) return err(409, "nothing_pending", "error.nothing_pending");
  // An interface with this name plays the part of a link networkd cannot reconfigure.
  if (pending.interfaces.some((i) => i.name === "ghost0")) {
    return err(409, "rolled_back", "error.rolled_back", "network: networkctl reconfigure ghost0 failed: no such link");
  }
  counter += 1;
  waiting = { id: `fake-net-${counter}`, deadline: Date.now() + windowS * 1000, applied: pending };
  return { id: waiting.id, confirm_within_s: windowS, categories: ["network"] };
}

export function confirmNetwork(id: string): { ok: true } | FakeError {
  expire();
  if (!waiting || waiting.id !== id) return err(409, "not_pending", "error.apply_not_pending");
  current = waiting.applied;
  pending = null;
  waiting = null;
  return { ok: true };
}

export function rollbackNetwork(id: string): { ok: true } | FakeError {
  expire();
  if (!waiting || waiting.id !== id) return err(409, "not_pending", "error.apply_not_pending");
  waiting = null;
  return { ok: true };
}

export function discardNetwork(): { ok: true } {
  pending = null;
  return { ok: true };
}
