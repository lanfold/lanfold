import { ApiFailure, postJson } from "@/api/client.ts";
import { processesQuery } from "@/api/queries.ts";
import type { ProcessInfo, Signal } from "@/api/types.ts";
import { PageHeader, Section, Stat } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { Toggle } from "@/components/ui/toggle.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { formatBytes } from "@/lib/format.ts";
import { cn } from "@/lib/utils.ts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDeferredValue, useMemo, useState } from "react";
import { toast } from "sonner";

const ALL_OWNERS = "__all__";

export function ProcessesPage() {
  const { t, tDynamic, lang } = useI18n();
  const qc = useQueryClient();
  const [paused, setPaused] = useState(false);
  const [owner, setOwner] = useState(ALL_OWNERS);
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search).trim().toLowerCase();
  const [confirmKill, setConfirmKill] = useState<ProcessInfo | null>(null);
  const result = useQuery(processesQuery(paused));

  const send = useMutation({
    mutationFn: (v: { pid: number; signal: Signal }) => postJson(`/processes/${v.pid}/signal`, { signal: v.signal }),
    onSuccess: (_d, v) => {
      toast.success(t("processes.sent", { signal: v.signal, pid: v.pid }));
      void qc.invalidateQueries({ queryKey: ["processes"] });
    },
    onError: (err) => {
      // Errors stay until dismissed (design: Toasts).
      toast.error(err instanceof ApiFailure && err.body ? tDynamic(err.body.message_key) : t("error.network"), {
        duration: Infinity,
      });
    },
  });

  const owners = useMemo(() => [...new Set((result.data?.processes ?? []).map((p) => p.owner))].sort(), [result.data]);
  const rows = useMemo(
    () =>
      (result.data?.processes ?? [])
        .filter((p) => owner === ALL_OWNERS || p.owner === owner)
        .filter((p) => !deferredSearch || `${p.pid} ${p.command}`.toLowerCase().includes(deferredSearch))
        .sort((a, b) => b.cpu - a.cpu || a.pid - b.pid),
    [result.data, owner, deferredSearch],
  );

  return (
    <>
      <PageHeader
        title={t("processes.title")}
        subtitle={t("processes.subtitle")}
        actions={
          <Toggle variant="outline" size="sm" pressed={!paused} onPressedChange={(p) => setPaused(!p)}>
            <span aria-hidden="true" className={cn("size-1.5 rounded-full", paused ? "bg-off" : "animate-pulse bg-success")} />
            {paused ? t("processes.resume") : t("processes.auto")}
          </Toggle>
        }
      />

      <QueryState query={result} skeleton={420}>
        {(r) => (
          <>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-3.5">
              <Stat
                label={t("processes.stat.cpu")}
                value={`${r.summary.cpu_percent}%`}
                sub={t("processes.stat.cpu_sub", { user: r.summary.user, sys: r.summary.sys, iowait: r.summary.iowait })}
              />
              <Stat
                label={t("processes.stat.count")}
                value={String(r.summary.count)}
                sub={t("processes.stat.count_sub", { running: r.summary.running, sleeping: r.summary.sleeping })}
              />
              <Stat
                label={t("processes.stat.containers")}
                value={formatBytes(r.summary.container_mem_b, lang)}
                sub={t("processes.stat.containers_sub", { n: r.summary.containers })}
              />
              {r.summary.top ? (
                <Stat
                  label={t("processes.stat.top")}
                  value={r.summary.top.name}
                  sub={t("processes.stat.top_sub", { cpu: r.summary.top.cpu, mem: r.summary.top.mem })}
                />
              ) : null}
            </div>

            <Section
              title={t("processes.title")}
              desc={t("processes.summary", { count: r.summary.count, threads: r.summary.threads })}
              flush
              actions={
                <>
                  <Select value={owner} onValueChange={setOwner}>
                    <SelectTrigger size="sm" className="w-36" aria-label={t("processes.col.owner")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value={ALL_OWNERS}>{t("processes.owner_all")}</SelectItem>
                        {owners.map((o) => (
                          <SelectItem key={o} value={o}>
                            {o}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  <Input
                    type="search"
                    className="h-[30px] w-52 text-[13px]"
                    placeholder={t("processes.search")}
                    aria-label={t("processes.search")}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </>
              }
            >
              {rows.length === 0 ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>{t("processes.empty")}</EmptyTitle>
                  </EmptyHeader>
                </Empty>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-5">{t("processes.col.pid")}</TableHead>
                      <TableHead>{t("processes.col.owner")}</TableHead>
                      <TableHead>{t("processes.col.command")}</TableHead>
                      <TableHead className="text-right">{t("processes.col.cpu")}</TableHead>
                      <TableHead className="text-right">{t("processes.col.mem")}</TableHead>
                      <TableHead className="pr-5 text-right">{t("processes.col.actions")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((p) => (
                      <TableRow key={p.pid}>
                        <TableCell className="pl-5 font-mono text-[13px]">{p.pid}</TableCell>
                        <TableCell>{p.owner}</TableCell>
                        <TableCell className="max-w-[28rem] truncate font-mono text-[13px]" title={p.command}>
                          {p.command}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{p.cpu.toFixed(1)}%</TableCell>
                        <TableCell className="text-right tabular-nums">{p.mem.toFixed(1)}%</TableCell>
                        <TableCell className="pr-5">
                          <div className="flex justify-end gap-1">
                            <Button
                              variant="outline"
                              size="xs"
                              disabled={send.isPending}
                              onClick={() => send.mutate({ pid: p.pid, signal: "HUP" })}
                            >
                              HUP
                            </Button>
                            <Button
                              variant="outline"
                              size="xs"
                              disabled={send.isPending}
                              onClick={() => send.mutate({ pid: p.pid, signal: "TERM" })}
                            >
                              Term
                            </Button>
                            <Button
                              variant="outline"
                              size="xs"
                              className="border-danger-border text-danger-foreground hover:bg-danger-background"
                              disabled={send.isPending}
                              onClick={() => setConfirmKill(p)}
                            >
                              Kill
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Section>
            <p className="text-[13px] text-muted-foreground">{t("processes.hint")}</p>
          </>
        )}
      </QueryState>

      <AlertDialog open={confirmKill !== null} onOpenChange={(open) => !open && setConfirmKill(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("processes.confirm.title", { signal: "SIGKILL", pid: confirmKill?.pid ?? "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              <span className="mb-2 block font-mono text-xs break-all">{confirmKill?.command}</span>
              {t("processes.confirm.kill")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("processes.confirm.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (confirmKill) send.mutate({ pid: confirmKill.pid, signal: "KILL" });
                setConfirmKill(null);
              }}
            >
              Kill
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
