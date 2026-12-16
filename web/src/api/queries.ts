import { queryOptions } from "@tanstack/react-query";
import { getJson, setCsrfToken } from "./client.ts";
import type {
  AdminState,
  AlertItem,
  AuditState,
  BackendCategory,
  BackupState,
  BandwidthState,
  DevicesState,
  DiagnosticsState,
  FirewallView,
  ChangesView,
  DhcpConfig,
  DhcpLease,
  NetworkConfig,
  PlanEntry,
  FleetState,
  GuestState,
  HostSummary,
  InterfaceView,
  Ipv6State,
  LanguageSettingsState,
  PluginsView,
  RoutesState,
  SoftwareState,
  SqmState,
  StartupState,
  SystemSettingsState,
  TerminalState,
  UsersView,
  WanConfig,
  Radio,
  WifiScan,
  WifiConfig,
  LogRange,
  LogResult,
  LogSource,
  LoginOptions,
  MetricPoint,
  Overview,
  PlatformInfo,
  ProcessList,
  Session,
} from "./types.ts";

export const sessionQuery = queryOptions({
  queryKey: ["session"],
  queryFn: async ({ signal }) => {
    const s = await getJson<Session>("/session", signal);
    setCsrfToken(s.csrf_token);
    return s;
  },
  retry: false,
  staleTime: Infinity,
});

export const loginOptionsQuery = queryOptions({
  queryKey: ["login-options"],
  queryFn: ({ signal }) => getJson<LoginOptions>("/login-options", signal),
  staleTime: Infinity,
});

export const hostQuery = queryOptions({
  queryKey: ["host"],
  queryFn: ({ signal }) => getJson<HostSummary>("/host", signal),
  refetchInterval: 5_000,
});

export const overviewQuery = queryOptions({
  queryKey: ["overview"],
  queryFn: ({ signal }) => getJson<Overview>("/overview", signal),
  refetchInterval: 5_000,
});

export const platformQuery = queryOptions({
  queryKey: ["platform"],
  queryFn: ({ signal }) => getJson<PlatformInfo>("/platform", signal),
  staleTime: Infinity,
});

export const backendsQuery = queryOptions({
  queryKey: ["backends"],
  queryFn: ({ signal }) => getJson<BackendCategory[]>("/backends", signal),
});

export const interfacesQuery = queryOptions({
  queryKey: ["interfaces"],
  queryFn: ({ signal }) => getJson<InterfaceView[]>("/interfaces", signal),
  refetchInterval: 5_000,
});

export interface LogFilter {
  source: LogSource;
  unit: string;
  level: string;
  range: LogRange;
  q: string;
}

export const logsQuery = (f: LogFilter, follow: boolean) =>
  queryOptions({
    queryKey: ["logs", f],
    queryFn: ({ signal }) => {
      const p = new URLSearchParams({ source: f.source, unit: f.unit, level: f.level, range: f.range, q: f.q });
      return getJson<LogResult>(`/logs?${p.toString()}`, signal);
    },
    refetchInterval: follow ? 2_000 : false,
    placeholderData: (prev) => prev,
  });

export const processesQuery = (paused: boolean) =>
  queryOptions({
    queryKey: ["processes"],
    queryFn: ({ signal }) => getJson<ProcessList>("/processes", signal),
    refetchInterval: paused ? false : 3_000,
  });

export const metricsHistoryQuery = (range: "1h" | "24h" | "7d") =>
  queryOptions({
    queryKey: ["metrics-history", range],
    queryFn: ({ signal }) => getJson<MetricPoint[]>(`/metrics/history?range=${range}`, signal),
    staleTime: 60_000,
  });

/** Polls faster while an apply waits for confirmation, so the countdown and an automatic rollback show up. */
export const firewallConfigQuery = queryOptions({
  queryKey: ["firewall"],
  queryFn: ({ signal }) => getJson<FirewallView>("/firewall/config", signal),
  refetchInterval: (q) => (q.state.data?.waiting ? 1_000 : 15_000),
});

/**
 * The apply engine's categories share one shape and polling (as the firewall's does): faster while an
 * apply waits for confirmation. A 503 means this machine's agent has no backend for the category.
 */
export type ChangesCategory = "network" | "dhcp" | "wifi" | "wan";

export const changesQuery = <C,>(category: ChangesCategory) =>
  queryOptions({
    queryKey: [category],
    queryFn: ({ signal }) => getJson<ChangesView<C>>(`/${category}/config`, signal),
    refetchInterval: (q) => (q.state.data?.waiting ? 1_000 : 15_000),
    retry: false,
  });

export const changesPlanQuery = (category: ChangesCategory) =>
  queryOptions({
    queryKey: [`${category}-plan`],
    queryFn: ({ signal }) => getJson<PlanEntry[]>(`/${category}/plan`, signal),
  });

export const networkConfigQuery = changesQuery<NetworkConfig>("network");
export const dhcpConfigQuery = changesQuery<DhcpConfig>("dhcp");
export const wanConfigQuery = changesQuery<WanConfig>("wan");

/** The uplinks the monitor currently sees as working. */
export const wanStatusQuery = queryOptions({
  queryKey: ["wan-status"],
  queryFn: ({ signal }) => getJson<string[]>("/wan/status", signal),
  refetchInterval: 5000,
});

export const wifiConfigQuery = changesQuery<WifiConfig>("wifi");

export const wifiRadiosQuery = queryOptions({
  queryKey: ["wifi-radios"],
  queryFn: ({ signal }) => getJson<Radio[]>("/wifi/radios", signal),
});

export const wifiNetworksQuery = (iface: string) =>
  queryOptions({
    queryKey: ["wifi-networks", iface],
    queryFn: ({ signal }) => getJson<WifiScan>(`/wifi/networks?interface=${encodeURIComponent(iface)}`, signal),
    retry: false,
    staleTime: 15_000,
  });

export const dhcpLeasesQuery = queryOptions({
  queryKey: ["dhcp-leases"],
  queryFn: ({ signal }) => getJson<DhcpLease[]>("/dhcp/leases", signal),
  refetchInterval: 10_000,
});

export const firewallPlanQuery = queryOptions({
  queryKey: ["firewall-plan"],
  queryFn: ({ signal }) => getJson<PlanEntry[]>("/firewall/plan", signal),
  enabled: false,
  gcTime: 0,
});

export const bandwidthQuery = (range: BandwidthState["range"], wan: string) =>
  queryOptions({
    queryKey: ["bandwidth", range, wan],
    queryFn: ({ signal }) => getJson<BandwidthState>(`/bandwidth?range=${range}&wan=${encodeURIComponent(wan)}`, signal),
  });

export const routesQuery = queryOptions({
  queryKey: ["routes"],
  queryFn: ({ signal }) => getJson<RoutesState>("/routes", signal),
});

export const devicesQuery = queryOptions({
  queryKey: ["devices"],
  queryFn: ({ signal }) => getJson<DevicesState>("/devices", signal),
});

export const guestQuery = queryOptions({
  queryKey: ["guest"],
  queryFn: ({ signal }) => getJson<GuestState>("/guest", signal),
});

export const ipv6Query = queryOptions({
  queryKey: ["ipv6"],
  queryFn: ({ signal }) => getJson<Ipv6State>("/ipv6", signal),
});

export const sqmQuery = queryOptions({
  queryKey: ["sqm"],
  queryFn: ({ signal }) => getJson<SqmState>("/sqm", signal),
});

export const diagnosticsQuery = queryOptions({
  queryKey: ["diagnostics"],
  queryFn: ({ signal }) => getJson<DiagnosticsState>("/diagnostics", signal),
});

export const alertsQuery = queryOptions({
  queryKey: ["alerts"],
  queryFn: ({ signal }) => getJson<AlertItem[]>("/alerts", signal),
});

export const systemSettingsQuery = queryOptions({
  queryKey: ["system-settings"],
  queryFn: ({ signal }) => getJson<SystemSettingsState>("/system/settings", signal),
});

export const adminQuery = queryOptions({
  queryKey: ["admin"],
  queryFn: ({ signal }) => getJson<AdminState>("/system/admin", signal),
});

export const languageSettingsQuery = queryOptions({
  queryKey: ["language-settings"],
  queryFn: ({ signal }) => getJson<LanguageSettingsState>("/system/language", signal),
});

export const startupQuery = queryOptions({
  queryKey: ["startup"],
  queryFn: ({ signal }) => getJson<StartupState>("/system/startup", signal),
});

export const terminalQuery = queryOptions({
  queryKey: ["terminal"],
  queryFn: ({ signal }) => getJson<TerminalState>("/system/terminal", signal),
});

export const softwareQuery = queryOptions({
  queryKey: ["software"],
  queryFn: ({ signal }) => getJson<SoftwareState>("/system/software", signal),
});

export const backupQuery = queryOptions({
  queryKey: ["backup"],
  queryFn: ({ signal }) => getJson<BackupState>("/system/backup", signal),
});

export const fleetQuery = queryOptions({
  queryKey: ["fleet"],
  queryFn: ({ signal }) => getJson<FleetState>("/fleet", signal),
});

export const usersQuery = queryOptions({
  queryKey: ["users"],
  queryFn: ({ signal }) => getJson<UsersView>("/users", signal),
});

export const pluginsQuery = queryOptions({
  queryKey: ["plugins"],
  queryFn: ({ signal }) => getJson<PluginsView>("/plugins", signal),
});

export const auditQuery = queryOptions({
  queryKey: ["audit"],
  queryFn: ({ signal }) => getJson<AuditState>("/audit", signal),
});
