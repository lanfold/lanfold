import { postJson, putJson } from "@/api/client.ts";
import { sqmQuery } from "@/api/queries.ts";
import type { SqmState } from "@/api/types.ts";
import { FormCheckbox, FormRow, FormSwitch, Savebar } from "@/components/form.tsx";
import { PageHeader, Section, Stat } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { StatusBadge } from "@/components/status.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card } from "@/components/ui/card.tsx";
import { Input } from "@/components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Gauge } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

export function SqmPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const query = useQuery(sqmQuery);
  const [draft, setDraft] = useState<SqmState | null>(null);
  const [dirty, setDirty] = useState(false);

  const updateDraft = (fn: (prev: SqmState) => SqmState) => {
    setDraft((prev) => {
      const base = prev ?? query.data;
      return base ? fn(base) : prev;
    });
    setDirty(true);
  };

  const saveMut = useMutation({
    mutationFn: (state: SqmState) => putJson<SqmState>("/sqm", state),
    onSuccess: (res) => {
      qc.setQueryData(sqmQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.saved"));
    },
  });

  const applyMut = useMutation({
    mutationFn: (state: SqmState) => postJson<SqmState>("/sqm/apply", state),
    onSuccess: (res) => {
      qc.setQueryData(sqmQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.applied"));
    },
  });

  const resetMut = useMutation({
    mutationFn: () => postJson<SqmState>("/sqm/reset"),
    onSuccess: (res) => {
      qc.setQueryData(sqmQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.reset_done"));
    },
  });

  return (
    <>
      <PageHeader
        title="SQM / QoS"
        subtitle={t("sqm.subtitle")}
        actions={
          <Button type="button" variant="outline" size="sm" onClick={() => toast.info(t("sqm.autotest_done"))}>
            <Gauge />
            {t("sqm.auto_measure")}
          </Button>
        }
      />

      <QueryState query={query} skeleton={420}>
        {(serverData) => {
          const s = draft ?? serverData;

          return (
            <>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-4">
                <Card className="gap-1 px-[18px] py-4">
                  <span className="text-xs font-medium text-muted-foreground">{t("lan.col.status")}</span>
                  <div className="pt-1">
                    <StatusBadge health={s.summary.active ? "ok" : "off"}>
                      {s.summary.active ? `active · ${s.summary.qdisc}` : "disabled"}
                    </StatusBadge>
                  </div>
                  <span className="text-xs text-muted-foreground">{s.summary.iface_label}</span>
                </Card>
                <Stat label="Bufferbloat" value={s.summary.grade} sub={s.summary.loaded_delta} />
                <Stat label="Shaping" value={`${s.summary.down_mbps} / ${s.summary.up_mbps}`} sub="Mbit/s down / up" />
                <Stat label="Drops today" value={String(s.summary.drops_today)} sub={s.summary.drops_pct} />
              </div>

              <Section
                title={t("sqm.bench.title")}
                desc={s.benchmark.tested_at}
                flush
                actions={
                  <Button type="button" size="sm" onClick={() => toast.info(t("sqm.autotest_done"))}>
                    <Gauge />
                    {t("sqm.bench.retest")}
                  </Button>
                }
              >
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[28%]">
                        <span className="sr-only">Metric</span>
                      </TableHead>
                      <TableHead className="w-[24%] text-right">{t("sqm.bench.before")}</TableHead>
                      <TableHead className="w-[24%] text-right">{t("sqm.bench.after")}</TableHead>
                      <TableHead className="w-[24%] text-right">{t("sqm.bench.diff")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {s.benchmark.rows.map((r) => (
                      <TableRow key={r.metric}>
                        <TableCell>{r.metric}</TableCell>
                        <TableCell className={r.bad ? "text-right text-danger-foreground" : "text-right"}>
                          {r.before}
                        </TableCell>
                        <TableCell className={r.good ? "text-right text-success-foreground" : "text-right"}>
                          {r.after}
                        </TableCell>
                        <TableCell className="text-right">{r.diff}</TableCell>
                      </TableRow>
                    ))}
                    <TableRow>
                      <TableCell>{t("sqm.bench.grade")}</TableCell>
                      <TableCell className="text-right">
                        <StatusBadge health="bad">D</StatusBadge>
                      </TableCell>
                      <TableCell className="text-right">
                        <StatusBadge health="ok">A+</StatusBadge>
                      </TableCell>
                      <TableCell />
                    </TableRow>
                  </TableBody>
                </Table>
              </Section>

              <Section title="Settings" desc="tc + cake qdisc (egress + ifb ingress)">
                <FormRow label={t("sqm.enable")}>
                  <FormSwitch
                    checked={s.settings.enabled}
                    label={t("sqm.enable")}
                    onChange={(v) => updateDraft((p) => ({ ...p, settings: { ...p.settings, enabled: v } }))}
                  />
                </FormRow>
                <FormRow label="Interface" htmlFor="sqm-iface">
                  <Select
                    value={s.settings.iface}
                    onValueChange={(v) => updateDraft((p) => ({ ...p, settings: { ...p.settings, iface: v } }))}
                  >
                    <SelectTrigger id="sqm-iface" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="active">Active WAN (uplink)</SelectItem>
                      <SelectItem value="wlan1">uplink (wlan1)</SelectItem>
                      <SelectItem value="usb0">phone (usb0)</SelectItem>
                    </SelectContent>
                  </Select>
                </FormRow>
                <FormRow label={t("sqm.speed")} hint={t("sqm.speed_hint")}>
                  <div className="flex flex-wrap gap-2.5">
                    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                      Download (Mbit/s)
                      <Input
                        type="number"
                        value={s.settings.down_mbps}
                        onChange={(e) =>
                          updateDraft((p) => ({
                            ...p,
                            settings: { ...p.settings, down_mbps: Number(e.target.value) || 0 },
                          }))
                        }
                        className="w-36 font-mono text-[13px]"
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                      Upload (Mbit/s)
                      <Input
                        type="number"
                        value={s.settings.up_mbps}
                        onChange={(e) =>
                          updateDraft((p) => ({
                            ...p,
                            settings: { ...p.settings, up_mbps: Number(e.target.value) || 0 },
                          }))
                        }
                        className="w-36 font-mono text-[13px]"
                      />
                    </label>
                  </div>
                </FormRow>
                <FormRow label="Algorithm" htmlFor="sqm-alg">
                  <Select
                    value={s.settings.algorithm}
                    onValueChange={(v) => updateDraft((p) => ({ ...p, settings: { ...p.settings, algorithm: v } }))}
                  >
                    <SelectTrigger id="sqm-alg" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="cake + piece_of_cake">cake + piece_of_cake</SelectItem>
                      <SelectItem value="cake + layer_cake (DiffServ)">cake + layer_cake (DiffServ)</SelectItem>
                      <SelectItem value="fq_codel + simple">fq_codel + simple</SelectItem>
                    </SelectContent>
                  </Select>
                </FormRow>
                <FormRow label="Per-host isolation" htmlFor="sqm-iso" hint={t("sqm.iso_hint")}>
                  <Select
                    value={s.settings.isolation}
                    onValueChange={(v) => updateDraft((p) => ({ ...p, settings: { ...p.settings, isolation: v } }))}
                  >
                    <SelectTrigger id="sqm-iso" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="dual-dsthost / dual-srchost">dual-dsthost / dual-srchost</SelectItem>
                      <SelectItem value="triple-isolate">triple-isolate</SelectItem>
                      <SelectItem value="off">Off</SelectItem>
                    </SelectContent>
                  </Select>
                </FormRow>
                <FormRow label="Link layer overhead" htmlFor="sqm-oh">
                  <Select
                    value={s.settings.overhead}
                    onValueChange={(v) => updateDraft((p) => ({ ...p, settings: { ...p.settings, overhead: v } }))}
                  >
                    <SelectTrigger id="sqm-oh" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ethernet (overhead 38)">ethernet (overhead 38)</SelectItem>
                      <SelectItem value="PPPoE / VDSL (overhead 34)">PPPoE / VDSL (overhead 34)</SelectItem>
                      <SelectItem value="none">None</SelectItem>
                    </SelectContent>
                  </Select>
                </FormRow>
                <FormRow label="Ingress ECN">
                  <FormCheckbox
                    id="sqm-ecn"
                    checked={s.settings.ingress_ecn}
                    onChange={(v) => updateDraft((p) => ({ ...p, settings: { ...p.settings, ingress_ecn: v } }))}
                    label={t("common.enable")}
                  />
                </FormRow>
                <FormRow label="Autorate" hint={t("sqm.autorate_hint")}>
                  <FormCheckbox
                    id="sqm-auto"
                    checked={s.settings.autorate}
                    onChange={(v) => updateDraft((p) => ({ ...p, settings: { ...p.settings, autorate: v } }))}
                    label={t("common.enable")}
                  />
                </FormRow>
              </Section>

              <Section title={t("sqm.tins.title")} desc="tc -s qdisc show" flush>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Tin</TableHead>
                      <TableHead className="text-right">Throughput</TableHead>
                      <TableHead className="text-right">Drops</TableHead>
                      <TableHead className="text-right">ECN marks</TableHead>
                      <TableHead className="text-right">Delay (avg)</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {s.tins.map((tin) => (
                      <TableRow key={tin.tin}>
                        <TableCell>{tin.tin}</TableCell>
                        <TableCell className="text-right">{tin.throughput}</TableCell>
                        <TableCell className="text-right">{tin.drops}</TableCell>
                        <TableCell className="text-right">{tin.ecn}</TableCell>
                        <TableCell className="text-right">{tin.delay}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Section>

              <Savebar
                unapplied={s.unapplied}
                dirty={dirty}
                saving={saveMut.isPending}
                applying={applyMut.isPending}
                onReset={() => resetMut.mutate()}
                onSave={() => saveMut.mutate(s)}
                onSaveAndApply={() => applyMut.mutate(s)}
              />
            </>
          );
        }}
      </QueryState>
    </>
  );
}
