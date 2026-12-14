import { postJson, putJson } from "@/api/client.ts";
import { devicesQuery } from "@/api/queries.ts";
import type { DevicesState, LanDevice } from "@/api/types.ts";
import { FormCheckbox, FormRow, FormSwitch, Savebar } from "@/components/form.tsx";
import { PageHeader, Section } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { StatusBadge } from "@/components/status.tsx";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert.tsx";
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
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { formatBytes } from "@/lib/format.ts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Gamepad2, HardDrive, Monitor, Plus, Power, Search, Smartphone, Tv } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

type Filter = "all" | "online" | "new" | "blocked";

const KIND_ICON: Record<LanDevice["kind"], typeof Monitor> = {
  pc: Monitor,
  nas: HardDrive,
  tv: Tv,
  game: Gamepad2,
  phone: Smartphone,
  other: Monitor,
};

export function DevicesPage() {
  const { t, lang } = useI18n();
  const qc = useQueryClient();
  const query = useQuery(devicesQuery);

  const [draft, setDraft] = useState<DevicesState | null>(null);
  const [dirty, setDirty] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [editingId, setEditingId] = useState<string | null>(null);

  const updateDraft = (fn: (prev: DevicesState) => DevicesState) => {
    setDraft((prev) => {
      const base = prev ?? query.data;
      return base ? fn(base) : prev;
    });
    setDirty(true);
  };

  const saveMut = useMutation({
    mutationFn: (state: DevicesState) => putJson<DevicesState>("/devices", state),
    onSuccess: (res) => {
      qc.setQueryData(devicesQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.saved"));
    },
  });

  const applyMut = useMutation({
    mutationFn: (state: DevicesState) => postJson<DevicesState>("/devices/apply", state),
    onSuccess: (res) => {
      qc.setQueryData(devicesQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.applied"));
    },
  });

  const resetMut = useMutation({
    mutationFn: () => postJson<DevicesState>("/devices/reset"),
    onSuccess: (res) => {
      qc.setQueryData(devicesQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.reset_done"));
    },
  });

  return (
    <>
      <PageHeader title={t("devices.title")} subtitle={t("devices.subtitle")} />

      <QueryState query={query} skeleton={420}>
        {(serverData) => {
          const s = draft ?? serverData;
          const q = search.trim().toLowerCase();
          const filtered = s.devices.filter((dev) => {
            if (filter === "online" && dev.status === "offline") return false;
            if (filter === "new" && dev.status !== "new") return false;
            if (filter === "blocked" && dev.internet) return false;
            if (!q) return true;
            return (
              dev.name.toLowerCase().includes(q) ||
              dev.ip.toLowerCase().includes(q) ||
              dev.mac.toLowerCase().includes(q) ||
              dev.vendor.toLowerCase().includes(q)
            );
          });
          const editing = editingId ? s.devices.find((d) => d.id === editingId) ?? null : null;

          return (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[240px] flex-1">
                  <Search className="pointer-events-none absolute top-2.5 left-3 size-3.5 text-muted-foreground" />
                  <Input
                    aria-label={t("devices.search_label")}
                    placeholder={t("devices.search_placeholder")}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="pl-8"
                  />
                </div>
                <Tabs value={filter} onValueChange={(v) => setFilter(v as Filter)}>
                  <TabsList className="h-auto flex-wrap">
                    <TabsTrigger value="all">
                      {t("devices.filter.all")} {s.devices.length}
                    </TabsTrigger>
                    <TabsTrigger value="online">
                      Online {s.devices.filter((d) => d.status !== "offline").length}
                    </TabsTrigger>
                    <TabsTrigger value="new">
                      {t("devices.filter.new")} {s.devices.filter((d) => d.status === "new").length}
                    </TabsTrigger>
                    <TabsTrigger value="blocked">
                      {t("devices.filter.blocked")} {s.devices.filter((d) => !d.internet).length}
                    </TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>

              {s.new_alert ? (
                <Alert variant="warning">
                  <AlertTriangle />
                  <AlertTitle>
                    {t("devices.new_alert.title", { name: s.new_alert.name, vendor: s.new_alert.vendor })}
                  </AlertTitle>
                  <AlertDescription>{t("devices.new_alert.desc", { time: s.new_alert.seen_at })}</AlertDescription>
                </Alert>
              ) : null}

              <Section
                title={t("devices.table.title")}
                desc={t("devices.table.desc")}
                flush
                actions={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const id = `dev-${Date.now()}`;
                      updateDraft((p) => ({
                        ...p,
                        devices: [
                          ...p.devices,
                          {
                            id,
                            name: "new-device",
                            vendor: "Manual",
                            kind: "other",
                            ip: "10.0.0.99",
                            mac: "00:00:00:00:00:00",
                            is_static: false,
                            status: "offline",
                            today_b: 0,
                            internet: true,
                            schedule_label: null,
                            outbound: "auto",
                            dns_filter: "default",
                            quota: "",
                            notify_first_online: false,
                          },
                        ],
                      }));
                      setEditingId(id);
                    }}
                  >
                    <Plus />
                    {t("devices.add_manual")}
                  </Button>
                }
              >
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[24%]">{t("devices.col.device")}</TableHead>
                      <TableHead className="w-[14%]">IP</TableHead>
                      <TableHead className="w-[15%]">MAC</TableHead>
                      <TableHead className="w-[10%]">{t("lan.col.status")}</TableHead>
                      <TableHead className="w-[8%] text-right">{t("devices.col.today")}</TableHead>
                      <TableHead className="w-[6%]">{t("devices.col.internet")}</TableHead>
                      <TableHead className="w-[11%]">{t("devices.col.schedule")}</TableHead>
                      <TableHead className="w-[12%] text-right">
                        <span className="sr-only">{t("common.actions")}</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((dev) => {
                      const Icon = KIND_ICON[dev.kind];
                      const isNew = dev.status === "new";
                      return (
                        <TableRow key={dev.id} className={isNew ? "bg-warning-background/60" : undefined}>
                          <TableCell>
                            <div className="flex items-center gap-2.5">
                              <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
                                <Icon className="size-4 text-foreground" />
                              </div>
                              <div className="flex min-w-0 flex-col">
                                <span className="truncate font-medium">{dev.name}</span>
                                <span className="truncate text-xs text-muted-foreground">{dev.vendor}</span>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-[13px]">{dev.ip}</span>
                              {dev.is_static ? <Badge variant="outline">static</Badge> : null}
                            </div>
                          </TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">{dev.mac}</TableCell>
                          <TableCell>
                            <StatusBadge health={dev.status === "online" ? "ok" : dev.status === "new" ? "warn" : "off"}>
                              {isNew ? t("devices.status.new") : dev.status}
                            </StatusBadge>
                          </TableCell>
                          <TableCell className="text-right">{formatBytes(dev.today_b, lang)}</TableCell>
                          <TableCell>
                            <FormSwitch
                              checked={dev.internet}
                              label={dev.name}
                              onChange={(v) =>
                                updateDraft((p) => ({
                                  ...p,
                                  devices: p.devices.map((x) => (x.id === dev.id ? { ...x, internet: v } : x)),
                                }))
                              }
                            />
                          </TableCell>
                          <TableCell>
                            {dev.schedule_label ? (
                              <Badge variant="outline">{dev.schedule_label}</Badge>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="inline-flex gap-1">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => setEditingId(dev.id)}
                              >
                                {t("common.edit")}
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="icon-sm"
                                aria-label={t("devices.wol", { name: dev.name })}
                                onClick={() => toast.success(t("devices.wol_sent", { name: dev.name }))}
                              >
                                <Power />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </Section>

              <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditingId(null)}>
                {editing ? (
                  <DeviceEditorModal
                    key={editing.id}
                    device={editing}
                    onCancel={() => setEditingId(null)}
                    onSave={(updated) => {
                      updateDraft((p) => ({
                        ...p,
                        devices: p.devices.map((x) => (x.id === updated.id ? updated : x)),
                      }));
                      setEditingId(null);
                    }}
                  />
                ) : null}
              </Dialog>

              <Section title={t("devices.defaults.title")}>
                <FormRow label={t("devices.defaults.unknown")} htmlFor="dev-unknown-policy">
                  <Select
                    value={s.defaults.unknown_policy}
                    onValueChange={(v) =>
                      updateDraft((p) => ({
                        ...p,
                        defaults: { ...p.defaults, unknown_policy: v as DevicesState["defaults"]["unknown_policy"] },
                      }))
                    }
                  >
                    <SelectTrigger id="dev-unknown-policy" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="allow">{t("devices.defaults.policy.allow")}</SelectItem>
                      <SelectItem value="approve">{t("devices.defaults.policy.approve")}</SelectItem>
                      <SelectItem value="guest">{t("devices.defaults.policy.guest")}</SelectItem>
                    </SelectContent>
                  </Select>
                </FormRow>
                <FormRow label={t("devices.defaults.notify_new")}>
                  <FormCheckbox
                    id="dev-notify-new"
                    checked={s.defaults.notify_new}
                    onChange={(v) =>
                      updateDraft((p) => ({ ...p, defaults: { ...p.defaults, notify_new: v } }))
                    }
                    label={t("common.enable")}
                  />
                </FormRow>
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

function DeviceEditorModal(props: {
  device: LanDevice;
  onCancel: () => void;
  onSave: (dev: LanDevice) => void;
}) {
  const { t } = useI18n();
  const [local, setLocal] = useState<LanDevice>(props.device);

  return (
    <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>{t("devices.editor.title", { name: props.device.name })}</DialogTitle>
        <DialogDescription>
          {props.device.mac} · {props.device.vendor}
        </DialogDescription>
      </DialogHeader>
      <div className="py-1">
        <FormRow label={t("firewall.col.name")} htmlFor="de-name">
          <Input id="de-name" value={local.name} onChange={(e) => setLocal({ ...local, name: e.target.value })} />
        </FormRow>
        <FormRow label={t("devices.editor.kind")} htmlFor="de-kind">
          <Select value={local.kind} onValueChange={(v) => setLocal({ ...local, kind: v as LanDevice["kind"] })}>
            <SelectTrigger id="de-kind" className="w-52">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="pc">PC</SelectItem>
              <SelectItem value="phone">Phone</SelectItem>
              <SelectItem value="tv">TV</SelectItem>
              <SelectItem value="game">Game Console</SelectItem>
              <SelectItem value="nas">NAS</SelectItem>
              <SelectItem value="other">IoT / Other</SelectItem>
            </SelectContent>
          </Select>
        </FormRow>
        <FormRow label="Fixed IP">
          <div className="flex flex-wrap items-center gap-3">
            <Input
              aria-label="Fixed IP"
              value={local.ip}
              onChange={(e) => setLocal({ ...local, ip: e.target.value })}
              className="w-40 font-mono text-[13px]"
            />
            <FormCheckbox
              id="de-static"
              checked={local.is_static}
              onChange={(v) => setLocal({ ...local, is_static: v })}
              label={t("devices.editor.fix_ip")}
            />
          </div>
        </FormRow>
        <FormRow label={t("devices.editor.outbound")} htmlFor="de-outbound">
          <Select value={local.outbound} onValueChange={(v) => setLocal({ ...local, outbound: v })}>
            <SelectTrigger id="de-outbound" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">{t("devices.editor.outbound.auto")}</SelectItem>
              <SelectItem value="uplink">uplink only</SelectItem>
              <SelectItem value="tailscale">Tailscale exit node</SelectItem>
            </SelectContent>
          </Select>
        </FormRow>
        <FormRow label="DNS filtering" htmlFor="de-dns">
          <Select
            value={local.dns_filter}
            onValueChange={(v) => setLocal({ ...local, dns_filter: v as LanDevice["dns_filter"] })}
          >
            <SelectTrigger id="de-dns" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="default">Default</SelectItem>
              <SelectItem value="strict">Strict (Adblock + Adult)</SelectItem>
              <SelectItem value="none">None</SelectItem>
            </SelectContent>
          </Select>
        </FormRow>
        <FormRow label="Quota" htmlFor="de-quota">
          <Input
            id="de-quota"
            value={local.quota}
            onChange={(e) => setLocal({ ...local, quota: e.target.value })}
            placeholder="60 GB / month"
            className="w-52"
          />
        </FormRow>
        <FormRow label={t("devices.editor.notify_first")}>
          <FormCheckbox
            id="de-notify"
            checked={local.notify_first_online}
            onChange={(v) => setLocal({ ...local, notify_first_online: v })}
            label={t("common.enable")}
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
