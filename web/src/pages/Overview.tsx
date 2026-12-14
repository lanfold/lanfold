import { hostQuery, overviewQuery, platformQuery } from "@/api/queries.ts";
import { KeyValues, Meter, PageHeader, Section, Stat } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { StatusBadge } from "@/components/status.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { formatBitrate, formatBytes, formatDateTime, formatDuration, formatPercent } from "@/lib/format.ts";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { RefreshCw } from "lucide-react";

export function OverviewPage() {
  const { t, tDynamic, lang } = useI18n();
  const host = useQuery(hostQuery);
  const overview = useQuery(overviewQuery);
  const platform = useQuery(platformQuery);

  return (
    <>
      <PageHeader
        title={t("overview.title")}
        subtitle={t("overview.subtitle", { host: host.data?.hostname ?? "…" })}
        actions={
          <Badge variant="outline">
            <RefreshCw data-icon="inline-start" />
            {t("overview.auto_refresh")}
          </Badge>
        }
      />

      <QueryState query={host} skeleton={96}>
        {(h) => (
          <div className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-3.5">
            <Stat
              label={t("overview.stat.uptime")}
              value={formatDuration(h.uptime_s, lang)}
              sub={t("overview.stat.boot", { time: formatDateTime(h.boot_time, lang) })}
            />
            <Stat
              label={t("overview.stat.cpu")}
              value={formatPercent(h.cpu_percent / 100, lang)}
              sub={`load ${h.load[0].toFixed(2)}${h.cpu_temp_c !== null ? ` · ${h.cpu_temp_c.toFixed(1)} °C` : ""}`}
            />
            <Stat
              label={t("overview.stat.ram")}
              value={formatPercent(h.mem_used_b / h.mem_total_b, lang)}
              sub={`${formatBytes(h.mem_used_b, lang)} / ${formatBytes(h.mem_total_b, lang)}`}
            />
            {overview.data ? (
              <>
                <Stat
                  label={t("overview.stat.download", { dev: overview.data.wan_device })}
                  value={formatBitrate(overview.data.wan_rx_bps, lang)}
                  sub={`↑ ${formatBitrate(overview.data.wan_tx_bps, lang)}`}
                />
                <Stat
                  label={t("overview.stat.clients")}
                  value={String(overview.data.lan_clients)}
                  sub={t("overview.stat.fixed", { n: overview.data.lan_fixed })}
                />
              </>
            ) : null}
          </div>
        )}
      </QueryState>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(400px,100%),1fr))] gap-4">
        <Section title={t("overview.system")}>
          <QueryState query={platform}>
            {(p) => (
              <KeyValues
                rows={[
                  [t("overview.hostname"), host.data?.hostname ?? "—"],
                  [t("overview.model"), p.board.model ?? "—"],
                  [t("overview.arch"), <span className="font-mono text-[13px]">{`${p.arch} · ${p.libc}`}</span>],
                  [t("overview.os"), p.os.pretty_name ?? p.os.id ?? "—"],
                  [t("overview.kernel"), <span className="font-mono text-[13px]">{p.kernel.release ?? "—"}</span>],
                  [
                    t("overview.backends"),
                    <span className="inline-flex flex-wrap items-center gap-2">
                      <StatusBadge health="info">{t("overview.backends_auto")}</StatusBadge>
                      <Link to="/system/backends" className="text-xs text-info underline-offset-4 hover:underline">
                        {t("overview.change")}
                      </Link>
                    </span>,
                  ],
                  [t("overview.local_time"), formatDateTime(new Date(), lang)],
                  [
                    t("overview.load"),
                    <span className="font-mono text-[13px]">
                      {host.data ? host.data.load.map((l) => l.toFixed(2)).join(", ") : "—"}
                    </span>,
                  ],
                ]}
              />
            )}
          </QueryState>
        </Section>

        <Section title={t("overview.memory")}>
          <QueryState query={overview}>
            {(o) => (
              <div className="flex flex-col gap-3 py-3">
                {o.memory.map((m) => (
                  <Meter
                    key={m.label_key}
                    label={tDynamic(m.label_key)}
                    ratio={m.total_b > 0 ? m.used_b / m.total_b : 0}
                    value={`${formatBytes(m.used_b, lang)} / ${formatBytes(m.total_b, lang)}`}
                  />
                ))}
              </div>
            )}
          </QueryState>
        </Section>

        <Section title={t("overview.storage")}>
          <QueryState query={overview}>
            {(o) => (
              <div className="flex flex-col gap-3 py-3">
                {o.storage.map((s) => (
                  <Meter
                    key={s.mount}
                    label={`${s.mount} · ${s.device}`}
                    ratio={s.total_b > 0 ? s.used_b / s.total_b : 0}
                    value={`${formatBytes(s.used_b, lang)} / ${formatBytes(s.total_b, lang)}`}
                  />
                ))}
              </div>
            )}
          </QueryState>
        </Section>

        <Section title={t("overview.services")} flush>
          <QueryState query={overview}>
            {(o) => (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">{t("overview.col.service")}</TableHead>
                    <TableHead>{t("overview.col.state")}</TableHead>
                    <TableHead>{t("overview.col.detail")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {o.services.map((s) => (
                    <TableRow key={s.name}>
                      <TableCell className="pl-5">{s.name}</TableCell>
                      <TableCell>
                        <StatusBadge health={s.health}>{s.state}</StatusBadge>
                      </TableCell>
                      <TableCell className="text-muted-foreground">{s.detail}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </QueryState>
        </Section>
      </div>

      <Section title={t("overview.leases")} flush>
        <QueryState query={overview}>
          {(o) =>
            o.leases.length === 0 ? (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>{t("overview.leases_empty")}</EmptyTitle>
                </EmptyHeader>
              </Empty>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">{t("overview.col.hostname")}</TableHead>
                    <TableHead>{t("overview.col.ipv4")}</TableHead>
                    <TableHead>{t("overview.col.mac")}</TableHead>
                    <TableHead>{t("overview.col.expires")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {o.leases.map((l) => (
                    <TableRow key={l.mac}>
                      <TableCell className="pl-5">{l.hostname ?? <span className="text-muted-foreground">?</span>}</TableCell>
                      <TableCell className="font-mono text-[13px]">{l.ip}</TableCell>
                      <TableCell className="font-mono text-[13px]">{l.mac}</TableCell>
                      <TableCell>
                        {l.expires_s === null ? t("overview.lease_infinite") : formatDuration(l.expires_s, lang, true)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )
          }
        </QueryState>
      </Section>
    </>
  );
}
