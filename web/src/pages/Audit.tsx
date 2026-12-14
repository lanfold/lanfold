import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, RotateCcw } from "lucide-react";
import { postJson, putJson } from "@/api/client.ts";
import { auditQuery } from "@/api/queries.ts";
import type { AuditState } from "@/api/types.ts";
import { QueryState } from "@/components/QueryState.tsx";
import { FormCheckbox, FormRow, Savebar } from "@/components/form.tsx";
import { KeyValues, PageHeader, Section } from "@/components/page.tsx";
import { StatusBadge } from "@/components/status.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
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

export function AuditPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const q = useQuery(auditQuery);

  const [search, setSearch] = useState("");
  const [userFilter, setUserFilter] = useState("all");
  const [sectionFilter, setSectionFilter] = useState("all");
  const [configOnly, setConfigOnly] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draftSettings, setDraftSettings] = useState<AuditState["settings"] | null>(null);

  const data = q.data;
  const settings = draftSettings ?? data?.settings;
  const dirty = draftSettings !== null;

  const updateSettings = (fn: (cur: AuditState["settings"]) => AuditState["settings"]) => {
    setDraftSettings((prev) => {
      const base = prev ?? data?.settings;
      return base ? fn(base) : prev;
    });
  };

  const saveMut = useMutation({
    mutationFn: (body: AuditState["settings"]) => putJson<AuditState>("/audit/settings", body),
    onSuccess: (next) => {
      qc.setQueryData(auditQuery.queryKey, next);
      setDraftSettings(null);
    },
  });

  const rollbackMut = useMutation({
    mutationFn: (snapshotId: number) =>
      postJson<AuditState>("/audit/rollback", { snapshot_id: snapshotId }),
    onSuccess: (next) => qc.setQueryData(auditQuery.queryKey, next),
  });

  const filtered = useMemo(() => {
    if (!data) return [];
    const ql = search.trim().toLowerCase();
    return data.entries.filter((e) => {
      if (userFilter !== "all" && e.user !== userFilter) return false;
      if (sectionFilter !== "all" && e.section !== sectionFilter) return false;
      if (configOnly && !e.is_config_change) return false;
      if (
        ql &&
        !e.action.toLowerCase().includes(ql) &&
        !e.target.toLowerCase().includes(ql) &&
        !e.user.toLowerCase().includes(ql)
      ) {
        return false;
      }
      return true;
    });
  }, [data, search, userFilter, sectionFilter, configOnly]);

  const activeEntry = useMemo(() => {
    if (filtered.length === 0) return null;
    return filtered.find((e) => e.id === selectedId) ?? filtered[0] ?? null;
  }, [filtered, selectedId]);

  const usersList = useMemo(
    () => (data ? Array.from(new Set(data.entries.map((e) => e.user))) : []),
    [data],
  );
  const sectionsList = useMemo(
    () => (data ? Array.from(new Set(data.entries.map((e) => e.section))) : []),
    [data],
  );

  const exportCsv = () => {
    if (!data) return;
    const header = "time,user,ip,via,section,action,target,result\n";
    const rows = filtered
      .map((e) => [e.time, e.user, e.ip, e.via, e.section, e.action, e.target, e.result].join(","))
      .join("\n");
    const blob = new Blob([header + rows], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "audit-log.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("nav.audit")}
        subtitle={t("audit.subtitle")}
        actions={
          <Button variant="outline" size="sm" onClick={exportCsv} disabled={!data}>
            <Download className="mr-1.5 h-3.5 w-3.5" />
            {t("audit.exportCsv")}
          </Button>
        }
      />

      <QueryState query={q} skeleton={420}>
        {(d) =>
          settings ? (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("audit.searchPlaceholder")}
                  className="w-60"
                />
                <select
                  value={userFilter}
                  onChange={(e) => setUserFilter(e.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                  aria-label={t("audit.filterUser")}
                >
                  <option value="all">{t("audit.allUsers")}</option>
                  {usersList.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
                <select
                  value={sectionFilter}
                  onChange={(e) => setSectionFilter(e.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                  aria-label={t("audit.filterSection")}
                >
                  <option value="all">{t("audit.allSections")}</option>
                  {sectionsList.map((sec) => (
                    <option key={sec} value={sec}>
                      {sec}
                    </option>
                  ))}
                </select>
                <FormCheckbox
                  id="audit-config-only"
                  label={t("audit.configOnly")}
                  checked={configOnly}
                  onChange={setConfigOnly}
                />
              </div>

              <div className="rounded-lg border border-border bg-card">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("audit.colTime")}</TableHead>
                      <TableHead>{t("audit.colWho")}</TableHead>
                      <TableHead>{t("audit.colSection")}</TableHead>
                      <TableHead>{t("audit.colAction")}</TableHead>
                      <TableHead>{t("audit.colTarget")}</TableHead>
                      <TableHead>{t("audit.colResult")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((e) => (
                      <TableRow
                        key={e.id}
                        onClick={() => setSelectedId(e.id)}
                        className={cn(
                          "cursor-pointer",
                          activeEntry?.id === e.id ? "bg-muted/60" : undefined,
                        )}
                      >
                        <TableCell className="font-mono text-xs">{e.time}</TableCell>
                        <TableCell>
                          <div className="text-sm font-medium">{e.user}</div>
                          <div className="font-mono text-xs text-muted-foreground">
                            {e.ip} · {e.via}
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant="secondary">{e.section}</Badge>
                        </TableCell>
                        <TableCell className="font-mono text-xs">{e.action}</TableCell>
                        <TableCell className="font-mono text-xs">{e.target}</TableCell>
                        <TableCell>
                          <StatusBadge
                            health={e.result === "ok" ? "ok" : e.result === "denied" ? "warn" : "bad"}
                          >
                            {e.result}
                          </StatusBadge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <div className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
                  {t("audit.showingCount", { shown: filtered.length, total: d.total_count })}
                </div>
              </div>

              <div className="grid gap-6 lg:grid-cols-2">
                <Section
                  title={t("audit.detailsTitle")}
                  actions={
                    activeEntry?.snapshot_id !== undefined ? (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={rollbackMut.isPending}
                        onClick={() => {
                          if (activeEntry.snapshot_id !== undefined) {
                            rollbackMut.mutate(activeEntry.snapshot_id);
                          }
                        }}
                      >
                        <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                        {t("audit.rollback", { id: activeEntry.snapshot_id })}
                      </Button>
                    ) : null
                  }
                >
                  {activeEntry ? (
                    <div className="space-y-4 py-2">
                      <KeyValues
                        rows={[
                          [t("audit.colTime"), activeEntry.time],
                          [t("audit.colWho"), activeEntry.user],
                          [t("audit.from"), `${activeEntry.ip} (${activeEntry.via})`],
                          [t("audit.session"), activeEntry.session_id],
                        ]}
                      />
                      {activeEntry.diff ? (
                        <pre className="overflow-x-auto rounded-md border border-border bg-muted/50 p-3 font-mono text-xs leading-relaxed">
                          {activeEntry.diff}
                        </pre>
                      ) : null}
                    </div>
                  ) : null}
                </Section>

                <Section title={t("audit.settingsTitle")}>
                  <div className="py-1">
                    <FormRow label={t("audit.retention")} htmlFor="audit-retention">
                      <select
                        id="audit-retention"
                        value={settings.retention}
                        onChange={(e) =>
                          updateSettings((cur) => ({ ...cur, retention: e.target.value }))
                        }
                        className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                      >
                        <option value="30d">30 days</option>
                        <option value="90d">90 days</option>
                        <option value="365d">365 days</option>
                      </select>
                    </FormRow>
                    <div className="space-y-2.5 py-2">
                      <div>
                        <FormCheckbox
                          id="audit-record-terminal"
                          label={t("audit.recordTerminal")}
                          checked={settings.record_terminal}
                          onChange={(v) =>
                            updateSettings((cur) => ({ ...cur, record_terminal: v }))
                          }
                        />
                      </div>
                      <div>
                        <FormCheckbox
                          id="audit-remote-syslog"
                          label={t("audit.remoteSyslog")}
                          checked={settings.remote_syslog}
                          onChange={(v) =>
                            updateSettings((cur) => ({ ...cur, remote_syslog: v }))
                          }
                        />
                      </div>
                      <div>
                        <FormCheckbox
                          id="audit-append-only"
                          label={t("audit.appendOnly")}
                          checked={settings.append_only}
                          onChange={(v) =>
                            updateSettings((cur) => ({ ...cur, append_only: v }))
                          }
                        />
                      </div>
                    </div>
                  </div>
                </Section>
              </div>

              <Savebar
                unapplied={0}
                dirty={dirty}
                saving={saveMut.isPending}
                applying={false}
                onSave={() => saveMut.mutate(settings)}
                onSaveAndApply={() => saveMut.mutate(settings)}
                onReset={() => setDraftSettings(null)}
              />
            </>
          ) : null
        }
      </QueryState>
    </div>
  );
}
