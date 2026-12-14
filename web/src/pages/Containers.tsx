import { postJson } from "@/api/client.ts";
import { containersQuery } from "@/api/queries.ts";
import type { ContainersState } from "@/api/types.ts";
import { FormSwitch } from "@/components/form.tsx";
import { KeyValues, PageHeader, Section, Stat } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { StatusBadge } from "@/components/status.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Progress } from "@/components/ui/progress.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, ExternalLink, Play, RefreshCw, Square, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

type Tab = "containers" | "images" | "volumes" | "networks" | "compose";

export function ContainersPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const query = useQuery(containersQuery);
  const [tab, setTab] = useState<Tab>("containers");
  const [selectedId, setSelectedId] = useState("c-nextapp");
  const [followLogs, setFollowLogs] = useState(true);

  const actionMut = useMutation({
    mutationFn: (vars: { id: string; action: "start" | "stop" | "restart" }) =>
      postJson<ContainersState>(`/containers/${vars.id}/${vars.action}`),
    onSuccess: (res) => {
      qc.setQueryData(containersQuery.queryKey, res);
      toast.success(t("containers.action_done"));
    },
  });

  const pruneMut = useMutation({
    mutationFn: () => postJson<ContainersState>("/containers/prune"),
    onSuccess: (res) => {
      qc.setQueryData(containersQuery.queryKey, res);
      toast.success(t("containers.pruned"));
    },
  });

  return (
    <>
      <PageHeader
        title="Containers"
        subtitle={t("containers.subtitle")}
        actions={
          <Button type="button" variant="outline" size="sm" asChild>
            <a href="https://10.0.0.1:9443" target="_blank" rel="noreferrer">
              <ExternalLink />
              {t("containers.open_portainer")}
            </a>
          </Button>
        }
      />

      <QueryState query={query} skeleton={420}>
        {(d) => {
          const selected = d.containers.find((c) => c.id === selectedId) ?? d.containers[0];

          return (
            <>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-4">
                <Stat
                  label="Containers"
                  value={`${d.summary.running} / ${d.summary.total} running`}
                  sub={`${d.summary.exited} exited`}
                />
                <Stat label={t("containers.stat.cpu")} value={`${d.summary.cpu_pct}%`} sub="of 400%" />
                <Stat label={t("containers.stat.mem")} value={`${d.summary.mem_mb} MB`} sub={`${d.summary.mem_pct}% RAM`} />
                <Stat
                  label="Docker Disk"
                  value={`${d.summary.disk_gb} GB`}
                  sub={`reclaimable ${d.summary.reclaimable_mb} MB`}
                />
              </div>

              <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
                <TabsList className="h-auto flex-wrap justify-start">
                  <TabsTrigger value="containers">Containers</TabsTrigger>
                  <TabsTrigger value="images">Images</TabsTrigger>
                  <TabsTrigger value="volumes">Volumes</TabsTrigger>
                  <TabsTrigger value="networks">Networks</TabsTrigger>
                  <TabsTrigger value="compose">Compose</TabsTrigger>
                </TabsList>
              </Tabs>

              {tab === "containers" && (
                <>
                  <Section
                    title="Containers"
                    flush
                    actions={
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={pruneMut.isPending}
                          onClick={() => pruneMut.mutate()}
                        >
                          <Trash2 />
                          Prune
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => toast.info(t("containers.pull_started"))}
                        >
                          <Download />
                          Pull &amp; recreate
                        </Button>
                      </>
                    }
                  >
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t("firewall.col.name")}</TableHead>
                          <TableHead>{t("lan.col.status")}</TableHead>
                          <TableHead>Image</TableHead>
                          <TableHead className="text-right">CPU</TableHead>
                          <TableHead>Memory</TableHead>
                          <TableHead>Ports</TableHead>
                          <TableHead>Restart</TableHead>
                          <TableHead className="text-right">
                            <span className="sr-only">{t("common.actions")}</span>
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {d.containers.map((c) => (
                          <TableRow
                            key={c.id}
                            className={c.status === "exited" ? "bg-muted/40" : undefined}
                            onClick={() => setSelectedId(c.id)}
                          >
                            <TableCell>
                              <span className="font-medium">{c.name}</span>{" "}
                              {c.compose ? (
                                <span className="font-mono text-xs text-muted-foreground">compose: {c.compose}</span>
                              ) : null}
                            </TableCell>
                            <TableCell>
                              <StatusBadge health={c.status === "exited" ? "bad" : "ok"}>{c.status_label}</StatusBadge>
                            </TableCell>
                            <TableCell className="font-mono text-xs text-muted-foreground">{c.image}</TableCell>
                            <TableCell className="text-right">
                              <div className="flex flex-col items-end gap-1">
                                <span className="font-mono text-[13px]">{c.cpu_pct}%</span>
                                <Progress value={Math.min(100, c.cpu_pct * 4)} className="h-1.5 w-[60px]" />
                              </div>
                            </TableCell>
                            <TableCell>{c.mem_label}</TableCell>
                            <TableCell className="font-mono text-xs text-muted-foreground">{c.ports}</TableCell>
                            <TableCell>{c.restart}</TableCell>
                            <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                              <div className="inline-flex gap-1">
                                {c.status === "exited" ? (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="icon-sm"
                                    aria-label="Start"
                                    onClick={() => actionMut.mutate({ id: c.id, action: "start" })}
                                  >
                                    <Play />
                                  </Button>
                                ) : (
                                  <>
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="icon-sm"
                                      aria-label="Restart"
                                      onClick={() => actionMut.mutate({ id: c.id, action: "restart" })}
                                    >
                                      <RefreshCw />
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="icon-sm"
                                      aria-label="Stop"
                                      onClick={() => actionMut.mutate({ id: c.id, action: "stop" })}
                                    >
                                      <Square />
                                    </Button>
                                  </>
                                )}
                                <Button type="button" variant="outline" size="sm" onClick={() => setSelectedId(c.id)}>
                                  Logs
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </Section>

                  {selected ? (
                    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(440px,100%),1fr))] gap-4">
                      <Section
                        title={`${t("containers.detail")} · ${selected.name}`}
                        actions={
                          selected.status === "exited" ? (
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => actionMut.mutate({ id: selected.id, action: "start" })}
                            >
                              <Play />
                              Start
                            </Button>
                          ) : (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => actionMut.mutate({ id: selected.id, action: "restart" })}
                            >
                              <RefreshCw />
                              Restart
                            </Button>
                          )
                        }
                      >
                        <KeyValues
                          rows={[
                            ["Container ID", <span className="font-mono text-[13px]">{selected.container_id}</span>],
                            ["Created", selected.created],
                            ...(selected.exit_note
                              ? [["Exit code", <StatusBadge health="bad">{selected.exit_note}</StatusBadge>] as const]
                              : []),
                            ["Command", <span className="font-mono text-[13px]">{selected.command}</span>],
                            [
                              "Env",
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono text-[13px]">{selected.env}</span>
                                {selected.env_warn ? (
                                  <Badge variant="destructive">{selected.env_warn}</Badge>
                                ) : null}
                              </div>,
                            ],
                            ["Mounts", <span className="font-mono text-[13px]">{selected.mounts}</span>],
                            ["Network", <span className="font-mono text-[13px]">{selected.network}</span>],
                          ]}
                        />
                      </Section>

                      <Section
                        title={`Logs · ${selected.name}`}
                        desc={t("containers.logs_desc")}
                        flush
                        actions={
                          <div className="flex items-center gap-2">
                            <FormSwitch checked={followLogs} onChange={setFollowLogs} label="Follow" />
                            <span className="text-[13px]">Follow</span>
                          </div>
                        }
                      >
                        <pre className="m-0 overflow-x-auto bg-console-background px-5 py-3.5 font-mono text-[12.5px] leading-relaxed text-console-foreground">
                          {selected.logs.join("\n")}
                        </pre>
                      </Section>
                    </div>
                  ) : null}
                </>
              )}

              {(tab === "containers" || tab === "images" || tab === "volumes") && (
                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(440px,100%),1fr))] gap-4">
                  {(tab === "containers" || tab === "images") && (
                    <Section title="Images" flush>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Repository:Tag</TableHead>
                            <TableHead className="text-right">{t("containers.col.size")}</TableHead>
                            <TableHead>Created</TableHead>
                            <TableHead>{t("containers.col.used_by")}</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {d.images.map((img) => (
                            <TableRow key={img.repo_tag}>
                              <TableCell className="font-mono text-xs text-muted-foreground">{img.repo_tag}</TableCell>
                              <TableCell className="text-right">{img.size}</TableCell>
                              <TableCell>{img.created}</TableCell>
                              <TableCell>
                                {img.dangling ? <span className="text-muted-foreground">dangling</span> : img.used_by}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </Section>
                  )}

                  {(tab === "containers" || tab === "volumes") && (
                    <Section title="Volumes" flush>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Volume</TableHead>
                            <TableHead className="text-right">{t("containers.col.size")}</TableHead>
                            <TableHead>{t("containers.col.used_by")}</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {d.volumes.map((v) => (
                            <TableRow key={v.name}>
                              <TableCell className="font-mono text-xs text-muted-foreground">{v.name}</TableCell>
                              <TableCell className="text-right">{v.size}</TableCell>
                              <TableCell>{v.used_by}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </Section>
                  )}
                </div>
              )}

              {tab === "networks" && (
                <Section title="Networks" flush>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("firewall.col.name")}</TableHead>
                        <TableHead>Driver</TableHead>
                        <TableHead>Subnet</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {d.networks.map((n) => (
                        <TableRow key={n.name}>
                          <TableCell className="font-mono text-[13px]">{n.name}</TableCell>
                          <TableCell>{n.driver}</TableCell>
                          <TableCell className="font-mono text-[13px]">{n.subnet}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Section>
              )}

              {tab === "compose" && (
                <Section title="Compose" flush>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Project</TableHead>
                        <TableHead>Path</TableHead>
                        <TableHead>{t("lan.col.status")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {d.compose.map((cp) => (
                        <TableRow key={cp.project}>
                          <TableCell className="font-medium">{cp.project}</TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">{cp.path}</TableCell>
                          <TableCell>{cp.status}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Section>
              )}
            </>
          );
        }}
      </QueryState>
    </>
  );
}
