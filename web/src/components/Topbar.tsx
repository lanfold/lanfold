import { hostQuery } from "@/api/queries.ts";
import { StatusDot } from "@/components/status.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.tsx";
import { Kbd } from "@/components/ui/kbd.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { formatDuration, type Lang } from "@/lib/format.ts";
import type { Theme } from "@/lib/theme.ts";
import type { NavItem } from "@/nav.ts";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Languages, Moon, Search, Sun } from "lucide-react";

export function Topbar(props: {
  current: NavItem | undefined;
  theme: Theme;
  onToggleTheme: () => void;
  onOpenPalette: () => void;
}) {
  const { t, lang, setLang } = useI18n();
  const h = useQuery(hostQuery).data;

  return (
    <div className="flex min-h-[52px] flex-wrap items-center gap-2.5 border-b px-4 py-2 md:px-7">
      <Breadcrumb className="min-w-0 flex-1">
        <BreadcrumbList className="text-[13px]">
          <BreadcrumbItem>{h?.hostname ?? "…"}</BreadcrumbItem>
          {props.current ? (
            <>
              <BreadcrumbSeparator>/</BreadcrumbSeparator>
              <BreadcrumbItem className="max-md:hidden">{t(`nav.group.${props.current.group}`)}</BreadcrumbItem>
              <BreadcrumbSeparator className="max-md:hidden">/</BreadcrumbSeparator>
              <BreadcrumbItem>
                <BreadcrumbPage>{t(props.current.label)}</BreadcrumbPage>
              </BreadcrumbItem>
            </>
          ) : null}
        </BreadcrumbList>
      </Breadcrumb>

      <Button variant="outline" size="sm" className="font-normal text-muted-foreground" onClick={props.onOpenPalette}>
        <Search data-icon="inline-start" />
        <span className="max-md:sr-only">{t("shell.palette")}</span>
        <Kbd className="max-md:hidden">⌘K</Kbd>
      </Button>

      {h ? (
        <div className="flex items-center gap-2.5 max-md:hidden">
          <Badge variant="outline">
            <StatusDot health={h.wan.health} />
            WAN: {h.wan.name}
          </Badge>
          <Badge variant="outline" className="font-mono text-[11.5px]">
            {t("shell.uptime_load", { uptime: formatDuration(h.uptime_s, "en"), load: h.load[0].toFixed(2) })}
          </Badge>
        </div>
      ) : null}

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" aria-label={t("shell.language")}>
            <Languages data-icon="inline-start" />
            <span className="max-md:sr-only">{t(lang === "th" ? "lang.th" : "lang.en")}</span>
            <ChevronDown data-icon="inline-end" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuGroup>
            <DropdownMenuRadioGroup value={lang} onValueChange={(v) => setLang(v as Lang)}>
              <DropdownMenuRadioItem value="th">{t("lang.th")}</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="en">{t("lang.en")}</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      <Button variant="outline" size="icon-sm" aria-label={t("shell.theme_toggle")} onClick={props.onToggleTheme}>
        {props.theme === "dark" ? <Sun /> : <Moon />}
      </Button>
    </div>
  );
}
