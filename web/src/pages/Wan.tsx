import { postJson, putJson } from "@/api/client.ts";
import { wanQuery } from "@/api/queries.ts";
import type { WanLink, WanState } from "@/api/types.ts";
import { FormCheckbox, FormRow, FormSwitch, Savebar, StringListInput } from "@/components/form.tsx";
import { PageHeader, Section, Stat } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { StatusBadge } from "@/components/status.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.tsx";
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
import { Pencil, Plus, Shuffle, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

export function WanPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const query = useQuery(wanQuery);
  const [draft, setDraft] = useState<WanState | null>(null);
  const [dirty, setDirty] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const updateDraft = (fn: (prev: WanState) => WanState) => {
    setDraft((prev) => {
      const base = prev ?? query.data;
      return base ? fn(base) : prev;
    });
    setDirty(true);
  };

  const saveMut = useMutation({
    mutationFn: (state: WanState) => putJson<WanState>("/wan", state),
    onSuccess: (res) => {
      qc.setQueryData(wanQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.saved"));
    },
  });

  const applyMut = useMutation({
    mutationFn: (state: WanState) => postJson<WanState>("/wan/apply", state),
    onSuccess: (res) => {
      qc.setQueryData(wanQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.applied"));
    },
  });

  const resetMut = useMutation({
    mutationFn: () => postJson<WanState>("/wan/reset"),
    onSuccess: (res) => {
      qc.setQueryData(wanQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.reset_done"));
    },
  });

  return (
    <>
      <PageHeader
        title={t("wan.title")}
        subtitle={t("wan.subtitle")}
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => toast.info(t("wan.failover_tested"))}
          >
            <Shuffle />
            {t("wan.test_failover")}
          </Button>
        }
      />

      <QueryState query={query} skeleton={420}>
        {(serverData) => {
          const s = draft ?? serverData;
          const editing = editingId ? s.wans.find((w) => w.id === editingId) ?? null : null;

          return (
            <>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-4">
                <Stat label={t("wan.stat.active")} value={s.summary.active_name} sub={s.summary.active_detail} />
                <Stat
                  label={t("wan.stat.mode")}
                  value={s.policy.mode === "failover" ? "Failover" : s.policy.mode === "load_balance" ? "Load balance" : "Failover + sticky"}
                  sub={s.summary.standby_label}
                />
                <Stat label={t("wan.stat.last_switch")} value={s.summary.last_switch} sub={s.summary.last_outage} />
                <Stat
                  label={t("wan.stat.uptime")}
                  value={s.summary.uptime_30d}
                  sub={t("wan.stat.downtime_sub", { m: s.summary.downtime_30d_m })}
                />
              </div>

              <Section
                title={t("wan.all.title")}
                desc={t("wan.all.desc")}
                flush
                actions={
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      const id = `w-${Date.now()}`;
                      updateDraft((p) => ({
                        ...p,
                        wans: [
                          ...p.wans,
                          {
                            id,
                            priority: p.wans.length + 1,
                            name: "wan-new",
                            iface: "eth2",
                            kind: "DHCP client",
                            status: "unplugged",
                            ip: null,
                            latency_ms: null,
                            loss_pct: null,
                            weight: 1,
                            enabled: false,
                            protocol: "DHCP client",
                            device: "eth2",
                            mtu: 1500,
                            vlan_id: "",
                            note: "",
                          },
                        ],
                      }));
                      setEditingId(id);
                    }}
                  >
                    <Plus />
                    {t("wan.add")}
                  </Button>
                }
              >
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[5%]">#</TableHead>
                      <TableHead className="w-[14%]">WAN</TableHead>
                      <TableHead className="w-[15%]">{t("wan.col.type")}</TableHead>
                      <TableHead className="w-[14%]">{t("lan.col.status")}</TableHead>
                      <TableHead className="w-[14%]">IP</TableHead>
                      <TableHead className="w-[8%] text-right">Latency</TableHead>
                      <TableHead className="w-[7%] text-right">Loss</TableHead>
                      <TableHead className="w-[7%] text-right">Weight</TableHead>
                      <TableHead className="w-[6%]">{t("firewall.col.enabled")}</TableHead>
                      <TableHead className="w-[10%] text-right">
                        <span className="sr-only">{t("common.actions")}</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {s.wans.map((w) => {
                      const active = w.status === "active";
                      return (
                        <TableRow key={w.id} className={active ? "bg-success-background/40" : undefined}>
                          <TableCell>
                            <Badge variant="outline" className="w-[22px] justify-center px-0">
                              {w.priority}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-col">
                              <span className="font-semibold">{w.name}</span>
                              <span className="font-mono text-xs text-muted-foreground">{w.iface}</span>
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline">{w.kind}</Badge>
                          </TableCell>
                          <TableCell>
                            <StatusBadge health={w.status === "active" ? "ok" : w.status === "standby" ? "info" : "off"}>
                              {w.status === "active" ? "Active" : w.status === "standby" ? "Standby" : t("wan.status.unplugged")}
                            </StatusBadge>
                          </TableCell>
                          <TableCell className="font-mono text-[13px]">{w.ip ?? "—"}</TableCell>
                          <TableCell className="text-right font-mono text-[13px]">
                            {w.latency_ms !== null ? `${w.latency_ms} ms` : "—"}
                          </TableCell>
                          <TableCell className="text-right font-mono text-[13px]">
                            {w.loss_pct !== null ? `${w.loss_pct}%` : "—"}
                          </TableCell>
                          <TableCell className="text-right font-mono text-[13px]">{w.weight}</TableCell>
                          <TableCell>
                            <FormSwitch
                              checked={w.enabled}
                              label={w.name}
                              onChange={(v) =>
                                updateDraft((p) => ({
                                  ...p,
                                  wans: p.wans.map((x) => (x.id === w.id ? { ...x, enabled: v } : x)),
                                }))
                              }
                            />
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="inline-flex gap-1">
                              <Button
                                type="button"
                                variant="outline"
                                size="icon-sm"
                                aria-label={t("common.edit")}
                                onClick={() => setEditingId(w.id)}
                              >
                                <Pencil />
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="icon-sm"
                                className="border-danger-border text-danger-foreground hover:bg-danger-background"
                                aria-label={t("common.delete")}
                                onClick={() =>
                                  updateDraft((p) => ({
                                    ...p,
                                    wans: p.wans.filter((x) => x.id !== w.id),
                                  }))
                                }
                              >
                                <Trash2 />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </Section>

              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(460px,100%),1fr))] gap-4">
                <Section title="Policy">
                  <FormRow label={t("wan.stat.mode")} htmlFor="wan-mode" hint={t("wan.policy.mode_hint")}>
                    <Select
                      value={s.policy.mode}
                      onValueChange={(v) =>
                        updateDraft((p) => ({ ...p, policy: { ...p.policy, mode: v as WanState["policy"]["mode"] } }))
                      }
                    >
                      <SelectTrigger id="wan-mode" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="failover">Failover</SelectItem>
                        <SelectItem value="load_balance">Load balance</SelectItem>
                        <SelectItem value="failover_sticky">Failover + sticky</SelectItem>
                      </SelectContent>
                    </Select>
                  </FormRow>
                  <FormRow label={t("wan.policy.failback")} htmlFor="wan-failback">
                    <Select
                      value={s.policy.failback}
                      onValueChange={(v) =>
                        updateDraft((p) => ({ ...p, policy: { ...p.policy, failback: v as WanState["policy"]["failback"] } }))
                      }
                    >
                      <SelectTrigger id="wan-failback" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="immediate">{t("wan.policy.failback.immediate")}</SelectItem>
                        <SelectItem value="wait_2m">{t("wan.policy.failback.wait_2m")}</SelectItem>
                        <SelectItem value="never">{t("wan.policy.failback.never")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </FormRow>
                  <FormRow label={t("wan.policy.flush_conntrack")} hint={t("wan.policy.flush_hint")}>
                    <FormCheckbox
                      id="wan-flush"
                      checked={s.policy.flush_conntrack}
                      onChange={(v) => updateDraft((p) => ({ ...p, policy: { ...p.policy, flush_conntrack: v } }))}
                      label={t("common.enable")}
                    />
                  </FormRow>
                  <FormRow label={t("wan.policy.use_dns")} hint={t("wan.policy.use_dns_hint")}>
                    <FormCheckbox
                      id="wan-dns"
                      checked={s.policy.use_wan_dns}
                      onChange={(v) => updateDraft((p) => ({ ...p, policy: { ...p.policy, use_wan_dns: v } }))}
                      label={t("common.enable")}
                    />
                  </FormRow>
                </Section>

                <Section title="Health check">
                  <FormRow label={t("wan.hc.targets")} hint={t("wan.hc.targets_hint")}>
                    <StringListInput
                      values={s.health_check.targets}
                      onChange={(v) => updateDraft((p) => ({ ...p, health_check: { ...p.health_check, targets: v } }))}
                      label={t("wan.hc.targets")}
                      placeholder={t("common.add_ellipsis")}
                      removeLabel={(item) => t("common.remove_item", { item })}
                      addLabel={t("common.add")}
                    />
                  </FormRow>
                  <FormRow label={t("wan.hc.interval")} htmlFor="wan-hc-int">
                    <Input
                      id="wan-hc-int"
                      type="number"
                      value={s.health_check.interval_s}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          health_check: { ...p.health_check, interval_s: Number(e.target.value) || 5 },
                        }))
                      }
                      className="w-24 font-mono text-[13px]"
                    />
                  </FormRow>
                  <FormRow label={t("wan.hc.fail_count")} htmlFor="wan-hc-fail">
                    <Input
                      id="wan-hc-fail"
                      type="number"
                      value={s.health_check.fail_count}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          health_check: { ...p.health_check, fail_count: Number(e.target.value) || 3 },
                        }))
                      }
                      className="w-24 font-mono text-[13px]"
                    />
                  </FormRow>
                  <FormRow label={t("wan.hc.captive")} hint={t("wan.hc.captive_hint")}>
                    <FormCheckbox
                      id="wan-captive"
                      checked={s.health_check.captive_portal_fail}
                      onChange={(v) =>
                        updateDraft((p) => ({ ...p, health_check: { ...p.health_check, captive_portal_fail: v } }))
                      }
                      label={t("common.enable")}
                    />
                  </FormRow>
                </Section>
              </div>

              <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditingId(null)}>
                {editing ? (
                  <WanEditorModal
                    key={editing.id}
                    wan={editing}
                    onCancel={() => setEditingId(null)}
                    onSave={(updated) => {
                      updateDraft((p) => ({
                        ...p,
                        wans: p.wans.map((x) => (x.id === updated.id ? updated : x)),
                      }));
                      setEditingId(null);
                    }}
                  />
                ) : null}
              </Dialog>

              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(460px,100%),1fr))] gap-4">
                <Section title="Routing rules" desc={t("wan.routing.desc")} flush>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Rule</TableHead>
                        <TableHead>Match</TableHead>
                        <TableHead>WAN</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {s.routing_rules.map((r) => (
                        <TableRow key={r.id}>
                          <TableCell>{r.name}</TableCell>
                          <TableCell className="font-mono text-[13px]">{r.match}</TableCell>
                          <TableCell>
                            <Badge variant="outline">{r.wan}</Badge>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Section>

                <Section title={t("wan.history.title")} flush>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("wan.history.time")}</TableHead>
                        <TableHead>{t("wan.history.event")}</TableHead>
                        <TableHead>{t("wan.history.duration")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {s.history.map((h, i) => (
                        <TableRow key={i}>
                          <TableCell className="font-mono text-[13px]">{h.time}</TableCell>
                          <TableCell>{h.event}</TableCell>
                          <TableCell>{h.duration}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Section>
              </div>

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

function WanEditorModal(props: {
  wan: WanLink;
  onCancel: () => void;
  onSave: (wan: WanLink) => void;
}) {
  const { t } = useI18n();
  const [local, setLocal] = useState<WanLink>(props.wan);

  return (
    <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>{t("wan.editor.title", { name: props.wan.name })}</DialogTitle>
        <DialogDescription>{props.wan.note || props.wan.device}</DialogDescription>
      </DialogHeader>
      <div className="py-1">
        <FormRow label="Protocol" htmlFor="we-proto">
          <Select value={local.protocol} onValueChange={(v) => setLocal({ ...local, protocol: v, kind: v })}>
            <SelectTrigger id="we-proto" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="DHCP client">DHCP client</SelectItem>
              <SelectItem value="Static address">Static address</SelectItem>
              <SelectItem value="PPPoE">PPPoE</SelectItem>
              <SelectItem value="WiFi client">WiFi client</SelectItem>
              <SelectItem value="USB tethering">USB tethering</SelectItem>
              <SelectItem value="4G/5G modem">4G/5G modem (ModemManager)</SelectItem>
            </SelectContent>
          </Select>
        </FormRow>
        <FormRow label="Device" htmlFor="we-dev">
          <Input id="we-dev" value={local.device} onChange={(e) => setLocal({ ...local, device: e.target.value })} />
        </FormRow>
        <FormRow label="VLAN ID" htmlFor="we-vlan">
          <Input
            id="we-vlan"
            value={local.vlan_id}
            onChange={(e) => setLocal({ ...local, vlan_id: e.target.value })}
            placeholder="—"
            className="w-30 font-mono text-[13px]"
          />
        </FormRow>
        <FormRow label="MTU" htmlFor="we-mtu">
          <Input
            id="we-mtu"
            type="number"
            value={local.mtu}
            onChange={(e) => setLocal({ ...local, mtu: Number(e.target.value) || 1500 })}
            className="w-30 font-mono text-[13px]"
          />
        </FormRow>
        <FormRow label="Weight" htmlFor="we-weight">
          <Input
            id="we-weight"
            type="number"
            value={local.weight}
            onChange={(e) => setLocal({ ...local, weight: Number(e.target.value) || 1 })}
            className="w-30 font-mono text-[13px]"
          />
        </FormRow>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" size="sm" onClick={props.onCancel}>
          {t("common.cancel")}
        </Button>
        <Button type="button" size="sm" onClick={() => props.onSave(local)}>
          {t("savebar.save")}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
