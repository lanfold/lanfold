import { metricsHistoryQuery } from "@/api/queries.ts";
import type { MetricPoint } from "@/api/types.ts";
import { PageHeader, Section } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { SeriesChart, SeriesStats, type Row, type Series } from "@/components/series-chart.tsx";
import { Alert, AlertDescription } from "@/components/ui/alert.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs.tsx";
import { Toggle } from "@/components/ui/toggle.tsx";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { formatBitrate, type Lang } from "@/lib/format.ts";
import { useMetricsStream } from "@/lib/use-metrics-stream.ts";
import { cn } from "@/lib/utils.ts";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Download } from "lucide-react";
import { useMemo, useState } from "react";

type Tab = "all" | "load" | "traffic" | "wireless" | "connections";
type Range = "rt" | "1h" | "24h" | "7d";

/** Interfaces that appear in the samples, in a stable order. */
function interfacesIn(points: readonly MetricPoint[]): string[] {
  return [...new Set(points.flatMap((p) => Object.keys(p.traffic)))].sort();
}

/** The interface that carried the most traffic (the first one when nothing moved yet). */
function busiest(points: readonly MetricPoint[], ifaces: readonly string[]): string {
  const total = (i: string) => points.reduce((sum, p) => sum + (p.traffic[i]?.rx ?? 0) + (p.traffic[i]?.tx ?? 0), 0);
  return ifaces.reduce((best, i) => (total(i) > total(best) ? i : best), ifaces[0] ?? "");
}

function toCsv(points: readonly MetricPoint[], ifaces: readonly string[]): string {
  const head = ["time", ...ifaces.flatMap((i) => [`${i}_rx_bps`, `${i}_tx_bps`]), "load1", "load5", "load15", "tcp", "udp", "other", "signal_dbm", "noise_dbm", "bitrate_mbit"];
  const lines = points.map((p) =>
    [
      new Date(p.t).toISOString(),
      ...ifaces.flatMap((i) => [Math.round(p.traffic[i]?.rx ?? 0), Math.round(p.traffic[i]?.tx ?? 0)]),
      ...p.load,
      p.conn.tcp,
      p.conn.udp,
      p.conn.other,
      p.wifi.signal,
      p.wifi.noise,
      p.wifi.bitrate,
    ].join(","),
  );
  return [head.join(","), ...lines].join("\n") + "\n";
}

export function GraphsPage() {
  const { t, lang } = useI18n();
  const [tab, setTab] = useState<Tab>("all");
  const [range, setRange] = useState<Range>("rt");
  const [paused, setPaused] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);

  const realtime = range === "rt";
  const stream = useMetricsStream(realtime, paused);
  const history = useQuery({ ...metricsHistoryQuery(realtime ? "1h" : range), enabled: !realtime });
  const points: MetricPoint[] = useMemo(
    () => (realtime ? stream.points : (history.data ?? [])),
    [realtime, stream.points, history.data],
  );

  const ifaces = useMemo(() => interfacesIn(points), [points]);
  // Until the user picks one, show the busiest interface (decided once, when data first arrives).
  if (picked === null && ifaces.length > 0) setPicked(busiest(points, ifaces));
  const iface = picked !== null && ifaces.includes(picked) ? picked : (ifaces[0] ?? "");

  const show = (id: Exclude<Tab, "all">) => tab === "all" || tab === id;

  const rows = useMemo(() => {
    const traffic: Row[] = points.map((p) => ({ t: p.t, rx: p.traffic[iface]?.rx ?? 0, tx: p.traffic[iface]?.tx ?? 0 }));
    const load: Row[] = points.map((p) => ({ t: p.t, l1: p.load[0], l5: p.load[1], l15: p.load[2] }));
    const conn: Row[] = points.map((p) => ({ t: p.t, tcp: p.conn.tcp, udp: p.conn.udp, other: p.conn.other }));
    const wifi: Row[] = points.map((p) => ({ t: p.t, signal: p.wifi.signal, noise: p.wifi.noise, bitrate: p.wifi.bitrate }));
    return { traffic, load, conn, wifi };
  }, [points, iface]);

  const trafficSeries: Series[] = [
    { key: "rx", label: t("graphs.inbound"), color: "var(--chart-inbound)" },
    { key: "tx", label: t("graphs.outbound"), color: "var(--chart-outbound)" },
  ];
  const loadSeries: Series[] = [
    { key: "l1", label: t("graphs.load1"), color: "var(--chart-inbound)" },
    { key: "l5", label: t("graphs.load5"), color: "var(--chart-outbound)" },
    { key: "l15", label: t("graphs.load15"), color: "var(--chart-third)" },
  ];
  const connSeries: Series[] = [
    { key: "tcp", label: t("graphs.tcp"), color: "var(--chart-inbound)" },
    { key: "udp", label: t("graphs.udp"), color: "var(--chart-outbound)" },
    { key: "other", label: t("graphs.other"), color: "var(--chart-third)" },
  ];
  const wifiSeries: Series[] = [
    { key: "signal", label: t("graphs.signal"), color: "var(--chart-inbound)" },
    { key: "noise", label: t("graphs.noise"), color: "var(--chart-third)" },
    { key: "bitrate", label: t("graphs.bitrate"), color: "var(--chart-outbound)", rightAxis: true },
  ];

  const num = (v: number) => v.toLocaleString(lang === "th" ? "th-TH" : "en-GB", { maximumFractionDigits: 2 });
  const bits = (v: number) => formatBitrate(v, lang as Lang);

  const exportCsv = () => {
    const url = URL.createObjectURL(new Blob([toCsv(points, ifaces)], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "lanfold-graphs.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const body = (
    <div className="flex flex-col gap-4">
      {show("traffic") ? (
        <Section
          title={t("graphs.tab.traffic")}
          actions={
            <ToggleGroup type="single" variant="outline" size="sm" value={iface} onValueChange={(v) => v && setPicked(v)} aria-label={t("graphs.traffic_iface")}>
              {ifaces.map((i) => (
                <ToggleGroupItem key={i} value={i} className="font-mono">
                  {i}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          }
        >
          <div className="flex flex-col gap-2 py-3">
            <SeriesChart rows={rows.traffic} series={trafficSeries} kind="area" format={bits} realtime={realtime} />
            <SeriesStats rows={rows.traffic} series={trafficSeries} format={(_k, v) => bits(v)} />
          </div>
        </Section>
      ) : null}

      {show("load") ? (
        <Section title={t("graphs.tab.load")} desc={t("graphs.load_sub")}>
          <div className="flex flex-col gap-2 py-3">
            <SeriesChart rows={rows.load} series={loadSeries} kind="line" format={num} realtime={realtime} />
            <SeriesStats rows={rows.load} series={loadSeries} format={(_k, v) => num(v)} />
          </div>
        </Section>
      ) : null}

      {show("connections") ? (
        <Section title={t("graphs.tab.connections")} desc={t("graphs.conn_sub")}>
          <div className="flex flex-col gap-2 py-3">
            <SeriesChart rows={rows.conn} series={connSeries} kind="line" format={(v) => String(Math.round(v))} realtime={realtime} />
            <SeriesStats rows={rows.conn} series={connSeries} format={(_k, v) => String(Math.round(v))} />
          </div>
        </Section>
      ) : null}

      {show("wireless") ? (
        <Section title={t("graphs.tab.wireless")} desc={t("graphs.wifi_sub", { iface: "wlan1", ssid: "UPSTREAM-5G" })}>
          <div className="flex flex-col gap-2 py-3">
            <SeriesChart rows={rows.wifi} series={wifiSeries} kind="line" format={(v) => `${Math.round(v)}`} formatRight={(v) => `${Math.round(v)}`} realtime={realtime} />
            <SeriesStats
              rows={rows.wifi}
              series={wifiSeries}
              format={(k, v) => (k === "bitrate" ? `${Math.round(v)} Mbit/s` : `${Math.round(v)} dBm`)}
            />
          </div>
        </Section>
      ) : null}
    </div>
  );

  return (
    <>
      <PageHeader
        title={t("graphs.title")}
        subtitle={t("graphs.subtitle")}
        actions={
          <>
            <Toggle variant="outline" size="sm" pressed={paused} onPressedChange={setPaused} disabled={!realtime}>
              <span aria-hidden="true" className={cn("size-1.5 rounded-full", paused || !realtime ? "bg-off" : "animate-pulse bg-success")} />
              {paused ? t("graphs.resume") : t("graphs.pause")}
            </Toggle>
            <Button variant="outline" size="sm" onClick={exportCsv} disabled={points.length === 0}>
              <Download data-icon="inline-start" />
              {t("graphs.export")}
            </Button>
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-2.5">
        <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
          <TabsList>
            {(["all", "load", "traffic", "wireless", "connections"] as const).map((id) => (
              <TabsTrigger key={id} value={id}>
                {t(`graphs.tab.${id}`)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-[13px] text-muted-foreground">{t("graphs.range")}</span>
          <ToggleGroup type="single" variant="outline" size="sm" value={range} onValueChange={(v) => v && setRange(v as Range)}>
            <ToggleGroupItem value="rt">{t("graphs.range.rt")}</ToggleGroupItem>
            <ToggleGroupItem value="1h">{t("graphs.range.1h")}</ToggleGroupItem>
            <ToggleGroupItem value="24h">{t("graphs.range.24h")}</ToggleGroupItem>
            <ToggleGroupItem value="7d">{t("graphs.range.7d")}</ToggleGroupItem>
          </ToggleGroup>
        </div>
      </div>

      {realtime && stream.state === "lost" ? (
        <Alert variant="warning" role="status">
          <AlertTriangle />
          <AlertDescription>{t("graphs.stream_lost")}</AlertDescription>
        </Alert>
      ) : null}
      {!realtime ? <p className="text-[13px] text-muted-foreground">{t("graphs.history_note")}</p> : null}

      {realtime ? (
        stream.points.length === 0 ? (
          <Skeleton className="h-[420px] w-full rounded-xl" />
        ) : (
          body
        )
      ) : (
        <QueryState query={history} skeleton={420}>
          {() => body}
        </QueryState>
      )}
    </>
  );
}
