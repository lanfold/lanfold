import {
  ArrowDownUp,
  Bell,
  Boxes,
  Cable,
  Cpu,
  Gauge,
  Globe,
  HardDrive,
  KeyRound,
  Languages,
  Layers,
  LayoutDashboard,
  ListChecks,
  MonitorSmartphone,
  Network,
  Package,
  Plug,
  Puzzle,
  Route,
  ScrollText,
  Server,
  Settings,
  Shield,
  SquareTerminal,
  Stethoscope,
  Split,
  Users,
  Waypoints,
  Wifi,
  ChartLine,
  FileClock,
  type LucideIcon,
} from "lucide-react";
import type { MessageKey } from "./i18n/index.tsx";

export type NavGroup = "fleet" | "status" | "network" | "services" | "plugins" | "system";

export interface NavItem {
  id: string;
  path: `/${string}`;
  label: MessageKey;
  icon: LucideIcon;
  group: NavGroup;
  /** Canvas page in design/canvas, for pages not built yet. */
  design: string;
  milestone: "M2" | "M3" | "M4" | "M5";
  /** Reachable (phone tab bar, palette) but not listed in the sidebar. */
  hidden?: true;
}

// Order and grouping follow design/canvas/Sidebar.dc.html.
export const NAV: readonly NavItem[] = [
  { id: "fleet", path: "/fleet", label: "nav.fleet", icon: Server, group: "fleet", design: "Fleet", milestone: "M5" },

  { id: "overview", path: "/overview", label: "nav.overview", icon: LayoutDashboard, group: "status", design: "Main", milestone: "M2" },
  { id: "graphs", path: "/graphs", label: "nav.graphs", icon: ChartLine, group: "status", design: "Graphs", milestone: "M2" },
  { id: "bandwidth", path: "/bandwidth", label: "nav.bandwidth", icon: ArrowDownUp, group: "status", design: "Bandwidth", milestone: "M4" },
  { id: "routes", path: "/routes", label: "nav.routes", icon: Route, group: "status", design: "Routes", milestone: "M4" },
  { id: "logs", path: "/logs", label: "nav.logs", icon: ScrollText, group: "status", design: "Logs", milestone: "M2" },
  { id: "processes", path: "/processes", label: "nav.processes", icon: Cpu, group: "status", design: "Processes", milestone: "M2" },

  { id: "interfaces", path: "/interfaces", label: "nav.interfaces", icon: Cable, group: "network", design: "Interfaces", milestone: "M2" },
  { id: "wan", path: "/wan", label: "nav.wan", icon: Split, group: "network", design: "Wan", milestone: "M4" },
  { id: "devices", path: "/devices", label: "nav.devices", icon: MonitorSmartphone, group: "network", design: "Devices", milestone: "M4" },
  { id: "wifi", path: "/wifi", label: "nav.wifi", icon: Wifi, group: "network", design: "Wifi", milestone: "M4" },
  { id: "guest", path: "/guest", label: "nav.guest", icon: Layers, group: "network", design: "Guest", milestone: "M4" },
  { id: "lan", path: "/lan", label: "nav.lan", icon: Network, group: "network", design: "Lan", milestone: "M3" },
  { id: "ipv6", path: "/ipv6", label: "nav.ipv6", icon: Globe, group: "network", design: "Ipv6", milestone: "M4" },
  { id: "firewall", path: "/firewall", label: "nav.firewall", icon: Shield, group: "network", design: "Firewall", milestone: "M3" },
  { id: "sqm", path: "/sqm", label: "nav.sqm", icon: Gauge, group: "network", design: "Sqm", milestone: "M4" },
  { id: "diagnostics", path: "/diagnostics", label: "nav.diagnostics", icon: Stethoscope, group: "network", design: "Diagnostics", milestone: "M4" },

  { id: "tailscale", path: "/tailscale", label: "nav.tailscale", icon: Waypoints, group: "services", design: "Tailscale", milestone: "M4" },
  { id: "containers", path: "/containers", label: "nav.containers", icon: Boxes, group: "services", design: "Containers", milestone: "M4" },

  { id: "alerts", path: "/alerts", label: "nav.alerts", icon: Bell, group: "status", design: "MAlerts", milestone: "M4", hidden: true },

  // Plugin pages are listed only when installed (brief §9); none exist yet.

  { id: "settings", path: "/system/settings", label: "nav.settings", icon: Settings, group: "system", design: "Settings", milestone: "M4" },
  { id: "backends", path: "/system/backends", label: "nav.backends", icon: Puzzle, group: "system", design: "Backends", milestone: "M2" },
  { id: "admin", path: "/system/admin", label: "nav.admin", icon: KeyRound, group: "system", design: "Admin", milestone: "M4" },
  { id: "users", path: "/system/users", label: "nav.users", icon: Users, group: "system", design: "Users", milestone: "M5" },
  { id: "language", path: "/system/language", label: "nav.language", icon: Languages, group: "system", design: "Language", milestone: "M4" },
  { id: "plugins", path: "/system/plugins", label: "nav.plugins", icon: Plug, group: "system", design: "Plugins", milestone: "M5" },
  { id: "startup", path: "/system/startup", label: "nav.startup", icon: ListChecks, group: "system", design: "System", milestone: "M4" },
  { id: "terminal", path: "/system/terminal", label: "nav.terminal", icon: SquareTerminal, group: "system", design: "Terminal", milestone: "M4" },
  { id: "software", path: "/system/software", label: "nav.software", icon: Package, group: "system", design: "Software", milestone: "M4" },
  { id: "audit", path: "/system/audit", label: "nav.audit", icon: FileClock, group: "system", design: "Audit", milestone: "M5" },
  { id: "backup", path: "/system/backup", label: "nav.backup", icon: HardDrive, group: "system", design: "Backup", milestone: "M4" },
];

export const NAV_GROUPS: readonly { id: NavGroup; label: MessageKey }[] = [
  { id: "fleet", label: "nav.group.fleet" },
  { id: "status", label: "nav.group.status" },
  { id: "network", label: "nav.group.network" },
  { id: "services", label: "nav.group.services" },
  { id: "plugins", label: "nav.group.plugins" },
  { id: "system", label: "nav.group.system" },
];

