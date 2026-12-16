// Dev-only stand-in for /api/v1/wan/*: the Multi-WAN category on the shared fake engine.

import type { Wan, WanConfig } from "../src/api/types.ts";
import { createFakeEngine } from "./fake-engine.ts";

const sample = (): WanConfig => ({
  mode: "failover",
  wans: [
    { interface: "eth0", gateway: "203.0.113.1", priority: 1, weight: 70, enabled: true },
    { interface: "eth2", gateway: "198.51.100.1", priority: 2, weight: 30, enabled: true },
  ],
  health: { targets: ["1.1.1.1", "9.9.9.9"], interval_s: 5, fail_count: 3, recover_count: 2 },
});

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const isIpv4 = (s: string) => {
  const m = IPV4.exec(s);
  return m !== null && m.slice(1).every((x) => Number(x) <= 255);
};

function check(w: Wan): string | null {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,14}$/.test(w.interface)) return `${JSON.stringify(w.interface)} is not an interface name`;
  if (!isIpv4(w.gateway) || w.gateway === "0.0.0.0") return `${w.interface}: ${w.gateway} cannot be a gateway`;
  if (!Number.isInteger(w.weight) || w.weight < 1 || w.weight > 100) return `${w.interface}: the weight must be 1 to 100`;
  return null;
}

const engine = createFakeEngine<WanConfig>({
  category: "wan",
  backend: "ip route",
  sample,
  validate: (c) => {
    const cfg = c as Partial<WanConfig> | null;
    if (!cfg || !Array.isArray(cfg.wans) || !cfg.health) return "not a Multi-WAN configuration";
    const seen = new Set<string>();
    for (const w of cfg.wans) {
      if (seen.has(w.interface)) return `${w.interface} is listed twice`;
      seen.add(w.interface);
      const p = check(w);
      if (p) return p;
    }
    const h = cfg.health;
    if (h.targets.length < 1 || h.targets.length > 4 || !h.targets.every(isIpv4)) return "1 to 4 health check targets, each an IPv4 address";
    if (h.interval_s < 2 || h.interval_s > 300) return "the check interval must be 2 to 300 seconds";
    if (h.fail_count < 1 || h.fail_count > 20 || h.recover_count < 1 || h.recover_count > 20) return "fail and recover counts must be 1 to 20";
    return null;
  },
  describe: (have, want) => {
    const lines: string[] = [];
    if (have?.mode !== want.mode) lines.push(`mode: ${want.mode === "failover" ? "failover" : "load balance"}`);
    for (const w of want.wans) {
      const old = have?.wans.find((x) => x.interface === w.interface);
      if (JSON.stringify(old) !== JSON.stringify(w)) lines.push(`${w.interface}: via ${w.gateway}, priority ${w.priority}, weight ${w.weight}${w.enabled ? "" : " (disabled)"}`);
    }
    for (const o of have?.wans ?? []) if (!want.wans.some((w) => w.interface === o.interface)) lines.push(`${o.interface}: no longer a WAN`);
    if (JSON.stringify(have?.health) !== JSON.stringify(want.health)) lines.push("health check settings");
    return lines;
  },
  // A WAN named ghost0 plays one whose route the kernel refuses.
  refuse: (c) => (c.wans.some((w) => w.interface === "ghost0") ? "ip route: Device ghost0 does not exist" : null),
});

export const configureFakeWan = engine.configure;
export const getWanView = engine.view;
export const saveWan = engine.save;
export const planWan = engine.plan;
export const applyWan = engine.apply;
export const confirmWan = engine.confirm;
export const rollbackWan = engine.rollback;
export const discardWan = engine.discard;
/** The interfaces the monitor sees as working: every enabled WAN of what is applied. */
export const getWanStatus = () => (getWanView().current?.wans ?? []).filter((w) => w.enabled).map((w) => w.interface);
