import { postJson, putJson } from "@/api/client.ts";
import { ipv6Query } from "@/api/queries.ts";
import type { Ipv6State } from "@/api/types.ts";
import { FormCheckbox, FormRow, Savebar } from "@/components/form.tsx";
import { KeyValues, PageHeader, Section, Stat } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { StatusBadge } from "@/components/status.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty.tsx";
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
import { Activity, Inbox } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

export function Ipv6Page() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const query = useQuery(ipv6Query);
  const [draft, setDraft] = useState<Ipv6State | null>(null);
  const [dirty, setDirty] = useState(false);

  const updateDraft = (fn: (prev: Ipv6State) => Ipv6State) => {
    setDraft((prev) => {
      const base = prev ?? query.data;
      return base ? fn(base) : prev;
    });
    setDirty(true);
  };

  const saveMut = useMutation({
    mutationFn: (state: Ipv6State) => putJson<Ipv6State>("/ipv6", state),
    onSuccess: (res) => {
      qc.setQueryData(ipv6Query.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.saved"));
    },
  });

  const applyMut = useMutation({
    mutationFn: (state: Ipv6State) => postJson<Ipv6State>("/ipv6/apply", state),
    onSuccess: (res) => {
      qc.setQueryData(ipv6Query.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.applied"));
    },
  });

  const resetMut = useMutation({
    mutationFn: () => postJson<Ipv6State>("/ipv6/reset"),
    onSuccess: (res) => {
      qc.setQueryData(ipv6Query.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.reset_done"));
    },
  });

  return (
    <>
      <PageHeader
        title="IPv6"
        subtitle={t("ipv6.subtitle")}
        actions={
          <Button type="button" variant="outline" size="sm" onClick={() => toast.info(t("ipv6.test_notice"))}>
            <Activity />
            {t("ipv6.test_btn")}
          </Button>
        }
      />

      <QueryState query={query} skeleton={420}>
        {(serverData) => {
          const s = draft ?? serverData;

          return (
            <>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-4">
                <Stat label="Global IPv6" value={s.summary.global_status} sub={s.summary.global_detail} />
                <Stat label="LAN prefix" value={s.summary.lan_prefix} sub={`${s.ula_prefix.replace("::/48", ":1::/64")}`} />
                <Stat label={t("ipv6.stat.clients")} value={String(s.summary.clients)} sub="ULA + link-local" />
                <Stat
                  label={t("ipv6.test_btn")}
                  value={s.summary.test_passed ? t("ipv6.test_pass") : t("ipv6.test_fail")}
                  sub={s.summary.test_detail}
                />
              </div>

              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(460px,100%),1fr))] gap-4">
                <Section title="WAN6">
                  <KeyValues
                    rows={[
                      ...s.wan6.map((w) => [
                        w.name,
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge health={w.health}>{w.status}</StatusBadge>
                          {w.detail ? <span className="text-xs text-muted-foreground">{w.detail}</span> : null}
                        </div>,
                      ] as const),
                      ["ULA prefix", <span className="font-mono text-[13px]">{s.ula_prefix}</span>],
                      ["Tailscale", <span className="font-mono text-[13px]">{s.tailscale_ip}</span>],
                    ]}
                  />
                </Section>

                <Section title="Settings">
                  <FormRow label={t("wan.stat.mode")} htmlFor="v6-mode">
                    <Select
                      value={s.settings.mode}
                      onValueChange={(v) =>
                        updateDraft((p) => ({ ...p, settings: { ...p.settings, mode: v as Ipv6State["settings"]["mode"] } }))
                      }
                    >
                      <SelectTrigger id="v6-mode" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="off">{t("ipv6.mode.off")}</SelectItem>
                        <SelectItem value="auto">{t("ipv6.mode.auto")}</SelectItem>
                        <SelectItem value="relay">Relay (NDP proxy)</SelectItem>
                        <SelectItem value="nat66">NAT66</SelectItem>
                      </SelectContent>
                    </Select>
                  </FormRow>
                  <FormRow label="ULA prefix" htmlFor="v6-ula">
                    <Input
                      id="v6-ula"
                      value={s.settings.ula_prefix}
                      onChange={(e) => updateDraft((p) => ({ ...p, settings: { ...p.settings, ula_prefix: e.target.value } }))}
                      className="w-64 max-w-full font-mono text-[13px]"
                    />
                  </FormRow>
                  <FormRow label="Prefix delegation hint" htmlFor="v6-pd">
                    <Input
                      id="v6-pd"
                      value={s.settings.pd_hint}
                      onChange={(e) => updateDraft((p) => ({ ...p, settings: { ...p.settings, pd_hint: e.target.value } }))}
                      className="w-30 font-mono text-[13px]"
                    />
                  </FormRow>
                  <FormRow label="Router advertisement" htmlFor="v6-ra">
                    <Select
                      value={s.settings.ra}
                      onValueChange={(v) =>
                        updateDraft((p) => ({ ...p, settings: { ...p.settings, ra: v as Ipv6State["settings"]["ra"] } }))
                      }
                    >
                      <SelectTrigger id="v6-ra" className="w-48">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="off">off</SelectItem>
                        <SelectItem value="server">server</SelectItem>
                        <SelectItem value="relay">relay</SelectItem>
                      </SelectContent>
                    </Select>
                  </FormRow>
                  <FormRow label="DHCPv6" htmlFor="v6-dhcp">
                    <Select
                      value={s.settings.dhcpv6}
                      onValueChange={(v) =>
                        updateDraft((p) => ({ ...p, settings: { ...p.settings, dhcpv6: v as Ipv6State["settings"]["dhcpv6"] } }))
                      }
                    >
                      <SelectTrigger id="v6-dhcp" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="off">off</SelectItem>
                        <SelectItem value="stateless">stateless (SLAAC + DNS)</SelectItem>
                        <SelectItem value="stateful">stateful</SelectItem>
                      </SelectContent>
                    </Select>
                  </FormRow>
                  <FormRow label={t("ipv6.rdnss")}>
                    <FormCheckbox
                      id="v6-rdnss"
                      checked={s.settings.rdnss}
                      onChange={(v) => updateDraft((p) => ({ ...p, settings: { ...p.settings, rdnss: v } }))}
                      label={t("common.enable")}
                    />
                  </FormRow>
                  <FormRow label={t("ipv6.block_inbound")} hint={t("ipv6.block_inbound_hint")}>
                    <FormCheckbox
                      id="v6-block"
                      checked={s.settings.block_inbound}
                      onChange={(v) => updateDraft((p) => ({ ...p, settings: { ...p.settings, block_inbound: v } }))}
                      label={t("common.enable")}
                    />
                  </FormRow>
                </Section>
              </div>

              <Section title="DHCPv6 leases" flush={s.leases.length > 0}>
                {s.leases.length === 0 ? (
                  <Empty className="py-9">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <Inbox />
                      </EmptyMedia>
                      <EmptyTitle>{t("ipv6.leases.empty_title")}</EmptyTitle>
                      <EmptyDescription>{t("ipv6.leases.empty_desc", { prefix: s.ula_prefix })}</EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Hostname</TableHead>
                        <TableHead>IPv6</TableHead>
                        <TableHead>DUID</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {s.leases.map((l) => (
                        <TableRow key={l.duid}>
                          <TableCell>{l.hostname}</TableCell>
                          <TableCell className="font-mono text-[13px]">{l.ip}</TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">{l.duid}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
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
