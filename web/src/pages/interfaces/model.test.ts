import type { InterfaceView } from "@/api/types.ts";
import { describe, expect, it } from "vitest";
import { canSave, carriesPanel, words } from "./model.ts";

const iface = (ipv4: string[], ipv6: string[] = []) => ({ ipv4, ipv6 }) as InterfaceView;

describe("interface addressing form", () => {
  it("splits lists on lines, commas and spaces", () => {
    expect(words("10.0.0.1/24\n10.0.1.1/24, 10.0.2.1/24  ")).toEqual(["10.0.0.1/24", "10.0.1.1/24", "10.0.2.1/24"]);
    expect(words("  \n ")).toEqual([]);
  });

  it("needs DHCP or an address before it can be saved", () => {
    expect(canSave(false, "")).toBe(false);
    expect(canSave(false, " \n")).toBe(false);
    expect(canSave(true, "")).toBe(true);
    expect(canSave(false, "10.0.0.1/24")).toBe(true);
  });

  it("recognises the interface the panel is reached through", () => {
    const eth = iface(["192.168.137.44/24"], ["fe80::1/64"]);
    expect(carriesPanel(eth, "192.168.137.44")).toBe(true);
    expect(carriesPanel(eth, "[fe80::1]")).toBe(true);
    expect(carriesPanel(eth, "192.168.137.45")).toBe(false);
    expect(carriesPanel(eth, "gw-pi")).toBe(false);
    expect(carriesPanel(iface([]), "192.168.137.44")).toBe(false);
  });
});
