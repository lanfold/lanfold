// Dev-only stand-in for /api/v1/firewall/*. It follows the real apply engine:
// saving does not apply, an apply opens a confirmation window, and a window that
// runs out rolls back by itself (the pending edit is kept).

import type { ApplyHandle, FirewallConfig, FirewallView, PlanEntry } from "../src/api/types.ts";

let windowS = Number(process.env.LANFOLD_FAKE_WINDOW_S ?? 90);

export interface FakeError {
  status: number;
  body: { code: string; message_key: string; detail?: string };
}

const sample = (): FirewallConfig => ({
  defaults: { syn_flood: true, drop_invalid: true, input: "reject", output: "accept", forward: "reject" },
  zones: [
    { id: "z-lan", name: "lan", interfaces: ["eth1"], input: "accept", output: "accept", forward: "accept", forwardings: ["wan"], masquerade: false, mss_clamp: false },
    { id: "z-wan", name: "wan", interfaces: ["eth0"], input: "reject", output: "accept", forward: "reject", forwardings: [], masquerade: true, mss_clamp: true },
  ],
  rules: [
    { id: "r-ssh", name: "Allow-SSH", enabled: true, action: "accept", proto: "tcp", src_zone: "wan", dst_ports: [{ from: 22, to: 22 }] },
    { id: "r-ping", name: "Allow-Ping", enabled: true, action: "accept", proto: "icmp", src_zone: "wan" },
  ],
  port_forwards: [
    { id: "pf-1", name: "nas-web", enabled: false, proto: "tcp", from_zone: "wan", ext_ports: { from: 8443, to: 8443 }, to_addr: "10.0.0.20", to_port: 443 },
  ],
  nat: [{ id: "n-1", name: "lan-masq", enabled: true, out_zone: "wan", source: "10.0.0.0/24", action: "masquerade" }],
  custom: "",
});

let current: FirewallConfig | null = sample();
let pending: FirewallConfig | null = null;
let waiting: { id: string; deadline: number; applied: FirewallConfig } | null = null;
let counter = 0;

/** A window that ran out rolls back; the engine's timer does this in the real agent. */
function expire(): void {
  if (waiting && Date.now() >= waiting.deadline) waiting = null;
}

const err = (status: number, code: string, key: string, detail?: string): FakeError => ({
  status,
  body: { code, message_key: key, ...(detail ? { detail } : {}) },
});

/** Test hook (dev server only): start over, and optionally shorten the confirmation window. */
export function configureFakeFirewall(opts: { windowS?: number; reset?: boolean }): void {
  if (opts.reset) {
    current = sample();
    pending = null;
    waiting = null;
    windowS = Number(process.env.LANFOLD_FAKE_WINDOW_S ?? 90);
  }
  if (opts.windowS !== undefined && opts.windowS > 0) windowS = opts.windowS;
}

export function getFirewallView(): FirewallView {
  expire();
  return {
    current,
    pending,
    waiting: waiting
      ? { id: waiting.id, remaining_s: Math.max(0, Math.ceil((waiting.deadline - Date.now()) / 1000)), categories: ["firewall"] }
      : null,
  };
}

function validate(c: unknown): string | null {
  const cfg = c as Partial<FirewallConfig> | null;
  if (!cfg || typeof cfg !== "object" || !cfg.defaults || !Array.isArray(cfg.zones)) return "not a firewall configuration";
  const names = new Set<string>();
  for (const z of cfg.zones) {
    if (names.has(z.name)) return `zone "${z.name}" is defined twice`;
    names.add(z.name);
  }
  for (const r of cfg.rules ?? []) {
    if (r.src_zone && !names.has(r.src_zone)) return `rule "${r.name}": unknown zone "${r.src_zone}"`;
    if (r.dst_zone && !names.has(r.dst_zone)) return `rule "${r.name}": unknown zone "${r.dst_zone}"`;
  }
  if (cfg.custom && /flush ruleset/.test(cfg.custom)) return "custom rules line 1: only statements for `inet lanfold` are allowed";
  return null;
}

export function saveFirewall(body: unknown): { ok: true } | FakeError {
  const problem = validate(body);
  if (problem) return err(422, "invalid", "error.invalid_config", problem);
  pending = body as FirewallConfig;
  return { ok: true };
}

export function planFirewall(): PlanEntry[] {
  if (!pending) return [];
  const lines: string[] = [];
  const diff = (kind: string, from: { id: string; name: string }[], to: { id: string; name: string }[]) => {
    for (const n of to) if (!from.some((o) => o.id === n.id)) lines.push(`add ${kind} ${n.name}`);
    for (const o of from) if (!to.some((n) => n.id === o.id)) lines.push(`remove ${kind} ${o.name}`);
  };
  const base = current ?? { zones: [], rules: [], port_forwards: [], nat: [] };
  diff("zone", base.zones, pending.zones);
  diff("rule", base.rules, pending.rules);
  diff("port forward", base.port_forwards, pending.port_forwards);
  diff("NAT rule", base.nat, pending.nat);
  if (current && JSON.stringify(current.defaults) !== JSON.stringify(pending.defaults)) lines.push("change the default policies");
  if (current && current.custom !== pending.custom) lines.push("change the custom rules");
  if (lines.length === 0) lines.push("rewrite inet lanfold with the same content");
  return [{ category: "firewall", lines }];
}

export function applyFirewall(): ApplyHandle | FakeError {
  expire();
  if (waiting) return err(409, "busy", "error.apply_busy");
  if (!pending) return err(409, "nothing_pending", "error.nothing_pending");
  // A config that contains this marker plays the part of one nft refuses.
  if (pending.custom.includes("nft-refuses")) {
    return err(409, "rolled_back", "error.rolled_back", "firewall: nft rejected the ruleset: syntax error");
  }
  counter += 1;
  waiting = { id: `fake-${counter}`, deadline: Date.now() + windowS * 1000, applied: pending };
  return { id: waiting.id, confirm_within_s: windowS, categories: ["firewall"] };
}

export function confirmFirewall(id: string): { ok: true } | FakeError {
  expire();
  if (!waiting || waiting.id !== id) return err(409, "not_pending", "error.apply_not_pending");
  current = waiting.applied;
  pending = null;
  waiting = null;
  return { ok: true };
}

export function rollbackFirewall(id: string): { ok: true } | FakeError {
  expire();
  if (!waiting || waiting.id !== id) return err(409, "not_pending", "error.apply_not_pending");
  waiting = null;
  return { ok: true };
}

export function discardFirewall(): { ok: true } {
  pending = null;
  return { ok: true };
}
