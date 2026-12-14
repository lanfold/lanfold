import type { FirewallConfig, InterfaceView } from "@/api/types.ts";
import { describe, expect, it } from "vitest";
import { defaultConfig, formatPorts, isLabel, looksLikeAddress, newId, otherZones, parsePorts, problems, removeZone, renameZone, sameConfig } from "./model.ts";

describe("ports", () => {
  it("parses singles, lists and ranges", () => {
    expect(parsePorts("22")).toEqual([{ from: 22, to: 22 }]);
    expect(parsePorts("22, 80 ,8000-8100")).toEqual([
      { from: 22, to: 22 },
      { from: 80, to: 80 },
      { from: 8000, to: 8100 },
    ]);
    expect(parsePorts("")).toEqual([]);
    expect(parsePorts(" , ")).toEqual([]);
  });

  it("refuses what the server would refuse", () => {
    for (const bad of ["0", "65536", "90-80", "a", "22;80", "22-", "-22", "1 2", "22,,x"]) {
      expect(parsePorts(bad), bad).toBeNull();
    }
  });

  it("round-trips", () => {
    for (const t of ["22", "22, 80, 8000-8100", ""]) expect(formatPorts(parsePorts(t) ?? [])).toBe(t);
    expect(formatPorts(undefined)).toBe("");
  });
});

describe("addresses", () => {
  it("accepts networks and hosts, refuses words", () => {
    for (const ok of ["10.0.0.0/24", "10.0.0.5", "fd00::/8", "::1"]) expect(looksLikeAddress(ok), ok).toBe(true);
    for (const bad of ["", "lan", "10", "drop; flush", "10.0.0.0/24 x"]) expect(looksLikeAddress(bad), bad).toBe(false);
  });
});

const iface = (name: string, zone: InterfaceView["zone"]): InterfaceView => ({
  name,
  zone,
  device: name,
  protocol: "dhcp",
  managed_by: null,
  health: "ok",
  uptime_s: null,
  mac: null,
  rx_b: 0,
  tx_b: 0,
  ipv4: [],
  ipv6: [],
});

describe("defaultConfig", () => {
  const cfg = defaultConfig([iface("eth0", "wan"), iface("eth1", "lan"), iface("docker0", "docker"), iface("tailscale0", "vpn")], 8080);

  it("puts interfaces in their zones and leaves Docker's bridge and VPNs out", () => {
    expect(cfg.zones.find((z) => z.name === "wan")?.interfaces).toEqual(["eth0"]);
    expect(cfg.zones.find((z) => z.name === "lan")?.interfaces).toEqual(["eth1"]);
    expect(cfg.zones.flatMap((z) => z.interfaces)).not.toContain("docker0");
  });

  it("keeps SSH and the panel reachable from the WAN so the user is not locked out", () => {
    const allowed = cfg.rules.filter((r) => r.enabled && r.action === "accept" && r.src_zone === "wan");
    const ports = allowed.flatMap((r) => r.dst_ports ?? []).map((p) => p.from);
    expect(ports).toEqual(expect.arrayContaining([22, 8080]));
  });

  it("keeps a WAN link alive: DHCP renewals, DHCPv6 and the ICMPv6 that IPv6 neighbour discovery needs", () => {
    const rule = (name: string) => cfg.rules.find((r) => r.name === name);
    expect(rule("Allow-DHCP-Renew")).toMatchObject({ src_zone: "wan", proto: "udp", family: "v4", action: "accept", enabled: true });
    expect(rule("Allow-DHCP-Renew")?.dst_ports).toEqual([{ from: 68, to: 68 }]);
    expect(rule("Allow-DHCPv6")).toMatchObject({ src_zone: "wan", proto: "udp", family: "v6", src: "fe80::/10", action: "accept" });
    expect(rule("Allow-DHCPv6")?.dst_ports).toEqual([{ from: 546, to: 546 }]);
    expect(rule("Allow-ICMPv6")).toMatchObject({ src_zone: "wan", proto: "icmp", family: "v6", action: "accept" });
    // None of them is a hole in the router itself: they only ever apply to traffic to this machine.
    expect(cfg.rules.every((r) => r.dst_zone === undefined)).toBe(true);
  });

  it("is internally consistent", () => {
    const names = cfg.zones.map((z) => z.name);
    expect(new Set(names).size).toBe(names.length);
    for (const z of cfg.zones) for (const f of z.forwardings) expect(names).toContain(f);
    expect(new Set(cfg.rules.map((r) => r.id)).size).toBe(cfg.rules.length);
  });
});

describe("sameConfig", () => {
  const a: FirewallConfig = {
    defaults: { syn_flood: true, drop_invalid: true, input: "reject", output: "accept", forward: "reject" },
    zones: [],
    rules: [],
    port_forwards: [],
    nat: [],
    custom: "",
  };

  it("ignores key order and undefined members", () => {
    const b = JSON.parse(JSON.stringify({ custom: "", nat: [], port_forwards: [], rules: [], zones: [], defaults: { forward: "reject", output: "accept", input: "reject", drop_invalid: true, syn_flood: true } })) as FirewallConfig;
    expect(sameConfig(a, b)).toBe(true);
    // JSON from the server never has undefined members, but edited objects can: they must not count as a difference.
    const withUndefined = { ...a, rules: [{ id: "r", name: "x", enabled: true, action: "accept", family: undefined }] } as unknown as FirewallConfig;
    const without = { ...a, rules: [{ id: "r", name: "x", enabled: true, action: "accept" }] } as FirewallConfig;
    expect(sameConfig(a, without)).toBe(false);
    expect(sameConfig(withUndefined, without)).toBe(true);
  });

  it("tells different configs apart and handles null", () => {
    expect(sameConfig(a, { ...a, custom: "x" })).toBe(false);
    expect(sameConfig(null, null)).toBe(true);
    expect(sameConfig(a, null)).toBe(false);
  });

  it("lists the other zones", () => {
    expect(otherZones([{ id: "1", name: "lan" }, { id: "2", name: "wan" }] as never, "lan")).toEqual(["wan"]);
  });
});

describe("zone edits", () => {
  const base = defaultConfig([], 8080);
  const zone = (cfg: FirewallConfig, i: number) => {
    const z = cfg.zones[i];
    if (!z) throw new Error(`no zone ${i}`);
    return z;
  };
  const withRefs: FirewallConfig = {
    ...base,
    port_forwards: [{ id: "p", name: "web", enabled: true, proto: "tcp", from_zone: "wan", ext_ports: { from: 80, to: 80 }, to_addr: "10.0.0.2", to_port: 80 }],
    nat: [{ id: "n", name: "masq", enabled: true, out_zone: "wan", action: "masquerade" }],
    rules: [...base.rules, { id: "x", name: "lan to wan", enabled: true, action: "drop", src_zone: "lan", dst_zone: "wan" }],
  };

  it("renaming updates every reference", () => {
    const r = renameZone(withRefs, "wan", "uplink");
    expect(r.zones.map((z) => z.name)).toEqual(["lan", "uplink"]);
    expect(r.zones[0]?.forwardings).toEqual(["uplink"]);
    expect(r.rules.every((x) => x.src_zone !== "wan" && x.dst_zone !== "wan")).toBe(true);
    expect(r.rules.find((x) => x.id === "x")).toMatchObject({ src_zone: "lan", dst_zone: "uplink" });
    expect(r.port_forwards[0]?.from_zone).toBe("uplink");
    expect(r.nat[0]?.out_zone).toBe("uplink");
    expect(problems(r)).toEqual([]);
  });

  it("removing a zone leaves nothing pointing at it", () => {
    const r = removeZone(withRefs, "wan");
    expect(r.zones.map((z) => z.name)).toEqual(["lan"]);
    expect(r.zones[0]?.forwardings).toEqual([]);
    expect(r.rules.some((x) => x.src_zone === "wan" || x.dst_zone === "wan")).toBe(false);
    expect(r.port_forwards).toEqual([]);
    expect(r.nat).toEqual([]);
  });

  it("finds what the server would refuse", () => {
    expect(problems(base)).toEqual([]);
    expect(problems({ ...base, zones: [{ ...zone(base, 0), name: "LAN" }, zone(base, 1)] })).toContain("firewall.problem.zone_name");
    expect(problems({ ...base, zones: [zone(base, 0), { ...zone(base, 1), name: "lan" }] })).toContain("firewall.problem.zone_twice");
    expect(problems({ ...base, zones: [{ ...zone(base, 0), interfaces: ["eth0"] }, { ...zone(base, 1), interfaces: ["eth0"] }] })).toContain("firewall.problem.interface_twice");
  });

  it("labels are printable without quotes or backslashes", () => {
    expect(isLabel("Allow-SSH from LAN")).toBe(true);
    for (const bad of ["", 'a"b', "a\\b", "tab\t", "é"]) expect(isLabel(bad), bad).toBe(false);
  });
});

describe("newId", () => {
  it("works where crypto.randomUUID does not exist (plain http on a LAN address)", () => {
    const original = crypto.randomUUID;
    Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true });
    try {
      const ids = new Set(Array.from({ length: 200 }, () => newId("r")));
      expect(ids.size).toBe(200);
      for (const id of ids) expect(id).toMatch(/^r-[0-9a-f]{8}$/);
      // And the default configuration, which is what crashed the page.
      expect(() => defaultConfig([], 8080)).not.toThrow();
    } finally {
      Object.defineProperty(crypto, "randomUUID", { value: original, configurable: true });
    }
  });
});
