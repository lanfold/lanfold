import { useSidebar } from "@/components/ui/sidebar.tsx";
import { useI18n, type MessageKey } from "@/i18n/index.tsx";
import { cn } from "@/lib/utils.ts";
import { Link, useRouterState } from "@tanstack/react-router";
import { Bell, Globe, LayoutDashboard, Menu, MonitorSmartphone, type LucideIcon } from "lucide-react";

const TABS: readonly { path: `/${string}`; label: MessageKey; icon: LucideIcon }[] = [
  { path: "/overview", label: "mobile.overview", icon: LayoutDashboard },
  { path: "/devices", label: "mobile.devices", icon: MonitorSmartphone },
  { path: "/wan", label: "mobile.wan", icon: Globe },
  { path: "/alerts", label: "mobile.alerts", icon: Bell },
];

const TAB = "flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium";

/** Phone layout (design/canvas/M*.dc.html): five tabs at the bottom; "Menu" opens the full sidebar. */
export function BottomNav() {
  const { t } = useI18n();
  const { toggleSidebar, openMobile } = useSidebar();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  return (
    <nav
      aria-label={t("mobile.tabs")}
      className="fixed inset-x-0 bottom-0 z-20 flex h-16 border-t bg-background pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      {TABS.map((tab) => {
        const active = pathname === tab.path;
        return (
          <Link
            key={tab.path}
            to={tab.path}
            aria-current={active ? "page" : undefined}
            className={cn(TAB, active ? "text-foreground" : "text-muted-foreground")}
          >
            <tab.icon className="size-5" aria-hidden="true" />
            {t(tab.label)}
          </Link>
        );
      })}
      <button
        type="button"
        onClick={toggleSidebar}
        aria-expanded={openMobile}
        className={cn(TAB, openMobile ? "text-foreground" : "text-muted-foreground")}
      >
        <Menu className="size-5" aria-hidden="true" />
        {t("mobile.menu")}
      </button>
    </nav>
  );
}
