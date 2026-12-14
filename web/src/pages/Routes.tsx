import { postJson, putJson } from "@/api/client.ts";
import { routesQuery } from "@/api/queries.ts";
import type { RoutesState, StaticRoute } from "@/api/types.ts";
import { PageHeader, Section } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { StatusBadge } from "@/components/status.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

type Tab = "ipv4" | "ipv6" | "arp" | "static" | "rules";

export function RoutesPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const query = useQuery(routesQuery);
  const [tab, setTab] = useState<Tab>("ipv4");
  const [editRoute, setEditRoute] = useState<StaticRoute | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const flushMut = useMutation({
    mutationFn: () => postJson<RoutesState>("/routes/flush-arp"),
    onSuccess: (res) => {
      qc.setQueryData(routesQuery.queryKey, res);
      toast.success(t("routes.arp_flushed"));
    },
  });

  const saveMut = useMutation({
    mutationFn: (next: RoutesState) => putJson<RoutesState>("/routes", next),
    onSuccess: (res) => {
      qc.setQueryData(routesQuery.queryKey, res);
      toast.success(t("savebar.saved"));
    },
  });

  const showAll = tab === "ipv4";

  return (
    <>
      <PageHeader
        title={t("routes.title")}
        subtitle={t("routes.subtitle")}
        actions={
          <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()}>
            <RefreshCw />
            {t("common.refresh")}
          </Button>
        }
      />

      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
        <TabsList className="h-auto flex-wrap justify-start">
          <TabsTrigger value="ipv4">IPv4</TabsTrigger>
          <TabsTrigger value="ipv6">IPv6</TabsTrigger>
          <TabsTrigger value="arp">Neighbours (ARP)</TabsTrigger>
          <TabsTrigger value="static">Static routes</TabsTrigger>
          <TabsTrigger value="rules">IP rules</TabsTrigger>
        </TabsList>
      </Tabs>

      <QueryState query={query} skeleton={420}>
        {(d) => (
          <>
            {(showAll || tab === "arp") && (
              <Section
                title="ARP / IPv4 neighbours"
                desc="ip neigh"
                flush
                actions={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={flushMut.isPending}
                    onClick={() => flushMut.mutate()}
                  >
                    <RefreshCw />
                    Flush
                  </Button>
                }
              >
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[22%]">IPv4 address</TableHead>
                      <TableHead className="w-[24%]">MAC address</TableHead>
                      <TableHead className="w-[16%]">Interface</TableHead>
                      <TableHead className="w-[20%]">Hostname</TableHead>
                      <TableHead className="w-[18%]">{t("lan.col.status")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {d.neighbours.map((n) => (
                      <TableRow key={`${n.ip}-${n.mac}`}>
                        <TableCell className="font-mono text-[13px]">{n.ip}</TableCell>
                        <TableCell className="font-mono text-[13px]">{n.mac}</TableCell>
                        <TableCell className="font-mono text-[13px]">{n.iface}</TableCell>
                        <TableCell>{n.hostname}</TableCell>
                        <TableCell>
                          <StatusBadge health={n.state === "REACHABLE" ? "ok" : n.state === "FAILED" ? "bad" : "warn"}>
                            {n.state}
                          </StatusBadge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Section>
            )}

            {showAll && (
              <Section title="Active IPv4 routes" desc="ip route show table all" flush>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[24%]">Network / Target</TableHead>
                      <TableHead className="w-[18%]">Gateway</TableHead>
                      <TableHead className="w-[14%]">Interface</TableHead>
                      <TableHead className="w-[10%] text-right">Metric</TableHead>
                      <TableHead className="w-[14%]">Protocol</TableHead>
                      <TableHead className="w-[20%]">Table</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {d.ipv4.map((r) => (
                      <TableRow key={`${r.target}-${r.iface}-${r.table}`}>
                        <TableCell className="font-mono text-[13px]">{r.target}</TableCell>
                        <TableCell className="font-mono text-[13px]">
                          {r.gateway ?? <span className="text-muted-foreground">–</span>}
                        </TableCell>
                        <TableCell className="font-mono text-[13px]">{r.iface}</TableCell>
                        <TableCell className="text-right">{r.metric}</TableCell>
                        <TableCell>{r.protocol}</TableCell>
                        <TableCell>{r.table}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Section>
            )}

            {(showAll || tab === "static" || tab === "rules") && (
              <div
                className={
                  showAll ? "grid grid-cols-[repeat(auto-fit,minmax(min(440px,100%),1fr))] gap-4" : "flex flex-col gap-4"
                }
              >
                {(showAll || tab === "static") && (
                  <Section
                    title="Static routes"
                    desc={t("routes.static.desc")}
                    flush
                    actions={
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setEditRoute(null);
                          setDialogOpen(true);
                        }}
                      >
                        <Plus />
                        {t("routes.static.add")}
                      </Button>
                    }
                  >
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Interface</TableHead>
                          <TableHead>Target</TableHead>
                          <TableHead>Gateway</TableHead>
                          <TableHead className="text-right">Metric</TableHead>
                          <TableHead>Table</TableHead>
                          <TableHead className="text-right">
                            <span className="sr-only">{t("common.actions")}</span>
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {d.static_routes.map((sr) => (
                          <TableRow key={sr.id}>
                            <TableCell>{sr.iface}</TableCell>
                            <TableCell className="font-mono text-[13px]">{sr.target}</TableCell>
                            <TableCell className="font-mono text-[13px]">{sr.gateway}</TableCell>
                            <TableCell className="text-right">{sr.metric}</TableCell>
                            <TableCell>{sr.table}</TableCell>
                            <TableCell className="text-right">
                              <div className="inline-flex gap-1">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="icon-sm"
                                  aria-label={t("common.edit")}
                                  onClick={() => {
                                    setEditRoute(sr);
                                    setDialogOpen(true);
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
                                    saveMut.mutate({
                                      ...d,
                                      static_routes: d.static_routes.filter((x) => x.id !== sr.id),
                                    })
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

                {(showAll || tab === "rules") && (
                  <Section title="Policy routing" desc="ip rule" flush>
                    <pre className="overflow-x-auto bg-muted/40 px-5 py-3.5 font-mono text-[12.5px] leading-relaxed">
                      {d.policy_rules}
                    </pre>
                  </Section>
                )}
              </div>
            )}

            {(showAll || tab === "ipv6") && (
              <Section title="Active IPv6 routes" flush>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[34%]">Network</TableHead>
                      <TableHead className="w-[22%]">Gateway</TableHead>
                      <TableHead className="w-[22%]">Interface</TableHead>
                      <TableHead className="w-[22%] text-right">Metric</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {d.ipv6.map((r) => (
                      <TableRow key={`${r.target}-${r.iface}`}>
                        <TableCell className="font-mono text-[13px]">{r.target}</TableCell>
                        <TableCell className="font-mono text-[13px]">
                          {r.gateway ?? <span className="text-muted-foreground">–</span>}
                        </TableCell>
                        <TableCell className="font-mono text-[13px]">{r.iface}</TableCell>
                        <TableCell className="text-right">{r.metric}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Section>
            )}

            <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
              {dialogOpen ? (
                <StaticRouteDialogBody
                  key={editRoute?.id ?? "new"}
                  initial={editRoute}
                  onClose={() => setDialogOpen(false)}
                  onSave={(item) => {
                    const exists = d.static_routes.some((x) => x.id === item.id);
                    saveMut.mutate({
                      ...d,
                      static_routes: exists
                        ? d.static_routes.map((x) => (x.id === item.id ? item : x))
                        : [...d.static_routes, item],
                    });
                    setDialogOpen(false);
                  }}
                />
              ) : null}
            </Dialog>
          </>
        )}
      </QueryState>
    </>
  );
}

function StaticRouteDialogBody(props: {
  initial: StaticRoute | null;
  onClose: () => void;
  onSave: (item: StaticRoute) => void;
}) {
  const { t } = useI18n();
  const [iface, setIface] = useState(props.initial?.iface ?? "lan");
  const [target, setTarget] = useState(props.initial?.target ?? "");
  const [gateway, setGateway] = useState(props.initial?.gateway ?? "");
  const [metric, setMetric] = useState(String(props.initial?.metric ?? 10));
  const [table, setTable] = useState(props.initial?.table ?? "main");

  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{props.initial ? t("routes.static.edit_title") : t("routes.static.add")}</DialogTitle>
      </DialogHeader>
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm font-medium">
          Interface
          <Input value={iface} onChange={(e) => setIface(e.target.value)} placeholder="lan" />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Target
          <Input value={target} onChange={(e) => setTarget(e.target.value)} placeholder="192.168.50.0/24" className="font-mono" />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Gateway
          <Input value={gateway} onChange={(e) => setGateway(e.target.value)} placeholder="10.0.0.20" className="font-mono" />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-sm font-medium">
            Metric
            <Input type="number" value={metric} onChange={(e) => setMetric(e.target.value)} className="font-mono" />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Table
            <Input value={table} onChange={(e) => setTable(e.target.value)} className="font-mono" />
          </label>
        </div>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={props.onClose}>
          {t("common.cancel")}
        </Button>
        <Button
          type="button"
          disabled={!target.trim() || !gateway.trim()}
          onClick={() =>
            props.onSave({
              id: props.initial?.id ?? `sr-${Date.now()}`,
              iface: iface.trim() || "lan",
              target: target.trim(),
              gateway: gateway.trim(),
              metric: Number(metric) || 10,
              table: table.trim() || "main",
            })
          }
        >
          {t("savebar.save")}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
