// Dev-only stand-in for /api/v1/plugins: one plugin that runs, one that failed to load.
// The page schema and texts of captive-portal are a snapshot of what the real plugin sends
// (`plugin.ui`, `plugin.i18n`), saved in captive-portal.json.

import type { PluginsView } from "../src/api/types.ts";
import snapshot from "./captive-portal.json" with { type: "json" };

export const getPlugins = (): PluginsView => ({
  plugins: [
    {
      id: "captive-portal",
      name: "Captive portal auto-login",
      version: "0.1.0",
      publisher: "lanfold",
      state: "running",
      permissions: { net_egress: ["connectivitycheck.gstatic.com"], read: [], write: [], notify: false, storage: "own" },
      menu: { group: "plugins", label_key: "captive.menu", icon: "wifi" },
    },
    {
      id: "speedtest",
      name: "Scheduled speedtest",
      version: "1.0.3",
      publisher: "community",
      state: "stopped",
      permissions: { net_egress: ["*.ookla.com"], read: ["wan.status"], write: [], notify: true, storage: "own" },
      menu: null,
    },
  ],
  problems: ["broken: manifest.toml: TOML parse error at line 1"],
  dir: "/usr/lib/lanfold/plugins",
});

type Obj = Record<string, unknown>;
const initial = (): Obj => ({
  enabled: true,
  check_url: "http://connectivitycheck.gstatic.com/generate_204",
  interval_s: 30,
  profiles: [
    {
      name: "dorm",
      match_host: "portal",
      steps: [{ method: "POST", path: "/login?{query}", form: [{ name: "user", value: "u", secret: false }, { name: "pass", value: "hunter22x", secret: true }] }],
    },
  ],
});
let config = initial();
let logins = 0;

const redacted = (c: Obj): Obj => {
  const next = structuredClone(c) as { profiles: { steps: { form: Obj[] }[] }[] };
  for (const f of next.profiles.flatMap((p) => p.steps.flatMap((s) => s.form))) {
    f["value_set"] = f["secret"] === true && f["value"] !== "";
    if (f["secret"] === true) f["value"] = "";
  }
  return next as unknown as Obj;
};

/** The captive-portal plugin's methods, as the real one answers them. Throws a string for an error. */
export function callPlugin(id: string, method: string, params: unknown): unknown {
  if (id !== "captive-portal") throw `no running plugin "${id}"`;
  switch (method) {
    case "plugin.ui":
      return snapshot.ui;
    case "plugin.i18n":
      return (snapshot.i18n as Record<string, unknown>)[(params as { lang?: string } | null)?.lang ?? "en"] ?? snapshot.i18n.en;
    case "status":
      return { state: config["enabled"] === true ? (logins > 0 ? "logged_in" : "online") : "disabled", detail: logins > 0 ? "dorm" : "", checked_at: logins > 0 ? 1_765_900_000 : 0, last_login_at: logins > 0 ? 1_765_900_000 : 0, logins };
    case "config.get":
      return redacted(config);
    case "config.set": {
      const next = structuredClone(params) as { interval_s?: number; profiles?: { steps: { form: Obj[] }[] }[] };
      if (typeof next.interval_s !== "number" || next.interval_s < 5 || next.interval_s > 3600) throw "interval_s must be 5 to 3600";
      const old = config as { profiles: { steps: { form: Obj[] }[] }[] };
      for (const f of (next.profiles ?? []).flatMap((p) => p.steps.flatMap((s) => s.form))) {
        delete f["value_set"];
        if (f["secret"] === true && f["value"] === "") f["value"] = old.profiles.flatMap((p) => p.steps.flatMap((s) => s.form)).find((o) => o["name"] === f["name"])?.["value"] ?? "";
      }
      config = next as Obj;
      return { ok: true };
    }
    case "login.now":
      logins += 1;
      return { state: "logged_in", logins };
    default:
      throw `no method "${method}"`;
  }
}

export const resetFakePlugins = () => {
  config = initial();
  logins = 0;
};
