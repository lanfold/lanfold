import { postJson, putJson } from "@/api/client.ts";
import { lanQuery } from "@/api/queries.ts";
import type { HostnameRecord, LanState, StaticLease } from "@/api/types.ts";
import { FormCheckbox, FormRow, Savebar, StringListInput } from "@/components/form.tsx";
import { PageHeader, Section } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { StatusBadge } from "@/components/status.tsx";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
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
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { formatDuration } from "@/lib/format.ts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

type Tab = "general" | "static_leases" | "hostnames" | "active_leases" | "dhcp_server" | "resolv" | "advanced";

export function LanPage() {
  const { t, lang } = useI18n();
  const qc = useQueryClient();
  const query = useQuery(lanQuery);
  const [tab, setTab] = useState<Tab>("general");
  const [draft, setDraft] = useState<LanState | null>(null);
  const [dirty, setDirty] = useState(false);

  // Dialog states
  const [leaseEdit, setLeaseEdit] = useState<StaticLease | null>(null);
  const [leaseOpen, setLeaseOpen] = useState(false);
  const [hostEdit, setHostEdit] = useState<HostnameRecord | null>(null);
  const [hostOpen, setHostOpen] = useState(false);

  const updateDraft = (fn: (prev: LanState) => LanState) => {
    setDraft((prev) => {
      const base = prev ?? query.data;
      return base ? fn(base) : prev;
    });
    setDirty(true);
  };

  const saveMut = useMutation({
    mutationFn: (state: LanState) => putJson<LanState>("/lan", state),
    onSuccess: (res) => {
      qc.setQueryData(lanQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.saved"));
    },
  });

  const applyMut = useMutation({
    mutationFn: (state: LanState) => postJson<LanState>("/lan/apply", state),
    onSuccess: (res) => {
      qc.setQueryData(lanQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.applied"));
    },
  });

  const resetMut = useMutation({
    mutationFn: () => postJson<LanState>("/lan/reset"),
    onSuccess: (res) => {
      qc.setQueryData(lanQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.reset_done"));
    },
  });

  const show = (section: Exclude<Tab, "general">) => tab === "general" || tab === section;

  return (
    <>
      <PageHeader title={t("lan.title")} subtitle={t("lan.subtitle")} />

      <QueryState query={query} skeleton={420}>
        {(serverData) => {
          const s = draft ?? serverData;
          const rangeEnd = s.dhcp.start + s.dhcp.limit - 1;
          const prefix = s.subnet.split(".").slice(0, 3).join(".");

          return (
            <>
              <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
                <TabsList className="h-auto flex-wrap justify-start">
                  <TabsTrigger value="general">{t("lan.tab.general")}</TabsTrigger>
                  <TabsTrigger value="static_leases">{t("lan.tab.static_leases")}</TabsTrigger>
                  <TabsTrigger value="hostnames">{t("lan.tab.hostnames")}</TabsTrigger>
                  <TabsTrigger value="active_leases">{t("lan.tab.active_leases")}</TabsTrigger>
                  <TabsTrigger value="dhcp_server">{t("lan.tab.dhcp_server")}</TabsTrigger>
                  <TabsTrigger value="resolv">{t("lan.tab.resolv")}</TabsTrigger>
                  <TabsTrigger value="advanced">{t("lan.tab.advanced")}</TabsTrigger>
                </TabsList>
              </Tabs>

              {tab === "general" && (
                <Section
                  title={t("lan.server.title")}
                  desc={t("lan.server.desc", { subnet: s.subnet, backend: s.backend })}
                >
                  <FormRow label={t("lan.field.domain_required")} hint={t("lan.field.domain_required_hint")}>
                    <FormCheckbox
                      id="lan-domain-required"
                      checked={s.general.domain_required}
                      onChange={(v) => updateDraft((p) => ({ ...p, general: { ...p.general, domain_required: v } }))}
                      label={t("common.enable")}
                    />
                  </FormRow>
                  <FormRow label={t("lan.field.authoritative")} hint={t("lan.field.authoritative_hint")}>
                    <FormCheckbox
                      id="lan-authoritative"
                      checked={s.general.authoritative}
                      onChange={(v) => updateDraft((p) => ({ ...p, general: { ...p.general, authoritative: v } }))}
                      label={t("common.enable")}
                    />
                  </FormRow>
                  <FormRow label={t("lan.field.local_server")} htmlFor="lan-local-server">
                    <Input
                      id="lan-local-server"
                      value={s.general.local_server}
                      onChange={(e) => updateDraft((p) => ({ ...p, general: { ...p.general, local_server: e.target.value } }))}
                      className="w-60 max-w-full font-mono text-[13px]"
                    />
                  </FormRow>
                  <FormRow label={t("lan.field.local_domain")} htmlFor="lan-local-domain" hint={t("lan.field.local_domain_hint")}>
                    <Input
                      id="lan-local-domain"
                      value={s.general.local_domain}
                      onChange={(e) => updateDraft((p) => ({ ...p, general: { ...p.general, local_domain: e.target.value } }))}
                      className="w-60 max-w-full font-mono text-[13px]"
                    />
                  </FormRow>
                  <FormRow label={t("lan.field.expand_hosts")}>
                    <FormCheckbox
                      id="lan-expand-hosts"
                      checked={s.general.expand_hosts}
                      onChange={(v) => updateDraft((p) => ({ ...p, general: { ...p.general, expand_hosts: v } }))}
                      label={t("common.enable")}
                    />
                  </FormRow>
                  <FormRow label={t("lan.field.rebind_protection")} hint={t("lan.field.rebind_protection_hint")}>
                    <FormCheckbox
                      id="lan-rebind"
                      checked={s.general.rebind_protection}
                      onChange={(v) => updateDraft((p) => ({ ...p, general: { ...p.general, rebind_protection: v } }))}
                      label={t("common.enable")}
                    />
                  </FormRow>
                  <FormRow
                    label={t("lan.field.dns_forwardings")}
                    hint={t("lan.field.dns_forwardings_hint", { iface: s.wan_iface })}
                  >
                    <StringListInput
                      values={s.general.dns_forwardings}
                      onChange={(v) => updateDraft((p) => ({ ...p, general: { ...p.general, dns_forwardings: v } }))}
                      label={t("lan.field.dns_forwardings")}
                      placeholder={t("common.add_ellipsis")}
                      removeLabel={(item) => t("common.remove_item", { item })}
                      addLabel={t("common.add")}
                    />
                  </FormRow>
                  <FormRow label={t("lan.field.cache_size")} htmlFor="lan-cache-size">
                    <Input
                      id="lan-cache-size"
                      type="number"
                      value={s.general.cache_size}
                      onChange={(e) =>
                        updateDraft((p) => ({ ...p, general: { ...p.general, cache_size: Number(e.target.value) || 0 } }))
                      }
                      className="w-30 max-w-full font-mono text-[13px]"
                    />
                  </FormRow>
                </Section>
              )}

              {show("static_leases") && (
                <Section
                  title={t("lan.static.title")}
                  desc={t("lan.static.desc")}
                  flush
                  actions={
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setLeaseEdit(null);
                        setLeaseOpen(true);
                      }}
                    >
                      <Plus />
                      {t("common.add")}
                    </Button>
                  }
                >
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-[18%]">{t("lan.col.hostname")}</TableHead>
                        <TableHead className="w-[22%]">{t("lan.col.mac")}</TableHead>
                        <TableHead className="w-[14%]">{t("lan.col.ipv4")}</TableHead>
                        <TableHead className="w-[12%]">{t("lan.col.lease_time")}</TableHead>
                        <TableHead className="w-[10%]">{t("lan.col.tag")}</TableHead>
                        <TableHead className="w-[12%]">{t("lan.col.status")}</TableHead>
                        <TableHead className="w-[12%] text-right">
                          <span className="sr-only">{t("common.actions")}</span>
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {s.static_leases.map((row) => {
                        const pending = row.status === "pending";
                        return (
                          <TableRow key={row.id} className={pending ? "bg-warning-background/60" : undefined}>
                            <TableCell>{row.hostname}</TableCell>
                            <TableCell className="font-mono text-xs text-muted-foreground">{row.mac}</TableCell>
                            <TableCell className="font-mono text-[13px]">{row.ip}</TableCell>
                            <TableCell>{row.lease_time}</TableCell>
                            <TableCell className="text-muted-foreground">{row.tag ?? "–"}</TableCell>
                            <TableCell>
                              <StatusBadge health={row.status === "online" ? "ok" : row.status === "pending" ? "warn" : "off"}>
                                {t(`lan.lease_status.${row.status}`)}
                              </StatusBadge>
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="inline-flex gap-1">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="icon-sm"
                                  aria-label={t("common.edit")}
                                  onClick={() => {
                                    setLeaseEdit(row);
                                    setLeaseOpen(true);
                                  }}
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
                                      static_leases: p.static_leases.filter((x) => x.id !== row.id),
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
              )}

              {(show("hostnames") || show("dhcp_server")) && (
                <div className={tab === "general" ? "grid grid-cols-[repeat(auto-fit,minmax(min(440px,100%),1fr))] gap-4" : "flex flex-col gap-4"}>
                  {show("hostnames") && (
                    <Section
                      title={t("lan.hostnames.title")}
                      desc={t("lan.hostnames.desc")}
                      flush
                      actions={
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setHostEdit(null);
                            setHostOpen(true);
                          }}
                        >
                          <Plus />
                          {t("common.add")}
                        </Button>
                      }
                    >
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="w-[40%]">{t("lan.col.hostname")}</TableHead>
                            <TableHead className="w-[40%]">{t("lan.col.ip_address")}</TableHead>
                            <TableHead className="w-[20%] text-right">
                              <span className="sr-only">{t("common.actions")}</span>
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {s.hostnames.map((row) => (
                            <TableRow key={row.id}>
                              <TableCell className="font-mono text-[13px]">{row.hostname}</TableCell>
                              <TableCell className="font-mono text-[13px]">{row.ip}</TableCell>
                              <TableCell className="text-right">
                                <div className="inline-flex gap-1">
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="icon-sm"
                                    aria-label={t("common.edit")}
                                    onClick={() => {
                                      setHostEdit(row);
                                      setHostOpen(true);
                                    }}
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
                                        hostnames: p.hostnames.filter((x) => x.id !== row.id),
                                      }))
                                    }
                                  >
                                    <Trash2 />
                                  </Button>
                                </div>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </Section>
                  )}

                  {show("dhcp_server") && (
                    <Section title={t("lan.dhcp.title")}>
                      <FormRow label={t("lan.dhcp.enabled")}>
                        <FormCheckbox
                          id="lan-dhcp-enabled"
                          checked={s.dhcp.enabled}
                          onChange={(v) => updateDraft((p) => ({ ...p, dhcp: { ...p.dhcp, enabled: v } }))}
                          label={t("common.enable")}
                        />
                      </FormRow>
                      <FormRow
                        label={t("lan.dhcp.start")}
                        htmlFor="lan-dhcp-start"
                        hint={t("lan.dhcp.start_hint", { ip: `${prefix}.${s.dhcp.start}` })}
                      >
                        <Input
                          id="lan-dhcp-start"
                          type="number"
                          value={s.dhcp.start}
                          onChange={(e) =>
                            updateDraft((p) => ({ ...p, dhcp: { ...p.dhcp, start: Number(e.target.value) || 0 } }))
                          }
                          className="w-30 max-w-full font-mono text-[13px]"
                        />
                      </FormRow>
                      <FormRow
                        label={t("lan.dhcp.limit")}
                        htmlFor="lan-dhcp-limit"
                        hint={t("lan.dhcp.limit_hint", { limit: s.dhcp.limit, end: `${prefix}.${rangeEnd}` })}
                      >
                        <Input
                          id="lan-dhcp-limit"
                          type="number"
                          value={s.dhcp.limit}
                          onChange={(e) =>
                            updateDraft((p) => ({ ...p, dhcp: { ...p.dhcp, limit: Number(e.target.value) || 0 } }))
                          }
                          className="w-30 max-w-full font-mono text-[13px]"
                        />
                      </FormRow>
                      <FormRow label={t("lan.dhcp.lease_time")} htmlFor="lan-dhcp-lease">
                        <Select
                          value={s.dhcp.lease_time}
                          onValueChange={(v) => updateDraft((p) => ({ ...p, dhcp: { ...p.dhcp, lease_time: v } }))}
                        >
                          <SelectTrigger id="lan-dhcp-lease" className="w-40">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="1h">1h</SelectItem>
                            <SelectItem value="12h">12h</SelectItem>
                            <SelectItem value="24h">24h</SelectItem>
                            <SelectItem value="7d">7d</SelectItem>
                          </SelectContent>
                        </Select>
                      </FormRow>
                      <FormRow label={t("lan.dhcp.options")} hint={t("lan.dhcp.options_hint")}>
                        <StringListInput
                          values={s.dhcp.options}
                          onChange={(v) => updateDraft((p) => ({ ...p, dhcp: { ...p.dhcp, options: v } }))}
                          label={t("lan.dhcp.options")}
                          placeholder={t("common.add_ellipsis")}
                          removeLabel={(item) => t("common.remove_item", { item })}
                          addLabel={t("common.add")}
                        />
                      </FormRow>
                    </Section>
                  )}
                </div>
              )}

              {show("active_leases") && (
                <Section title={t("lan.active.title")} desc={s.lan_iface} flush>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-[24%]">{t("lan.col.hostname")}</TableHead>
                        <TableHead className="w-[18%]">{t("lan.col.ipv4")}</TableHead>
                        <TableHead className="w-[26%]">{t("lan.col.mac")}</TableHead>
                        <TableHead className="w-[16%]">{t("lan.col.expires_in")}</TableHead>
                        <TableHead className="w-[16%] text-right">
                          <span className="sr-only">{t("common.actions")}</span>
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {s.active_leases.map((lease) => (
                        <TableRow key={lease.mac}>
                          <TableCell>{lease.hostname ?? <span className="text-muted-foreground">?</span>}</TableCell>
                          <TableCell className="font-mono text-[13px]">{lease.ip}</TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">{lease.mac}</TableCell>
                          <TableCell>
                            {lease.is_static
                              ? t("lan.active.fixed")
                              : lease.expires_s !== null
                                ? formatDuration(lease.expires_s, lang, false)
                                : "—"}
                          </TableCell>
                          <TableCell className="text-right">
                            {lease.is_static ? (
                              <Badge variant="outline">static</Badge>
                            ) : (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                  updateDraft((p) => ({
                                    ...p,
                                    static_leases: [
                                      ...p.static_leases,
                                      {
                                        id: `sl-${Date.now()}`,
                                        hostname: lease.hostname ?? "host",
                                        mac: lease.mac,
                                        ip: lease.ip,
                                        lease_time: p.dhcp.lease_time,
                                        tag: null,
                                        status: "pending",
                                      },
                                    ],
                                    active_leases: p.active_leases.map((a) =>
                                      a.mac === lease.mac ? { ...a, is_static: true } : a,
                                    ),
                                  }));
                                  toast.success(t("lan.active.fixed_added", { ip: lease.ip }));
                                }}
                              >
                                <Plus />
                                {t("lan.active.fix_ip")}
                              </Button>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Section>
              )}

              {tab === "resolv" && (
                <Section title={t("lan.tab.resolv")} desc={t("lan.resolv.desc")}>
                  <FormRow label={t("lan.resolv.ignore")} hint={t("lan.resolv.ignore_hint")}>
                    <FormCheckbox
                      id="lan-ignore-resolv"
                      checked={s.resolv.ignore_resolv}
                      onChange={(v) => updateDraft((p) => ({ ...p, resolv: { ...p.resolv, ignore_resolv: v } }))}
                      label={t("common.enable")}
                    />
                  </FormRow>
                  <FormRow label={t("lan.resolv.file")} htmlFor="lan-resolv-file">
                    <Input
                      id="lan-resolv-file"
                      value={s.resolv.resolv_file}
                      onChange={(e) => updateDraft((p) => ({ ...p, resolv: { ...p.resolv, resolv_file: e.target.value } }))}
                      className="font-mono text-[13px]"
                    />
                  </FormRow>
                  <FormRow label={t("lan.resolv.hosts_files")}>
                    <StringListInput
                      values={s.resolv.hosts_files}
                      onChange={(v) => updateDraft((p) => ({ ...p, resolv: { ...p.resolv, hosts_files: v } }))}
                      label={t("lan.resolv.hosts_files")}
                      placeholder="/etc/hosts.custom"
                      removeLabel={(item) => t("common.remove_item", { item })}
                      addLabel={t("common.add")}
                    />
                  </FormRow>
                </Section>
              )}

              {tab === "advanced" && (
                <Section title={t("lan.tab.advanced")} desc={t("lan.advanced.desc")}>
                  <FormRow label={t("lan.advanced.log_queries")}>
                    <FormCheckbox
                      id="lan-log-queries"
                      checked={s.advanced.log_queries}
                      onChange={(v) => updateDraft((p) => ({ ...p, advanced: { ...p.advanced, log_queries: v } }))}
                      label={t("common.enable")}
                    />
                  </FormRow>
                  <FormRow label={t("lan.advanced.sequential_ip")}>
                    <FormCheckbox
                      id="lan-seq-ip"
                      checked={s.advanced.sequential_ip}
                      onChange={(v) => updateDraft((p) => ({ ...p, advanced: { ...p.advanced, sequential_ip: v } }))}
                      label={t("common.enable")}
                    />
                  </FormRow>
                  <FormRow label={t("lan.advanced.max_leases")} htmlFor="lan-max-leases">
                    <Input
                      id="lan-max-leases"
                      type="number"
                      value={s.advanced.max_leases}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          advanced: { ...p.advanced, max_leases: Number(e.target.value) || 0 },
                        }))
                      }
                      className="w-30 max-w-full font-mono text-[13px]"
                    />
                  </FormRow>
                </Section>
              )}

              <Alert variant="warning">
                <AlertTriangle />
                <AlertTitle>{t("lan.apply_warning_title")}</AlertTitle>
                <AlertDescription>{t("lan.apply_warning_desc")}</AlertDescription>
              </Alert>

              <Savebar
                unapplied={s.unapplied}
                dirty={dirty}
                saving={saveMut.isPending}
                applying={applyMut.isPending}
                onReset={() => resetMut.mutate()}
                onSave={() => saveMut.mutate(s)}
                onSaveAndApply={() => applyMut.mutate(s)}
              />

              <StaticLeaseDialog
                open={leaseOpen}
                onOpenChange={setLeaseOpen}
                initial={leaseEdit}
                onSave={(item) => {
                  updateDraft((p) => {
                    const exists = p.static_leases.some((x) => x.id === item.id);
                    return {
                      ...p,
                      static_leases: exists
                        ? p.static_leases.map((x) => (x.id === item.id ? item : x))
                        : [...p.static_leases, item],
                    };
                  });
                }}
              />

              <HostnameDialog
                open={hostOpen}
                onOpenChange={setHostOpen}
                initial={hostEdit}
                onSave={(item) => {
                  updateDraft((p) => {
                    const exists = p.hostnames.some((x) => x.id === item.id);
                    return {
                      ...p,
                      hostnames: exists
                        ? p.hostnames.map((x) => (x.id === item.id ? item : x))
                        : [...p.hostnames, item],
                    };
                  });
                }}
              />
            </>
          );
        }}
      </QueryState>
    </>
  );
}

function StaticLeaseDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial: StaticLease | null;
  onSave: (item: StaticLease) => void;
}) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open ? (
        <StaticLeaseDialogBody
          key={props.initial?.id ?? "new"}
          onOpenChange={props.onOpenChange}
          initial={props.initial}
          onSave={props.onSave}
        />
      ) : null}
    </Dialog>
  );
}

function StaticLeaseDialogBody(props: {
  onOpenChange: (open: boolean) => void;
  initial: StaticLease | null;
  onSave: (item: StaticLease) => void;
}) {
  const { t } = useI18n();
  const [hostname, setHostname] = useState(props.initial?.hostname ?? "");
  const [mac, setMac] = useState(props.initial?.mac ?? "");
  const [ip, setIp] = useState(props.initial?.ip ?? "");
  const [leaseTime, setLeaseTime] = useState(props.initial?.lease_time ?? "infinite");

  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{props.initial ? t("lan.static.edit_title") : t("lan.static.add_title")}</DialogTitle>
      </DialogHeader>
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("lan.col.hostname")}
          <Input value={hostname} onChange={(e) => setHostname(e.target.value)} placeholder="nas" />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("lan.col.mac")}
          <Input value={mac} onChange={(e) => setMac(e.target.value)} placeholder="00:11:32:ab:cd:ef" className="font-mono" />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("lan.col.ipv4")}
          <Input value={ip} onChange={(e) => setIp(e.target.value)} placeholder="10.0.0.20" className="font-mono" />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("lan.col.lease_time")}
          <Input value={leaseTime} onChange={(e) => setLeaseTime(e.target.value)} placeholder="infinite" />
        </label>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => props.onOpenChange(false)}>
          {t("common.cancel")}
        </Button>
        <Button
          type="button"
          disabled={!hostname.trim() || !mac.trim() || !ip.trim()}
          onClick={() => {
            props.onSave({
              id: props.initial?.id ?? `sl-${Date.now()}`,
              hostname: hostname.trim(),
              mac: mac.trim(),
              ip: ip.trim(),
              lease_time: leaseTime.trim() || "infinite",
              tag: props.initial?.tag ?? null,
              status: "pending",
            });
            props.onOpenChange(false);
          }}
        >
          {t("savebar.save")}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

function HostnameDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial: HostnameRecord | null;
  onSave: (item: HostnameRecord) => void;
}) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open ? (
        <HostnameDialogBody
          key={props.initial?.id ?? "new"}
          onOpenChange={props.onOpenChange}
          initial={props.initial}
          onSave={props.onSave}
        />
      ) : null}
    </Dialog>
  );
}

function HostnameDialogBody(props: {
  onOpenChange: (open: boolean) => void;
  initial: HostnameRecord | null;
  onSave: (item: HostnameRecord) => void;
}) {
  const { t } = useI18n();
  const [hostname, setHostname] = useState(props.initial?.hostname ?? "");
  const [ip, setIp] = useState(props.initial?.ip ?? "");

  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{props.initial ? t("lan.hostnames.edit_title") : t("lan.hostnames.add_title")}</DialogTitle>
      </DialogHeader>
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("lan.col.hostname")}
          <Input value={hostname} onChange={(e) => setHostname(e.target.value)} placeholder="pi.lan" className="font-mono" />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("lan.col.ip_address")}
          <Input value={ip} onChange={(e) => setIp(e.target.value)} placeholder="10.0.0.1" className="font-mono" />
        </label>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => props.onOpenChange(false)}>
          {t("common.cancel")}
        </Button>
        <Button
          type="button"
          disabled={!hostname.trim() || !ip.trim()}
          onClick={() => {
            props.onSave({
              id: props.initial?.id ?? `hn-${Date.now()}`,
              hostname: hostname.trim(),
              ip: ip.trim(),
            });
            props.onOpenChange(false);
          }}
        >
          {t("savebar.save")}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
