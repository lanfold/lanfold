import type { InterfaceView } from "@/api/types.ts";

/** One entry per line, or separated by commas or spaces. */
export const words = (text: string): string[] => text.split(/[\s,]+/).filter(Boolean);

/** The server refuses an interface with neither DHCP nor an address; say so before asking it. */
export const canSave = (dhcp: boolean, addresses: string): boolean => dhcp || words(addresses).length > 0;

/**
 * Whether this page was loaded through one of the interface's own addresses, so that
 * a wrong change here would cut the connection to the panel.
 */
export const carriesPanel = (iface: InterfaceView, host: string): boolean =>
  [...iface.ipv4, ...iface.ipv6].some((a) => a.split("/")[0] === host.replace(/^\[|\]$/g, ""));
