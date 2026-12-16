import { ApiFailure, setUnauthenticatedHandler } from "@/api/client.ts";
import { hostQuery, sessionQuery } from "@/api/queries.ts";
import { AppSidebar } from "@/components/AppSidebar.tsx";
import { BackendOffline } from "@/components/BackendOffline.tsx";
import { BottomNav } from "@/components/BottomNav.tsx";
import { CommandPalette } from "@/components/CommandPalette.tsx";
import { Topbar } from "@/components/Topbar.tsx";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar.tsx";
import { Toaster } from "@/components/ui/sonner.tsx";
import { TooltipProvider } from "@/components/ui/tooltip.tsx";
import { queryClient } from "@/lib/query-client.ts";
import { useTheme } from "@/lib/theme.ts";
import { NAV, type NavItem } from "@/nav.ts";
import { LoginPage } from "@/pages/Login.tsx";
import { NotBuiltPage } from "@/pages/NotBuilt.tsx";
import { useQuery } from "@tanstack/react-query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  redirect,
  useRouterState,
  type RouteComponent,
} from "@tanstack/react-router";
import { useState, type CSSProperties } from "react";

/** Network failure or 5xx: the panel itself is unreachable (4xx are page-level errors). */
function isUnreachable(err: unknown): boolean {
  return !(err instanceof ApiFailure) || err.status >= 500;
}

function Shell() {
  const [theme, toggleTheme] = useTheme();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const host = useQuery(hostQuery);
  const current = NAV.find((i) => i.path === pathname);
  const offline = host.isError && isUnreachable(host.error);

  return (
    <TooltipProvider>
      <SidebarProvider style={{ "--sidebar-width": "240px" } as CSSProperties}>
        <AppSidebar />
        <SidebarInset className="min-w-0 pb-20 md:pb-12">
          <Topbar
            current={current}
            theme={theme}
            onToggleTheme={toggleTheme}
            onOpenPalette={() => setPaletteOpen(true)}
          />
          <div className="flex w-full flex-col gap-[18px] px-4 pt-6 md:px-7">
            {offline ? (
              <BackendOffline
                lastContact={host.dataUpdatedAt}
                failures={host.failureCount}
                retrying={host.isFetching}
                onRetry={() => void host.refetch()}
              />
            ) : (
              <Outlet />
            )}
          </div>
        </SidebarInset>
        <BottomNav />
        <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} onToggleTheme={toggleTheme} />
        <Toaster theme={theme} position="bottom-right" closeButton />
      </SidebarProvider>
    </TooltipProvider>
  );
}

// Each built page is its own chunk.
const BUILT: Partial<Record<string, RouteComponent>> = {
  logs: lazyRouteComponent(() => import("@/pages/Logs.tsx"), "LogsPage"),
  processes: lazyRouteComponent(() => import("@/pages/Processes.tsx"), "ProcessesPage"),
  graphs: lazyRouteComponent(() => import("@/pages/Graphs.tsx"), "GraphsPage"),
  overview: lazyRouteComponent(() => import("@/pages/Overview.tsx"), "OverviewPage"),
  backends: lazyRouteComponent(() => import("@/pages/Backends.tsx"), "BackendsPage"),
  interfaces: lazyRouteComponent(() => import("@/pages/Interfaces.tsx"), "InterfacesPage"),
  lan: lazyRouteComponent(() => import("@/pages/Lan.tsx"), "LanPage"),
  firewall: lazyRouteComponent(() => import("@/pages/Firewall.tsx"), "FirewallPage"),
  bandwidth: lazyRouteComponent(() => import("@/pages/Bandwidth.tsx"), "BandwidthPage"),
  routes: lazyRouteComponent(() => import("@/pages/Routes.tsx"), "RoutesPage"),
  devices: lazyRouteComponent(() => import("@/pages/Devices.tsx"), "DevicesPage"),
  wan: lazyRouteComponent(() => import("@/pages/Wan.tsx"), "WanPage"),
  wifi: lazyRouteComponent(() => import("@/pages/Wifi.tsx"), "WifiPage"),
  guest: lazyRouteComponent(() => import("@/pages/Guest.tsx"), "GuestPage"),
  ipv6: lazyRouteComponent(() => import("@/pages/Ipv6.tsx"), "Ipv6Page"),
  sqm: lazyRouteComponent(() => import("@/pages/Sqm.tsx"), "SqmPage"),
  diagnostics: lazyRouteComponent(() => import("@/pages/Diagnostics.tsx"), "DiagnosticsPage"),
  alerts: lazyRouteComponent(() => import("@/pages/Alerts.tsx"), "AlertsPage"),
  settings: lazyRouteComponent(() => import("@/pages/Settings.tsx"), "SettingsPage"),
  admin: lazyRouteComponent(() => import("@/pages/Admin.tsx"), "AdminPage"),
  language: lazyRouteComponent(() => import("@/pages/Language.tsx"), "LanguagePage"),
  startup: lazyRouteComponent(() => import("@/pages/Startup.tsx"), "StartupPage"),
  terminal: lazyRouteComponent(() => import("@/pages/Terminal.tsx"), "TerminalPage"),
  software: lazyRouteComponent(() => import("@/pages/Software.tsx"), "SoftwarePage"),
  backup: lazyRouteComponent(() => import("@/pages/Backup.tsx"), "BackupPage"),
  fleet: lazyRouteComponent(() => import("@/pages/Fleet.tsx"), "FleetPage"),
  users: lazyRouteComponent(() => import("@/pages/Users.tsx"), "UsersPage"),
  plugins: lazyRouteComponent(() => import("@/pages/Plugins.tsx"), "PluginsPage"),
  audit: lazyRouteComponent(() => import("@/pages/Audit.tsx"), "AuditPage"),
};

const rootRoute = createRootRoute({ component: Outlet });

/** Everything except /login lives under this layout and needs a session. */
const shellRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "shell",
  component: Shell,
  beforeLoad: async () => {
    try {
      await queryClient.ensureQueryData(sessionQuery);
    } catch (err) {
      // Only "not signed in" sends you to /login; if the panel itself is down the shell shows that.
      if (err instanceof ApiFailure && err.status === 401) throw redirect({ to: "/login" });
    }
  },
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  component: LoginPage,
  beforeLoad: async () => {
    const signedIn = await queryClient.fetchQuery(sessionQuery).then(
      () => true,
      () => false,
    );
    if (signedIn) throw redirect({ to: "/overview" });
  },
});

const indexRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/",
  beforeLoad: () => {
    throw redirect({ to: "/overview" });
  },
});

function pageRoute(item: NavItem) {
  const Page = BUILT[item.id];
  return createRoute({
    getParentRoute: () => shellRoute,
    path: item.path,
    component: Page ? Page : () => <NotBuiltPage item={item} />,
  });
}

/** A plugin's own page, drawn from the schema the plugin sends. */
const pluginRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/system/plugins/$id",
  component: lazyRouteComponent(() => import("@/pages/PluginPage.tsx"), "PluginPage"),
});

const routeTree = rootRoute.addChildren([loginRoute, shellRoute.addChildren([indexRoute, ...NAV.map(pageRoute), pluginRoute])]);

export const router = createRouter({ routeTree, defaultPreload: "intent" });

// A 401 from any data request (session expired or revoked) drops the cached session and returns to login.
setUnauthenticatedHandler(() => {
  queryClient.removeQueries({ queryKey: sessionQuery.queryKey });
  if (router.state.location.pathname !== "/login") void router.navigate({ to: "/login" });
});
