import { postJson, putJson } from "@/api/client.ts";
import { startupQuery } from "@/api/queries.ts";
import type { StartupState } from "@/api/types.ts";
import { FormSwitch } from "@/components/form.tsx";
import { PageHeader, Section } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { StatusBadge } from "@/components/status.tsx";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs.tsx";
import { Textarea } from "@/components/ui/textarea.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, Play, RefreshCw, Square } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

type Tab = "services" | "timers" | "cron" | "local";

export function StartupPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const query = useQuery(startupQuery);
  const [tab, setTab] = useState<Tab>("services");
  const [cronDraft, setCronDraft] = useState<string | null>(null);
  const [localDraft, setLocalDraft] = useState<string | null>(null);

  const svcMut = useMutation({
    mutationFn: (vars: { unit: string; action: "start" | "stop" | "restart" }) =>
      postJson<StartupState>(`/system/startup/${vars.unit}/${vars.action}`),
    onSuccess: (res) => {
      qc.setQueryData(startupQuery.queryKey, res);
      toast.success(t("startup.svc_updated"));
    },
  });

  const saveMut = useMutation({
    mutationFn: (next: StartupState) => putJson<StartupState>("/system/startup", next),
    onSuccess: (res) => {
      qc.setQueryData(startupQuery.queryKey, res);
      setCronDraft(null);
      setLocalDraft(null);
      toast.success(t("savebar.saved"));
    },
  });

  const showAll = tab === "services";

  return (
    <>
      <PageHeader title="Startup & Tasks" subtitle={t("startup.subtitle")} />

      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
        <TabsList className="h-auto flex-wrap justify-start">
          <TabsTrigger value="services">Services</TabsTrigger>
          <TabsTrigger value="timers">Timers</TabsTrigger>
          <TabsTrigger value="cron">Scheduled tasks (cron)</TabsTrigger>
          <TabsTrigger value="local">Local startup</TabsTrigger>
        </TabsList>
      </Tabs>

      <QueryState query={query} skeleton={420}>
        {(d) => (
          <>
            {showAll && (
              <Section
                title="Services"
                desc={t("startup.svc.desc", { manager: d.manager })}
                flush
                actions={
                  <Button type="button" variant="outline" size="sm" onClick={() => toast.info(`Total units: ${d.total_units}`)}>
                    {t("startup.show_all", { n: d.total_units })}
                  </Button>
                }
              >
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[22%]">Unit</TableHead>
                      <TableHead className="w-[30%]">{t("startup.col.desc")}</TableHead>
                      <TableHead className="w-[13%]">{t("lan.col.status")}</TableHead>
                      <TableHead className="w-[9%]">{t("startup.col.boot")}</TableHead>
                      <TableHead className="w-[26%] text-right">
                        <span className="sr-only">{t("common.actions")}</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {d.services.map((svc) => (
                      <TableRow key={svc.unit}>
                        <TableCell className="font-mono text-[13px]">{svc.unit}</TableCell>
                        <TableCell className="text-[13px] text-muted-foreground">{svc.desc}</TableCell>
                        <TableCell>
                          <StatusBadge health={svc.running ? "ok" : "off"}>
                            {svc.running ? "running" : "inactive"}
                          </StatusBadge>
                        </TableCell>
                        <TableCell>
                          <FormSwitch
                            checked={svc.enabled}
                            label={svc.unit}
                            onChange={(v) =>
                              saveMut.mutate({
                                ...d,
                                services: d.services.map((x) => (x.unit === svc.unit ? { ...x, enabled: v } : x)),
                              })
                            }
                          />
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="inline-flex gap-1">
                            {svc.running ? (
                              <>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => svcMut.mutate({ unit: svc.unit, action: "restart" })}
                                >
                                  <RefreshCw />
                                  Restart
                                </Button>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => svcMut.mutate({ unit: svc.unit, action: "stop" })}
                                >
                                  <Square />
                                  Stop
                                </Button>
                              </>
                            ) : (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => svcMut.mutate({ unit: svc.unit, action: "start" })}
                              >
                                <Play />
                                Start
                              </Button>
                            )}
                            <Button type="button" variant="outline" size="sm" asChild>
                              <Link to="/logs">Logs</Link>
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Section>
            )}

            {(showAll || tab === "timers") && (
              <Section title="Timers" desc="systemd timers" flush>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Timer</TableHead>
                      <TableHead>{t("startup.timers.schedule")}</TableHead>
                      <TableHead>{t("startup.timers.last")}</TableHead>
                      <TableHead>{t("startup.timers.next")}</TableHead>
                      <TableHead className="text-right">
                        <span className="sr-only">{t("common.actions")}</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {d.timers.map((tm) => (
                      <TableRow key={tm.name}>
                        <TableCell className="font-mono text-[13px]">{tm.name}</TableCell>
                        <TableCell>{tm.schedule}</TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1.5">
                            <span>{tm.last}</span>
                            <StatusBadge health={tm.ok ? "ok" : "bad"}>{tm.ok ? "ok" : "fail"}</StatusBadge>
                          </div>
                        </TableCell>
                        <TableCell>{tm.next}</TableCell>
                        <TableCell className="text-right">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => toast.success(t("startup.timer_ran", { name: tm.name }))}
                          >
                            <Play />
                            {t("startup.run_now")}
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Section>
            )}

            {(showAll || tab === "cron") && (
              <Section
                title="Scheduled tasks"
                desc="root crontab"
                flush
                actions={
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => saveMut.mutate({ ...d, crontab: cronDraft ?? d.crontab })}
                  >
                    {t("savebar.save")}
                  </Button>
                }
              >
                <Textarea
                  aria-label="crontab"
                  value={cronDraft ?? d.crontab}
                  onChange={(e) => setCronDraft(e.target.value)}
                  rows={5}
                  className="rounded-none border-0 px-5 py-3.5 font-mono text-[12.5px] leading-relaxed focus-visible:ring-0"
                />
              </Section>
            )}

            {tab === "local" && (
              <Section
                title="Local startup"
                desc="/etc/rc.local"
                flush
                actions={
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => saveMut.mutate({ ...d, local_startup: localDraft ?? d.local_startup })}
                  >
                    {t("savebar.save")}
                  </Button>
                }
              >
                <Textarea
                  aria-label="rc.local"
                  value={localDraft ?? d.local_startup}
                  onChange={(e) => setLocalDraft(e.target.value)}
                  rows={6}
                  className="rounded-none border-0 px-5 py-3.5 font-mono text-[12.5px] leading-relaxed focus-visible:ring-0"
                />
              </Section>
            )}

            <Alert variant="warning">
              <AlertTriangle />
              <AlertTitle>{t("startup.warning_title")}</AlertTitle>
              <AlertDescription>{t("startup.warning_desc")}</AlertDescription>
            </Alert>
          </>
        )}
      </QueryState>
    </>
  );
}
