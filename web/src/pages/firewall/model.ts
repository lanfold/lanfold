import type { FirewallConfig, FwPortRange, FwRule, FwZone, InterfaceView } from "@/api/types.ts";

/** `"22, 80, 8000-8100"` to ranges. Empty text is no ports; anything malformed is `null`. */
export function parsePorts(text: string): FwPortRange[] | null {
  const out: FwPortRange[] = [];
  for (const raw of text.split(",")) {
    const part = raw.trim();
    if (part === "") continue;
    const m = /^(\d{1,5})(?:\s*-\s*(\d{1,5}))?$/.exec(part);
    if (!m) return null;
    const from = Number(m[1]);
    const to = m[2] === undefined ? from : Number(m[2]);
    if (from < 1 || to > 65535 || to < from) return null;
    out.push({ from, to });
  }
  return out;
}

export function formatPorts(ports: readonly FwPortRange[] | undefined): string {
  return (ports ?? []).map((p) => (p.from === p.to ? String(p.from) : `${p.from}-${p.to}`)).join(", ");
}

/**
 * Short random id for a new zone, rule or forward. `crypto.randomUUID` is left
 * out on purpose: browsers only offer it on secure origins (https or localhost),
 * and this panel is usually opened over plain http on a LAN address.
 */
export function newId(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return `${prefix}-${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** Compact "10.0.0.0/24" / "fd00::/8" / bare address check; the server parses it for real. */
export function looksLikeAddress(text: string): boolean {
  return /^[0-9a-fA-F:.]+(\/\d{1,3})?$/.test(text.trim()) && /[.:]/.test(text);
}

/**
 * A starting point for a machine that has no firewall configured, from what it
 * runs. It deliberately keeps SSH and this panel reachable from the WAN zone:
 * the machine is often managed over the very interface that is its uplink, and
 * a default that locked the user out would be a bad first impression (the
 * confirmation window is the safety net, not the plan).
 */
export function defaultConfig(interfaces: readonly InterfaceView[], panelPort: number): FirewallConfig {
  const names = (zone: InterfaceView["zone"]) => interfaces.filter((i) => i.zone === zone).map((i) => i.name);
  const lan: FwZone = {
    id: newId("z"),
    name: "lan",
    interfaces: names("lan"),
    input: "accept",
    output: "accept",
    forward: "accept",
    forwardings: ["wan"],
    masquerade: false,
    mss_clamp: false,
  };
  const wan: FwZone = {
    id: newId("z"),
    name: "wan",
    interfaces: names("wan"),
    input: "reject",
    output: "accept",
    forward: "reject",
    forwardings: [],
    masquerade: true,
    mss_clamp: true,
  };
  const wanRule = (name: string, rule: Partial<FwRule>): FwRule => ({
    id: newId("r"),
    name,
    enabled: true,
    action: "accept",
    src_zone: "wan",
    ...rule,
  });
  const keep = (name: string, port: number) => wanRule(name, { proto: "tcp", dst_ports: [{ from: port, to: port }] });
  return {
    defaults: { syn_flood: true, drop_invalid: true, input: "reject", output: "accept", forward: "reject" },
    zones: [lan, wan],
    rules: [
      keep("Allow-SSH", 22),
      keep("Allow-Panel", panelPort),
      // What a WAN link needs to keep working even though everything else from it is refused:
      // DHCP lease renewals, and IPv6's neighbour discovery and router advertisements (ICMPv6)
      // plus the DHCPv6 client. Without these an IPv6 uplink stops after its neighbour cache expires.
      wanRule("Allow-DHCP-Renew", { proto: "udp", family: "v4", dst_ports: [{ from: 68, to: 68 }] }),
      wanRule("Allow-DHCPv6", { proto: "udp", family: "v6", src: "fe80::/10", dst_ports: [{ from: 546, to: 546 }] }),
      wanRule("Allow-ICMPv6", { proto: "icmp", family: "v6" }),
    ],
    port_forwards: [],
    nat: [],
    custom: "",
  };
}

/** Key-order independent JSON, so two configs with the same content compare equal. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v !== null && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v);
}

export function sameConfig(a: FirewallConfig | null, b: FirewallConfig | null): boolean {
  return a === b || (a !== null && b !== null && stable(a) === stable(b));
}

/** Zone names other than `name`: what a zone can forward to. */
export function otherZones(zones: readonly FwZone[], name: string): string[] {
  return zones.map((z) => z.name).filter((n) => n !== name);
}

const ZONE_NAME = /^[a-z][a-z0-9_-]{0,15}$/;

/** Names go into nftables comments: printable ASCII without quotes or backslashes. */
export function isLabel(text: string): boolean {
  return /^[\x20-\x7e]{1,64}$/.test(text) && !/["\\]/.test(text);
}

/** Renames a zone and every reference to it. */
export function renameZone(cfg: FirewallConfig, from: string, to: string): FirewallConfig {
  const swap = (n: string) => (n === from ? to : n);
  return {
    ...cfg,
    zones: cfg.zones.map((z) => ({ ...z, name: swap(z.name), forwardings: z.forwardings.map(swap) })),
    rules: cfg.rules.map(({ src_zone, dst_zone, ...rest }) => ({
      ...rest,
      ...(src_zone !== undefined ? { src_zone: swap(src_zone) } : {}),
      ...(dst_zone !== undefined ? { dst_zone: swap(dst_zone) } : {}),
    })),
    port_forwards: cfg.port_forwards.map((p) => ({ ...p, from_zone: swap(p.from_zone) })),
    nat: cfg.nat.map((n) => ({ ...n, out_zone: swap(n.out_zone) })),
  };
}

/** Removes a zone, and whatever only made sense with it: forwardings to it and rules, forwards and NAT that name it. */
export function removeZone(cfg: FirewallConfig, name: string): FirewallConfig {
  return {
    ...cfg,
    zones: cfg.zones.filter((z) => z.name !== name).map((z) => ({ ...z, forwardings: z.forwardings.filter((f) => f !== name) })),
    rules: cfg.rules.filter((r) => r.src_zone !== name && r.dst_zone !== name),
    port_forwards: cfg.port_forwards.filter((p) => p.from_zone !== name),
    nat: cfg.nat.filter((n) => n.out_zone !== name),
  };
}

/** What the server would refuse about the zones, found before a round trip. Values are i18n keys. */
export type Problem = "firewall.problem.zone_name" | "firewall.problem.zone_twice" | "firewall.problem.interface_twice";

export function problems(cfg: FirewallConfig): Problem[] {
  const out = new Set<Problem>();
  const names = new Set<string>();
  const seen = new Set<string>();
  for (const z of cfg.zones) {
    if (!ZONE_NAME.test(z.name)) out.add("firewall.problem.zone_name");
    if (names.has(z.name)) out.add("firewall.problem.zone_twice");
    names.add(z.name);
    for (const i of z.interfaces) {
      if (seen.has(i)) out.add("firewall.problem.interface_twice");
      seen.add(i);
    }
  }
  return [...out];
}
