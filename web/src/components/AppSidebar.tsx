import { deleteJson, setCsrfToken } from "@/api/client.ts";
import { hostQuery, sessionQuery } from "@/api/queries.ts";
import { queryClient } from "@/lib/query-client.ts";
import { Avatar, AvatarFallback } from "@/components/ui/avatar.tsx";
import { ChangePasswordDialog } from "@/components/ChangePasswordDialog.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInput,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { NAV, NAV_GROUPS } from "@/nav.ts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { KeyRound, LogOut, Search, Server } from "lucide-react";
import { useDeferredValue, useState } from "react";

export function AppSidebar() {
  const { t } = useI18n();
  const host = useQuery(hostQuery);
  const user = useQuery(sessionQuery).data?.user;
  const navigate = useNavigate();
  // Whatever the server says, this browser is signed out afterwards.
  const logout = useMutation({
    mutationFn: () => deleteJson("/session"),
    onSettled: () => {
      setCsrfToken(null);
      queryClient.clear();
      void navigate({ to: "/login" });
    },
  });
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { setOpenMobile } = useSidebar();
  const [filter, setFilter] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);
  const needle = useDeferredValue(filter.trim().toLowerCase());

  const items = NAV.filter((i) => !i.hidden && (!needle || t(i.label).toLowerCase().includes(needle)));

  return (
    <Sidebar aria-label={t("shell.nav_label")}>
      <SidebarHeader className="gap-2 px-2.5 pt-3.5">
        <div className="flex items-center gap-2.5 px-2 pt-1 pb-1.5">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Server className="size-4" aria-hidden="true" />
          </div>
          <div className="flex min-w-0 flex-col leading-tight">
            <span className="font-semibold">Lanfold</span>
            <span className="truncate text-xs text-muted-foreground">
              {host.data ? `${host.data.hostname} · ${host.data.address}` : " "}
            </span>
          </div>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <SidebarInput
            type="search"
            aria-label={t("shell.nav_search")}
            autoComplete="off"
            placeholder={t("shell.nav_search_placeholder")}
            className="h-[34px] pl-8"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
      </SidebarHeader>

      <SidebarContent className="gap-0">
        {NAV_GROUPS.map((g) => {
          const groupItems = items.filter((i) => i.group === g.id);
          // The Plugins group stays visible with its "Manage" link even when no plugin is installed.
          if (groupItems.length === 0 && (g.id !== "plugins" || needle)) return null;
          return (
            <SidebarGroup key={g.id} className="py-1">
              <SidebarGroupLabel>
                {t(g.label)}
                {g.id === "plugins" ? (
                  <Link to="/system/plugins" className="ml-auto text-[11px] text-muted-foreground hover:text-foreground">
                    {t("nav.plugins.manage")}
                  </Link>
                ) : null}
              </SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {groupItems.map((item) => (
                    <SidebarMenuItem key={item.id}>
                      <SidebarMenuButton asChild isActive={pathname === item.path}>
                        <Link to={item.path} onClick={() => setOpenMobile(false)}>
                          <item.icon aria-hidden="true" />
                          <span>{t(item.label)}</span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          );
        })}
      </SidebarContent>

      <SidebarFooter className="gap-2 px-2.5 pb-2.5">
        {host.data && host.data.unapplied > 0 ? (
          <div role="status" className="rounded-lg border border-warning-border bg-warning-background px-3 py-2.5 text-[13px] font-medium text-warning-ink">
            {t("shell.unapplied", { n: host.data.unapplied })}
          </div>
        ) : null}
        <div className="flex items-center gap-2.5 border-t px-2 pt-2.5">
          <Avatar className="size-8">
            <AvatarFallback className="text-xs font-semibold">{(user?.name ?? "?").slice(0, 1).toUpperCase()}</AvatarFallback>
          </Avatar>
          <div className="flex min-w-0 flex-1 flex-col leading-tight">
            <span className="truncate font-medium">{user?.name ?? "…"}</span>
            <span className="truncate text-xs text-muted-foreground">
              {user ? `${t(`shell.role.${user.role}`)} · ${t(`shell.via.${user.via}`)}` : "\u00a0"}
            </span>
          </div>
          <Button variant="ghost" size="icon" aria-label={t("account.changePassword")} onClick={() => setChangingPassword(true)}>
            <KeyRound />
          </Button>
          <Button variant="ghost" size="icon" aria-label={t("shell.logout")} disabled={logout.isPending} onClick={() => logout.mutate()}>
            <LogOut />
          </Button>
        </div>
      </SidebarFooter>
      {changingPassword ? <ChangePasswordDialog onClose={() => setChangingPassword(false)} /> : null}
    </Sidebar>
  );
}
