import { logsQuery, type LogFilter } from "@/api/queries.ts";
import type { LogLevel, LogRange, LogSource } from "@/api/types.ts";
import { PageHeader, Stat } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select.tsx";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs.tsx";
import { Toggle } from "@/components/ui/toggle.tsx";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { formatBytes, formatTime } from "@/lib/format.ts";
import { cn } from "@/lib/utils.ts";
import { useQuery } from "@tanstack/react-query";
import { Download, ScrollText } from "lucide-react";
import { useDeferredValue, useState } from "react";

const ALL_UNITS = "__all__";
const LEVELS: LogLevel[] = ["debug", "info", "warn", "err"];

const LEVEL_STYLE: Record<LogLevel, string> = {
  debug: "text-muted-foreground",
  info: "text-muted-foreground",
  warn: "text-warning-foreground",
  err: "text-danger-foreground",
};

const DEFAULT_FILTER: LogFilter = { source: "system", unit: "", level: "debug", range: "15m", q: "" };

export function LogsPage() {
  const { t, lang } = useI18n();
  const [filter, setFilter] = useState<LogFilter>(DEFAULT_FILTER);
  const [follow, setFollow] = useState(true);
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const effective = { ...filter, q: deferredSearch.trim() };
  const result = useQuery(logsQuery(effective, follow));

  const set = <K extends keyof LogFilter>(key: K, value: LogFilter[K]) => setFilter((f) => ({ ...f, [key]: value }));
  const filtered = filter.unit !== "" || filter.level !== "debug" || search !== "";
  const clear = () => {
    setFilter((f) => ({ ...DEFAULT_FILTER, source: f.source }));
    setSearch("");
  };

  const download = () => {
    const lines = result.data?.lines ?? [];
    const text = lines.map((l) => `${l.ts} ${l.level} ${l.unit}: ${l.message}`).join("\n") + "\n";
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `lanfold-${filter.source}.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <PageHeader
        title={t("logs.title")}
        subtitle={t("logs.subtitle")}
        actions={
          <Button variant="outline" size="sm" onClick={download} disabled={!result.data?.lines.length}>
            <Download data-icon="inline-start" />
            {t("logs.download")}
          </Button>
        }
      />

      <div className="flex flex-wrap items-center gap-2.5">
        <Tabs value={filter.source} onValueChange={(v) => set("source", v as LogSource)}>
          <TabsList>
            <TabsTrigger value="system">{t("logs.tab.system")}</TabsTrigger>
            <TabsTrigger value="kernel">{t("logs.tab.kernel")}</TabsTrigger>
            <TabsTrigger value="audit">{t("logs.tab.audit")}</TabsTrigger>
          </TabsList>
        </Tabs>

        <Select value={filter.unit === "" ? ALL_UNITS : filter.unit} onValueChange={(v) => set("unit", v === ALL_UNITS ? "" : v)}>
          <SelectTrigger size="sm" className="w-44" aria-label={t("logs.col.unit")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value={ALL_UNITS}>{t("logs.unit_all")}</SelectItem>
              {(result.data?.units ?? []).map((u) => (
                <SelectItem key={u} value={u}>
                  {u}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        <Select value={filter.level} onValueChange={(v) => set("level", v)}>
          <SelectTrigger size="sm" className="w-40" aria-label={t("logs.col.level")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {LEVELS.map((l) => (
                <SelectItem key={l} value={l}>
                  {t(`logs.level.${l}`)}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={filter.range}
          onValueChange={(v) => v && set("range", v as LogRange)}
          aria-label={t("graphs.range")}
        >
          <ToggleGroupItem value="15m">{t("logs.range.15m")}</ToggleGroupItem>
          <ToggleGroupItem value="1h">{t("logs.range.1h")}</ToggleGroupItem>
        </ToggleGroup>

        <Input
          type="search"
          className="h-[30px] w-56 text-[13px]"
          placeholder={t("logs.search")}
          aria-label={t("logs.search")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />

        <Toggle variant="outline" size="sm" pressed={follow} onPressedChange={setFollow} className="ml-auto">
          <span aria-hidden="true" className={cn("size-1.5 rounded-full", follow ? "animate-pulse bg-success" : "bg-off")} />
          {t("logs.follow")}
        </Toggle>
      </div>

      <QueryState query={result} skeleton={360}>
        {(r) => (
          <>
            {r.lines.length === 0 ? (
              <Empty className="border border-dashed">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <ScrollText />
                  </EmptyMedia>
                  <EmptyTitle>{t("logs.empty_title")}</EmptyTitle>
                  <EmptyDescription>{t("logs.empty_text")}</EmptyDescription>
                </EmptyHeader>
                <EmptyContent className="flex-row justify-center">
                  {filter.range === "15m" ? (
                    <Button variant="outline" size="sm" onClick={() => set("range", "1h")}>
                      {t("logs.expand_range")}
                    </Button>
                  ) : null}
                  {filtered ? (
                    <Button variant="outline" size="sm" onClick={clear}>
                      {t("logs.clear_filters")}
                    </Button>
                  ) : null}
                </EmptyContent>
              </Empty>
            ) : (
              <div className="overflow-x-auto rounded-xl border bg-card">
                <table className="w-full border-separate border-spacing-0 font-mono text-[12.5px]">
                  <thead className="sr-only">
                    <tr>
                      <th>{t("logs.col.time")}</th>
                      <th>{t("logs.col.level")}</th>
                      <th>{t("logs.col.unit")}</th>
                      <th>{t("logs.col.message")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.lines.map((l, i) => (
                      <tr key={`${l.ts}-${i}`} className={cn("[&:last-child>td]:border-b-0", l.level === "err" && "bg-danger-background/50")}>
                        <td className="border-b px-3.5 py-1.5 whitespace-nowrap text-muted-foreground">{formatTime(l.ts, lang)}</td>
                        <td className={cn("border-b px-2 py-1.5 whitespace-nowrap font-medium", LEVEL_STYLE[l.level])}>{l.level}</td>
                        <td className="border-b px-2 py-1.5 whitespace-nowrap">{l.unit}</td>
                        <td className="w-full border-b px-2 py-1.5 pr-3.5 break-all">{l.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 text-[13px] text-muted-foreground">
              <span>
                {t(r.volatile ? "logs.showing" : "logs.showing_persistent", {
                  shown: r.shown.toLocaleString(lang === "th" ? "th-TH" : "en-GB"),
                  total: r.total.toLocaleString(lang === "th" ? "th-TH" : "en-GB"),
                  max: formatBytes(r.max_b, lang),
                })}
              </span>
              {filtered ? (
                <Button variant="link" size="sm" className="h-auto p-0" onClick={clear}>
                  {t("logs.clear_filters")}
                </Button>
              ) : null}
            </div>

            <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3.5">
              <Stat label={t("logs.stat.errors")} value={String(r.errors_since_boot)} sub={r.error_units.join(", ") || "—"} />
              <Stat label={t("logs.stat.warnings")} value={String(r.warnings_since_boot)} />
              <Stat
                label={t("logs.stat.journal")}
                value={formatBytes(r.journal_b, lang)}
                sub={t("logs.stat.journal_of", { max: formatBytes(r.max_b, lang) })}
              />
            </div>
          </>
        )}
      </QueryState>
    </>
  );
}
