import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Pause, Play, Plus, RefreshCw, Upload } from "lucide-react";
import { postJson } from "@/api/client.ts";
import { fleetQuery } from "@/api/queries.ts";
import type { FleetState } from "@/api/types.ts";
import { QueryState } from "@/components/QueryState.tsx";
import { FormCheckbox, FormRow } from "@/components/form.tsx";
import { Meter, PageHeader, Section, Stat } from "@/components/page.tsx";
import { StatusBadge, StatusDot } from "@/components/status.tsx";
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { cn } from "@/lib/utils.ts";

type FilterKey = "all" | "home" | "office" | "vehicles" | "offline" | "needs_update";

export function FleetPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const q = useQuery(fleetQuery);

  const [filter, setFilter] = useState<FilterKey>("all");
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newGroup, setNewGroup] = useState("vehicles");
  const [newTemplate, setNewTemplate] = useState("vehicle-4g");

  const actionMut = useMutation({
    mutationFn: (body: {
      action: string;
      ids?: string[];
      template?: string;
      on_fail?: "pause" | "rollback" | "continue";
      paused?: boolean;
    }) => postJson<FleetState>("/fleet/action", body),
    onSuccess: (next) => qc.setQueryData(fleetQuery.queryKey, next),
  });

  const addMut = useMutation({
    mutationFn: (body: { name: string; group: string; template: string }) =>
      postJson<FleetState>("/fleet/machines", body),
    onSuccess: (next) => {
      qc.setQueryData(fleetQuery.queryKey, next);
      setAddOpen(false);
      setNewName("");
    },
  });

  const data = q.data;
  const filtered = useMemo(() => {
    if (!data) return [];
    return data.machines.filter((m) => {
      if (filter === "home") return m.group === "home";
      if (filter === "office") return m.group === "office";
      if (filter === "vehicles") return m.group === "vehicles";
      if (filter === "offline") return m.status === "offline";
      if (filter === "needs_update") return m.needs_update;
      return true;
    });
  }, [data, filter]);

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    if (selected.size === filtered.length && filtered.length > 0) {
      setSelected(new Set());
    } else {
      setSelected(new Set(filtered.map((m) => m.id)));
    }
  };

  const exportCsv = () => {
    if (!data) return;
    const header = "name,group,status,wan,version,uptime,clients,last_seen,template\n";
    const rows = data.machines
      .map((m) => [m.name, m.group, m.status, m.wan, m.version, m.uptime, m.clients, m.last_seen, m.template].join(","))
      .join("\n");
    const blob = new Blob([header + rows], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "fleet-inventory.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("nav.fleet")}
        subtitle={t("fleet.subtitle")}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={exportCsv} disabled={!data}>
              <Download className="mr-1.5 h-3.5 w-3.5" />
              {t("fleet.exportInventory")}
            </Button>
            <Button size="sm" onClick={() => setAddOpen(true)}>
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              {t("fleet.addMachine")}
            </Button>
          </>
        }
      />

      <QueryState query={q} skeleton={420}>
        {(d) => (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Stat
                label={t("fleet.totalMachines")}
                value={String(d.total_machines)}
                sub={t("fleet.onlineOffline", { online: d.online_machines, offline: d.offline_machines })}
              />
              <Stat
                label={t("fleet.needsUpdate")}
                value={String(d.needs_update)}
                sub={`${d.current_version} → ${d.target_version}`}
              />
              <Stat
                label={t("fleet.openAlerts")}
                value={String(d.open_alerts)}
                sub={d.alerts_summary}
              />
              <Stat label={t("fleet.totalClients")} value={String(d.total_clients)} />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ["all", `${t("fleet.filterAll")} ${d.total_machines}`],
                    ["home", "home 1"],
                    ["office", "office 1"],
                    ["vehicles", "vehicles 40"],
                    ["offline", `${t("fleet.filterOffline")} ${d.offline_machines}`],
                    ["needs_update", `${t("fleet.filterNeedsUpdate")} ${d.needs_update}`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setFilter(key)}
                    className={cn(
                      "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                      filter === key
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-card text-muted-foreground hover:bg-muted",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={selected.size === 0 || actionMut.isPending}
                  onClick={() => actionMut.mutate({ action: "push_template", ids: Array.from(selected) })}
                >
                  <Upload className="mr-1.5 h-3.5 w-3.5" />
                  {t("fleet.pushTemplate")}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={selected.size === 0 || actionMut.isPending}
                  onClick={() => actionMut.mutate({ action: "update", ids: Array.from(selected) })}
                >
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                  {t("fleet.updateSelected")}
                </Button>
              </div>
            </div>

            <div className="rounded-lg border border-border bg-card">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10">
                      <FormCheckbox
                        id="fleet-select-all"
                        checked={filtered.length > 0 && selected.size === filtered.length}
                        onChange={toggleAll}
                        label={t("fleet.selectAll")}
                        srOnlyLabel
                      />
                    </TableHead>
                    <TableHead>{t("fleet.colMachine")}</TableHead>
                    <TableHead>{t("fleet.colStatus")}</TableHead>
                    <TableHead>{t("fleet.colWan")}</TableHead>
                    <TableHead>{t("fleet.colVersion")}</TableHead>
                    <TableHead>{t("fleet.colUptime")}</TableHead>
                    <TableHead>{t("fleet.colTemp")}</TableHead>
                    <TableHead>{t("fleet.colClients")}</TableHead>
                    <TableHead>{t("fleet.colLastSeen")}</TableHead>
                    <TableHead>{t("fleet.colConfig")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((m) => (
                    <TableRow key={m.id}>
                      <TableCell>
                        <FormCheckbox
                          id={`fleet-sel-${m.id}`}
                          checked={selected.has(m.id)}
                          onChange={() => toggleSelect(m.id)}
                          label={m.name}
                          srOnlyLabel
                        />
                      </TableCell>
                      <TableCell>
                        <div className="font-medium">{m.name}</div>
                        <div className="text-xs text-muted-foreground">{m.group}</div>
                      </TableCell>
                      <TableCell>
                        <StatusBadge health={m.status === "online" ? "ok" : "bad"}>
                          {m.status === "online" ? t("common.online") : t("common.offline")}
                        </StatusBadge>
                      </TableCell>
                      <TableCell className="text-sm">{m.wan}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5 font-mono text-xs">
                          <span>{m.version}</span>
                          {m.needs_update ? (
                            <Badge variant="outline" className="border-amber-500/40 text-amber-600 dark:text-amber-400">
                              {d.target_version}
                            </Badge>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className="font-mono text-xs">{m.uptime}</TableCell>
                      <TableCell className="font-mono text-xs">
                        {m.temp_c !== null ? `${m.temp_c}°C` : "—"}
                      </TableCell>
                      <TableCell className="font-mono text-xs">{m.clients}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">{m.last_seen}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5 text-xs">
                          <StatusDot health={m.config_match ? "ok" : "warn"} />
                          <span>{m.config_match ? t("fleet.matchesTemplate") : t("fleet.configDiffers")}</span>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            <div className="grid gap-6 lg:grid-cols-2">
              <Section
                title={t("fleet.rolloutTitle", { version: d.rollout.version })}
                actions={
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={actionMut.isPending}
                    onClick={() => actionMut.mutate({ action: "toggle_pause" })}
                  >
                    {d.rollout.paused ? (
                      <>
                        <Play className="mr-1.5 h-3.5 w-3.5" />
                        {t("fleet.resume")}
                      </>
                    ) : (
                      <>
                        <Pause className="mr-1.5 h-3.5 w-3.5" />
                        {t("fleet.pause")}
                      </>
                    )}
                  </Button>
                }
              >
                <div className="space-y-4 py-2">
                  {d.rollout.waves.map((w) => {
                    const ratio = w.total > 0 ? w.done / w.total : 0;
                    return (
                      <Meter
                        key={w.id}
                        label={w.name}
                        value={w.state}
                        ratio={ratio}
                      />
                    );
                  })}
                  <FormRow label={t("fleet.onFailLabel")} htmlFor="fleet-on-fail">
                    <select
                      id="fleet-on-fail"
                      value={d.rollout.on_fail}
                      onChange={(e) =>
                        actionMut.mutate({
                          action: "set_on_fail",
                          on_fail: e.target.value as FleetState["rollout"]["on_fail"],
                        })
                      }
                      className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                    >
                      <option value="pause">{t("fleet.onFailPause")}</option>
                      <option value="rollback">{t("fleet.onFailRollback")}</option>
                      <option value="continue">{t("fleet.onFailContinue")}</option>
                    </select>
                  </FormRow>
                </div>
              </Section>

              <Section title={t("fleet.templatesTitle")} flush>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("fleet.tplName")}</TableHead>
                      <TableHead>{t("fleet.tplMachines")}</TableHead>
                      <TableHead>{t("fleet.tplUpdated")}</TableHead>
                      <TableHead className="text-right">{t("common.actions")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {d.templates.map((tpl) => (
                      <TableRow key={tpl.id}>
                        <TableCell>
                          <div className="font-mono text-xs font-medium">{tpl.name}</div>
                          <div className="text-xs text-muted-foreground">{tpl.diff_summary}</div>
                        </TableCell>
                        <TableCell className="font-mono text-xs">{tpl.machines}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">{tpl.updated}</TableCell>
                        <TableCell className="text-right">
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={actionMut.isPending}
                            onClick={() =>
                              actionMut.mutate({
                                action: "push_template",
                                ids: d.machines.filter((m) => m.template === tpl.name).map((m) => m.id),
                                template: tpl.name,
                              })
                            }
                          >
                            {t("fleet.push")}
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Section>
            </div>
          </>
        )}
      </QueryState>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("fleet.addMachine")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <FormRow label={t("fleet.colMachine")} htmlFor="add-m-name">
              <Input
                id="add-m-name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="van-15-udn"
              />
            </FormRow>
            <FormRow label={t("fleet.groupLabel")} htmlFor="add-m-group">
              <select
                id="add-m-group"
                value={newGroup}
                onChange={(e) => setNewGroup(e.target.value)}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="vehicles">vehicles</option>
                <option value="home">home</option>
                <option value="office">office</option>
              </select>
            </FormRow>
            <FormRow label={t("fleet.tplName")} htmlFor="add-m-tpl">
              <select
                id="add-m-tpl"
                value={newTemplate}
                onChange={(e) => setNewTemplate(e.target.value)}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="vehicle-4g">vehicle-4g</option>
                <option value="home-repeater">home-repeater</option>
                <option value="office-pppoe">office-pppoe</option>
              </select>
            </FormRow>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              disabled={!newName.trim() || addMut.isPending}
              onClick={() => addMut.mutate({ name: newName, group: newGroup, template: newTemplate })}
            >
              {t("fleet.addMachine")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
