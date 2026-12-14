import { overviewQuery } from "@/api/queries.ts";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command.tsx";
import { Kbd } from "@/components/ui/kbd.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { NAV } from "@/nav.ts";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Languages, MonitorSmartphone, SunMoon } from "lucide-react";
import { useEffect } from "react";

/**
 * ⌘K / Ctrl+K palette (design/canvas/Palette.dc.html): pages, devices by name/IP/MAC, preferences.
 * Service actions (restart, reboot) join once the agent write API exists; until then they are not
 * listed, so nothing in here can fail on selection.
 */
export function CommandPalette(props: { open: boolean; onOpenChange: (open: boolean) => void; onToggleTheme: () => void }) {
  const { t, lang, setLang } = useI18n();
  const navigate = useNavigate();
  const { open, onOpenChange } = props;
  const devices = useQuery({ ...overviewQuery, enabled: open, refetchInterval: false });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  const run = (fn: () => void) => {
    onOpenChange(false);
    fn();
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("palette.title")}
      description={t("palette.description")}
      className="sm:max-w-[620px]"
    >
      <Command>
      <CommandInput placeholder={t("shell.palette")} />
      <CommandList>
        <CommandEmpty>{t("palette.empty")}</CommandEmpty>
        <CommandGroup heading={t("palette.group.pages")}>
          {NAV.map((item) => (
            <CommandItem
              key={item.id}
              value={`${t(item.label)} ${item.id}`}
              onSelect={() => run(() => void navigate({ to: item.path }))}
            >
              <item.icon />
              {t(item.label)}
              <CommandShortcut>{t(`nav.group.${item.group}`)}</CommandShortcut>
            </CommandItem>
          ))}
        </CommandGroup>
        {devices.data && devices.data.leases.length > 0 ? (
          <CommandGroup heading={t("palette.group.devices")}>
            {devices.data.leases.map((l) => (
              <CommandItem
                key={l.mac}
                value={`${l.hostname ?? ""} ${l.ip} ${l.mac}`}
                onSelect={() => run(() => void navigate({ to: "/devices" }))}
              >
                <MonitorSmartphone />
                {l.hostname ?? "?"}
                <CommandShortcut className="font-mono">{l.ip}</CommandShortcut>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}
        <CommandGroup heading={t("palette.group.preferences")}>
          <CommandItem value="theme dark light ธีม" onSelect={() => run(props.onToggleTheme)}>
            <SunMoon />
            {t("shell.theme_toggle")}
          </CommandItem>
          <CommandItem value="language ภาษา thai english" onSelect={() => run(() => setLang(lang === "th" ? "en" : "th"))}>
            <Languages />
            {t(lang === "th" ? "lang.en" : "lang.th")}
          </CommandItem>
        </CommandGroup>
      </CommandList>
      <div className="flex gap-4 border-t px-3 py-2 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <Kbd>↑↓</Kbd> {t("palette.hint_move")}
        </span>
        <span className="inline-flex items-center gap-1">
          <Kbd>↵</Kbd> {t("palette.hint_select")}
        </span>
        <span className="inline-flex items-center gap-1">
          <Kbd>esc</Kbd> {t("palette.hint_close")}
        </span>
      </div>
      </Command>
    </CommandDialog>
  );
}
