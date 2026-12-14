import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { formatTime } from "@/lib/format.ts";
import { Area, AreaChart, CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";

export interface Series {
  key: string;
  label: string;
  /** CSS colour, normally a design token such as `var(--chart-inbound)`. */
  color: string;
  /** Plot against the right-hand axis (for series with a different unit). */
  rightAxis?: boolean;
}

export type Row = { t: number } & Record<string, number>;

/** `realtime` labels the x axis "-2 min … now"; otherwise it shows wall-clock time. */
export function SeriesChart(props: {
  rows: readonly Row[];
  series: readonly Series[];
  kind: "area" | "line";
  format: (v: number) => string;
  formatRight?: (v: number) => string;
  realtime: boolean;
  height?: number;
}) {
  const { t, lang } = useI18n();
  const { rows, series } = props;
  const config = Object.fromEntries(series.map((s) => [s.key, { label: s.label, color: s.color }])) as ChartConfig;
  const last = rows[rows.length - 1]?.t ?? 0;
  const first = rows[0]?.t ?? 0;
  // Four evenly spaced ticks, ending at the newest sample.
  const ticks = rows.length > 1 ? [0, 1, 2, 3].map((i) => Math.round(first + ((last - first) * i) / 3)) : [];

  const tick = (v: number) => {
    if (!props.realtime) return formatTime(v, lang).slice(0, 5);
    const min = Math.round((last - v) / 60_000);
    return min === 0 ? t("graphs.now") : `-${min} ${lang === "th" ? "นาที" : "min"}`;
  };

  const axes = (
    <>
      <CartesianGrid vertical={false} />
      <XAxis dataKey="t" type="number" scale="time" domain={["dataMin", "dataMax"]} ticks={ticks} tickFormatter={tick} tickLine={false} axisLine={false} />
      <YAxis width={64} tickLine={false} axisLine={false} tickFormatter={props.format} />
      {series.some((s) => s.rightAxis) ? (
        <YAxis yAxisId="right" orientation="right" width={48} tickLine={false} axisLine={false} tickFormatter={props.formatRight ?? props.format} />
      ) : null}
      <ChartTooltip
        content={
          <ChartTooltipContent
            labelFormatter={(_l, p) => formatTime((p[0]?.payload as Row | undefined)?.t ?? 0, lang)}
            formatter={(v, name) => (
              <span className="flex w-full justify-between gap-4">
                <span className="text-muted-foreground">{config[String(name)]?.label}</span>
                <span className="font-mono font-medium tabular-nums">{(series.find((s) => s.key === name)?.rightAxis ? (props.formatRight ?? props.format) : props.format)(Number(v))}</span>
              </span>
            )}
          />
        }
      />
      <ChartLegend content={<ChartLegendContent />} />
    </>
  );

  return (
    <ChartContainer config={config} className="aspect-auto w-full" style={{ height: props.height ?? 220 }}>
      {props.kind === "area" ? (
        <AreaChart data={rows as Row[]} margin={{ left: 4, right: 4 }}>
          {axes}
          {series.map((s) => (
            <Area key={s.key} dataKey={s.key} type="monotone" stroke={`var(--color-${s.key})`} fill={`var(--color-${s.key})`} fillOpacity={0.12} strokeWidth={1.5} dot={false} isAnimationActive={false} />
          ))}
        </AreaChart>
      ) : (
        <LineChart data={rows as Row[]} margin={{ left: 4, right: 4 }}>
          {axes}
          {series.map((s) => (
            <Line key={s.key} dataKey={s.key} type="monotone" stroke={`var(--color-${s.key})`} strokeWidth={1.5} dot={false} isAnimationActive={false} {...(s.rightAxis ? { yAxisId: "right" } : {})} />
          ))}
        </LineChart>
      )}
    </ChartContainer>
  );
}

/** Now / average / max for each series, as listed under each chart in the design. */
export function SeriesStats(props: { rows: readonly Row[]; series: readonly Series[]; format: (key: string, v: number) => string }) {
  const { t } = useI18n();
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t("graphs.col.series")}</TableHead>
          <TableHead className="text-right">{t("graphs.col.now")}</TableHead>
          <TableHead className="text-right">{t("graphs.col.avg")}</TableHead>
          <TableHead className="text-right">{t("graphs.col.max")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {props.series.map((s) => {
          const values = props.rows.map((r) => r[s.key]).filter((v): v is number => typeof v === "number");
          const now = values[values.length - 1];
          const avg = values.length ? values.reduce((a, b) => a + b, 0) / values.length : undefined;
          const max = values.length ? Math.max(...values) : undefined;
          const f = (v: number | undefined) => (v === undefined ? "—" : props.format(s.key, v));
          return (
            <TableRow key={s.key}>
              <TableCell>
                <span className="inline-flex items-center gap-2">
                  <span aria-hidden="true" className="size-2 rounded-full" style={{ background: s.color }} />
                  {s.label}
                </span>
              </TableCell>
              <TableCell className="text-right font-mono text-[13px] tabular-nums">{f(now)}</TableCell>
              <TableCell className="text-right font-mono text-[13px] tabular-nums">{f(avg)}</TableCell>
              <TableCell className="text-right font-mono text-[13px] tabular-nums">{f(max)}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
