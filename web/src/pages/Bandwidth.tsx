import { bandwidthQuery } from "@/api/queries.ts";
import type { BandwidthDeviceUsage, BandwidthState } from "@/api/types.ts";
import { FormCheckbox, FormRow } from "@/components/form.tsx";
import { PageHeader, Section, Stat } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { StatusDot } from "@/components/status.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Progress } from "@/components/ui/progress.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { formatBytes } from "@/lib/format.ts";
import { useQuery } from "@tanstack/react-query";
import { Box, Download, Gamepad2, Monitor, Smartphone, Tv } from "lucide-react";
import { useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis } from "recharts";

const DEVICE_ICON: Record<BandwidthDeviceUsage["kind"], typeof Monitor> = {
  pc: Monitor,
  tv: Tv,
  phone: Smartphone,
  game: Gamepad2,
  container: Box,
  other: Monitor,
};

function downloadCsv(devices: BandwidthDeviceUsage[]) {
  const head = ["name", "ip", "rx_bytes", "tx_bytes", "percent", "connections"];
  const rows = devices.map((d) => [d.name, d.ip, d.rx_b, d.tx_b, d.pct, d.conns].join(","));
  const blob = new Blob([[head.join(","), ...rows].join("\n") + "\n"], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "lanfold-bandwidth.csv";
  a.click();
  URL.revokeObjectURL(url);
}

export function BandwidthPage() {
  const { t, lang } = useI18n();
  const [range, setRange] = useState<BandwidthState["range"]>("today");
  const [wan, setWan] = useState("all");
  const [cycle, setCycle] = useState<BandwidthState["quota"]["cycle"]>("monthly_1");
  const [warn80, setWarn80] = useState(true);
  const [exceedAction, setExceedAction] = useState<BandwidthState["quota"]["exceed_action"]>("throttle_2m");
  const [retention, setRetention] = useState<BandwidthState["quota"]["retention"]>("90d");

  const query = useQuery(bandwidthQuery(range, wan));

  return (
    <>
      <PageHeader title={t("bandwidth.title")} subtitle={t("bandwidth.subtitle")} />

      <div className="flex flex-wrap items-center gap-2.5">
        <Tabs value={range} onValueChange={(v) => setRange(v as BandwidthState["range"])}>
          <TabsList>
            <TabsTrigger value="today">{t("bandwidth.range.today")}</TabsTrigger>
            <TabsTrigger value="7d">{t("bandwidth.range.7d")}</TabsTrigger>
            <TabsTrigger value="month">{t("bandwidth.range.month")}</TabsTrigger>
            <TabsTrigger value="custom">{t("bandwidth.range.custom")}</TabsTrigger>
          </TabsList>
        </Tabs>
        <span className="flex-1" />
        <Select value={wan} onValueChange={setWan}>
          <SelectTrigger aria-label="WAN" className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("bandwidth.wan.all")}</SelectItem>
            <SelectItem value="uplink">uplink (wlan1)</SelectItem>
            <SelectItem value="phone">phone (usb0)</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <QueryState query={query} skeleton={420}>
        {(d) => (
          <>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-4">
              <Stat
                label={t("bandwidth.stat.download")}
                value={formatBytes(d.summary.rx_b, lang)}
                sub={`↑ ${formatBytes(d.summary.tx_b, lang)} upload`}
              />
              <Stat
                label={t("bandwidth.stat.top")}
                value={d.summary.top_name}
                sub={t("bandwidth.stat.top_sub", { pct: d.summary.top_pct })}
              />
              <Stat
                label={t("bandwidth.stat.peak")}
                value={d.summary.peak_window}
                sub={`${d.summary.peak_mbps} Mbit/s`}
              />
              <Stat
                label={t("bandwidth.stat.devices")}
                value={String(d.summary.total_devices)}
                sub={`online ${d.summary.online_devices}`}
              />
            </div>

            <Section title={t("bandwidth.hourly.title")} desc={t("bandwidth.hourly.desc")}>
              <div className="flex flex-col gap-2.5 py-3">
                <div className="flex flex-wrap gap-3.5 text-xs">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-[3px] w-2.5 rounded-xs bg-primary" />
                    Download
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-[3px] w-2.5 rounded-xs bg-chart-outbound" />
                    Upload
                  </span>
                </div>
                <div className="h-44 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={d.hourly} margin={{ top: 4, right: 4, left: 4, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke="var(--border)" strokeOpacity={0.5} />
                      <XAxis dataKey="label" tickLine={false} axisLine={false} interval={5} fontSize={11} />
                      <Tooltip
                        formatter={(value) => formatBytes(Number(value), lang)}
                        contentStyle={{
                          background: "var(--popover)",
                          border: "1px solid var(--border)",
                          borderRadius: 8,
                          fontSize: 12,
                        }}
                      />
                      <Bar dataKey="rx_b" name="Download" stackId="a" fill="var(--primary)" radius={[0, 0, 2, 2]} />
                      <Bar dataKey="tx_b" name="Upload" stackId="a" fill="var(--chart-outbound)" radius={[2, 2, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </Section>

            <Section
              title={t("bandwidth.devices.title")}
              desc={t("bandwidth.devices.desc")}
              flush
              actions={
                <Button type="button" variant="outline" size="sm" onClick={() => downloadCsv(d.devices)}>
                  <Download />
                  Export CSV
                </Button>
              }
            >
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[24%]">{t("bandwidth.col.device")}</TableHead>
                    <TableHead className="w-[11%] text-right">Download</TableHead>
                    <TableHead className="w-[10%] text-right">Upload</TableHead>
                    <TableHead className="w-[10%] text-right">{t("bandwidth.col.total")}</TableHead>
                    <TableHead className="w-[21%]">{t("bandwidth.col.share")}</TableHead>
                    <TableHead className="w-[8%] text-right">Conn.</TableHead>
                    <TableHead className="w-[16%]">Quota</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {d.devices.map((row) => {
                    const Icon = DEVICE_ICON[row.kind];
                    return (
                      <TableRow key={row.id}>
                        <TableCell>
                          <div className="flex items-center gap-2.5">
                            <Icon className="size-[18px] shrink-0 text-muted-foreground" />
                            <div className="flex flex-col">
                              <span className="font-medium">{row.name}</span>
                              <span className="font-mono text-xs text-muted-foreground">{row.ip}</span>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="text-right">{formatBytes(row.rx_b, lang)}</TableCell>
                        <TableCell className="text-right">{formatBytes(row.tx_b, lang)}</TableCell>
                        <TableCell className="text-right">{formatBytes(row.rx_b + row.tx_b, lang)}</TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <Progress value={row.pct} className="h-1.5 min-w-[60px] flex-1" />
                            <span className="w-8 text-right font-mono text-xs">{row.pct}%</span>
                          </div>
                        </TableCell>
                        <TableCell className="text-right">{row.conns}</TableCell>
                        <TableCell>
                          {row.quota_label ? (
                            <Badge variant="outline">
                              <StatusDot health="warn" />
                              {row.quota_pct}% · {row.quota_label}
                            </Badge>
                          ) : (
                            <Badge variant="outline">{t("bandwidth.unlimited")}</Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </Section>

            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(460px,100%),1fr))] gap-4">
              <Section title={t("bandwidth.protocols.title")} flush>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[40%]">Protocol / Port</TableHead>
                      <TableHead className="w-[20%] text-right">Download</TableHead>
                      <TableHead className="w-[20%] text-right">Upload</TableHead>
                      <TableHead className="w-[20%]">{t("bandwidth.col.share")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {d.protocols.map((p) => (
                      <TableRow key={p.name}>
                        <TableCell className="font-mono text-[13px]">{p.name}</TableCell>
                        <TableCell className="text-right">{formatBytes(p.rx_b, lang)}</TableCell>
                        <TableCell className="text-right">{formatBytes(p.tx_b, lang)}</TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <Progress value={p.pct} className="h-1.5 min-w-[60px] flex-1" />
                            <span className="w-8 text-right font-mono text-xs">{p.pct}%</span>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Section>

              <Section title="Quota" desc={t("bandwidth.quota.desc")}>
                <FormRow label={t("bandwidth.quota.cycle")} htmlFor="bw-cycle">
                  <Select value={cycle} onValueChange={(v) => setCycle(v as typeof cycle)}>
                    <SelectTrigger id="bw-cycle" className="w-60 max-w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="monthly_1">{t("bandwidth.quota.cycle.monthly_1")}</SelectItem>
                      <SelectItem value="weekly_mon">{t("bandwidth.quota.cycle.weekly_mon")}</SelectItem>
                      <SelectItem value="daily">{t("bandwidth.quota.cycle.daily")}</SelectItem>
                    </SelectContent>
                  </Select>
                </FormRow>
                <FormRow label={t("bandwidth.quota.warn_80")} hint={t("bandwidth.quota.warn_80_hint")}>
                  <FormCheckbox id="bw-warn80" checked={warn80} onChange={setWarn80} label={t("common.enable")} />
                </FormRow>
                <FormRow label={t("bandwidth.quota.exceed")} htmlFor="bw-exceed">
                  <Select value={exceedAction} onValueChange={(v) => setExceedAction(v as typeof exceedAction)}>
                    <SelectTrigger id="bw-exceed" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="warn">{t("bandwidth.quota.exceed.warn")}</SelectItem>
                      <SelectItem value="throttle_2m">{t("bandwidth.quota.exceed.throttle")}</SelectItem>
                      <SelectItem value="block">{t("bandwidth.quota.exceed.block")}</SelectItem>
                    </SelectContent>
                  </Select>
                </FormRow>
                <FormRow label={t("bandwidth.quota.retention")} htmlFor="bw-retention">
                  <Select value={retention} onValueChange={(v) => setRetention(v as typeof retention)}>
                    <SelectTrigger id="bw-retention" className="w-40">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="30d">{t("bandwidth.quota.ret.30d")}</SelectItem>
                      <SelectItem value="90d">{t("bandwidth.quota.ret.90d")}</SelectItem>
                      <SelectItem value="365d">{t("bandwidth.quota.ret.365d")}</SelectItem>
                    </SelectContent>
                  </Select>
                </FormRow>
              </Section>
            </div>
          </>
        )}
      </QueryState>
    </>
  );
}
