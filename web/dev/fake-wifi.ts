// Dev-only stand-in for /api/v1/wifi/*: the hostapd category on the shared fake engine.

import type { AccessPoint, Radio, WifiConfig } from "../src/api/types.ts";
import { createFakeEngine } from "./fake-engine.ts";

const CHANNELS_5G = [36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144, 149, 153, 157, 161, 165, 169, 173, 177];

export const RADIOS: Radio[] = [
  { interface: "wlan0", phy: "phy0", mac: "dc:a6:32:00:00:01", mode: "AP", supports_ap: true, bands: ["2g"] },
  { interface: "wlan1", phy: "phy1", mac: "f4:28:53:00:00:02", mode: "managed", supports_ap: true, bands: ["2g", "5g"] },
  { interface: "wlan2", phy: "phy2", mac: "f4:28:53:00:00:03", mode: "managed", supports_ap: false, bands: ["2g"] },
];

const sample = (): WifiConfig => ({
  aps: [{ interface: "wlan0", ssid: "home", security: "wpa2", passphrase: "correct horse", band: "2g", channel: 6, country: "TH", hidden: false, isolate_clients: false }],
});

function check(ap: AccessPoint): string | null {
  const n = ap.interface;
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,14}$/.test(n)) return `${JSON.stringify(n)} is not an interface name`;
  if (new TextEncoder().encode(ap.ssid).length < 1 || new TextEncoder().encode(ap.ssid).length > 32) return `${n}: the SSID must be 1 to 32 bytes`;
  if (ap.security !== "open") {
    if (ap.passphrase === undefined) return `${n}: a secured network needs a passphrase`;
    if (!/^[\x20-\x7e]{8,63}$/.test(ap.passphrase)) return `${n}: the passphrase must be 8 to 63 printable ASCII characters`;
  } else if (ap.passphrase !== undefined) return `${n}: an open network has no passphrase`;
  const ok = ap.band === "2g" ? ap.channel >= 1 && ap.channel <= 13 : CHANNELS_5G.includes(ap.channel);
  if (!ok) return `${n}: channel ${ap.channel} is not a channel of that band`;
  if (!/^[A-Z]{2}$/.test(ap.country)) return `${n}: the country must be two capital letters, like TH`;
  return null;
}

const engine = createFakeEngine<WifiConfig>({
  category: "wifi",
  backend: "hostapd",
  sample,
  validate: (c) => {
    const cfg = c as Partial<WifiConfig> | null;
    if (!cfg || !Array.isArray(cfg.aps)) return "not a Wi-Fi configuration";
    const seen = new Set<string>();
    for (const ap of cfg.aps) {
      if (seen.has(ap.interface)) return `interface ${ap.interface} has two access points`;
      seen.add(ap.interface);
      const p = check(ap);
      if (p) return p;
    }
    return null;
  },
  describe: (have, want) => {
    const lines: string[] = [];
    const text = (a: AccessPoint) => `${a.interface}: access point ${JSON.stringify(a.ssid)}, ${a.band === "2g" ? "2.4 GHz" : "5 GHz"} channel ${a.channel}, ${a.security === "open" ? "open" : a.security.toUpperCase().replace("_", "/")}`;
    for (const a of want.aps) {
      const h = have?.aps.find((x) => x.interface === a.interface);
      if (!h) lines.push(text(a));
      else if (JSON.stringify(h) !== JSON.stringify(a)) lines.push(`${text(a)} (changed)`);
    }
    for (const h of have?.aps ?? []) if (!want.aps.some((a) => a.interface === h.interface)) lines.push(`${h.interface}: stop the access point ${JSON.stringify(h.ssid)}`);
    return lines;
  },
  // An interface named ghost0 plays a radio hostapd cannot take.
  refuse: (c) => (c.aps.some((a) => a.interface === "ghost0") ? "lanfold-hostapd@ghost0.service is not running after the restart" : null),
  keepSecrets: (next, previous) => {
    for (const ap of next.aps) {
      delete (ap as { passphrase_set?: boolean }).passphrase_set;
      if (ap.security === "open") delete ap.passphrase;
      else if (!ap.passphrase) {
        const old = previous?.aps.find((x) => x.interface === ap.interface)?.passphrase;
        if (old) ap.passphrase = old;
        else delete ap.passphrase;
      }
    }
  },
  redact: (c) => {
    for (const ap of c.aps) {
      if (ap.passphrase !== undefined) {
        delete ap.passphrase;
        ap.passphrase_set = true;
      }
    }
    return c;
  },
});

export const configureFakeWifi = engine.configure;
export const getWifiView = engine.view;
export const saveWifi = engine.save;
export const planWifi = engine.plan;
export const applyWifi = engine.apply;
export const confirmWifi = engine.confirm;
export const rollbackWifi = engine.rollback;
export const discardWifi = engine.discard;
export const getWifiRadios = () => RADIOS;
