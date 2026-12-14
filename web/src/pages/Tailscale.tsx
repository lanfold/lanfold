import { postJson, putJson } from "@/api/client.ts";
import { tailscaleQuery } from "@/api/queries.ts";
import type { TailscaleState } from "@/api/types.ts";
import { FormRow, FormSwitch, Savebar, StringListInput } from "@/components/form.tsx";
import { KeyValues, PageHeader, Section } from "@/components/page.tsx";
import { QueryState } from "@/components/QueryState.tsx";
import { StatusBadge } from "@/components/status.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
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
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, RefreshCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

type Tab = "status" | "settings" | "peers" | "logs";

export function TailscalePage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const query = useQuery(tailscaleQuery);
  const [tab, setTab] = useState<Tab>("status");
  const [draft, setDraft] = useState<TailscaleState | null>(null);
  const [dirty, setDirty] = useState(false);

  const updateDraft = (fn: (prev: TailscaleState) => TailscaleState) => {
    setDraft((prev) => {
      const base = prev ?? query.data;
      return base ? fn(base) : prev;
    });
    setDirty(true);
  };

  const saveMut = useMutation({
    mutationFn: (state: TailscaleState) => putJson<TailscaleState>("/tailscale", state),
    onSuccess: (res) => {
      qc.setQueryData(tailscaleQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.saved"));
    },
  });

  const applyMut = useMutation({
    mutationFn: (state: TailscaleState) => postJson<TailscaleState>("/tailscale/apply", state),
    onSuccess: (res) => {
      qc.setQueryData(tailscaleQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.applied"));
    },
  });

  const resetMut = useMutation({
    mutationFn: () => postJson<TailscaleState>("/tailscale/reset"),
    onSuccess: (res) => {
      qc.setQueryData(tailscaleQuery.queryKey, res);
      setDraft(null);
      setDirty(false);
      toast.success(t("savebar.reset_done"));
    },
  });

  const showAll = tab === "status";

  return (
    <>
      <PageHeader
        title="Tailscale"
        subtitle={t("tailscale.subtitle")}
        actions={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => toast.info(t("tailscale.reauthed"))}>
              <RefreshCw />
              {t("tailscale.reup")}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="border-danger-border text-danger-foreground hover:bg-danger-background"
              onClick={() => toast.info("tailscale logout")}
            >
              Logout
            </Button>
          </>
        }
      />

      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
        <TabsList>
          <TabsTrigger value="status">Status</TabsTrigger>
          <TabsTrigger value="settings">Settings</TabsTrigger>
          <TabsTrigger value="peers">Peers</TabsTrigger>
          <TabsTrigger value="logs">Logs</TabsTrigger>
        </TabsList>
      </Tabs>

      <QueryState query={query} skeleton={420}>
        {(serverData) => {
          const s = draft ?? serverData;

          return (
            <>
              {showAll && (
                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(440px,100%),1fr))] gap-4">
                  <Section title={t("firewall.status.title")}>
                    <KeyValues
                      rows={[
                        [
                          "Backend",
                          <StatusBadge health={s.status.running ? "ok" : "bad"}>
                            {s.status.running ? "Running" : "Stopped"}
                          </StatusBadge>,
                        ],
                        ["Tailnet", s.status.tailnet],
                        [t("tailscale.hostname"), `${s.status.hostname} · ${s.status.fqdn}`],
                        [
                          "Tailscale IP",
                          <div className="flex flex-wrap gap-2 font-mono text-[13px]">
                            <span>{s.status.ip4}</span>
                            <span className="text-xs text-muted-foreground">{s.status.ip6}</span>
                          </div>,
                        ],
                        ["Version", s.status.version],
                        ["Key expiry", s.status.key_expiry],
                        ["DERP home", s.status.derp],
                        [
                          "Tags",
                          <div className="flex flex-wrap gap-1">
                            {s.status.tags.map((tg) => (
                              <Badge key={tg} variant="outline">
                                {tg}
                              </Badge>
                            ))}
                          </div>,
                        ],
                      ]}
                    />
                  </Section>

                  <Section title={t("tailscale.advertised.title")} desc={t("tailscale.advertised.desc")}>
                    <KeyValues
                      rows={s.advertised.map((a) => [
                        a.route,
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge health={a.approved ? "ok" : "warn"}>
                            {a.approved ? "approved" : t("tailscale.pending_approve")}
                          </StatusBadge>
                          {!a.approved ? (
                            <Button type="button" variant="outline" size="sm" asChild>
                              <a href="https://login.tailscale.com/admin/machines" target="_blank" rel="noreferrer">
                                <ExternalLink />
                                {t("tailscale.open_admin")}
                              </a>
                            </Button>
                          ) : null}
                        </div>,
                      ] as const)}
                    />
                  </Section>
                </div>
              )}

              {(showAll || tab === "settings") && (
                <Section title="Settings" desc="tailscale set …">
                  <FormRow label="Advertise subnet routes">
                    <FormSwitch
                      checked={s.settings.advertise_routes}
                      label="Advertise subnet routes"
                      onChange={(v) => updateDraft((p) => ({ ...p, settings: { ...p.settings, advertise_routes: v } }))}
                    />
                  </FormRow>
                  <FormRow label="Routes" hint={t("tailscale.advertised.desc")}>
                    <StringListInput
                      values={s.settings.routes}
                      onChange={(v) => updateDraft((p) => ({ ...p, settings: { ...p.settings, routes: v } }))}
                      label="Routes"
                      placeholder="10.0.0.0/24"
                      removeLabel={(item) => t("common.remove_item", { item })}
                      addLabel={t("common.add")}
                    />
                  </FormRow>
                  <FormRow label="Advertise exit node" hint={t("tailscale.exit_hint")}>
                    <FormSwitch
                      checked={s.settings.advertise_exit_node}
                      label="Advertise exit node"
                      onChange={(v) =>
                        updateDraft((p) => ({ ...p, settings: { ...p.settings, advertise_exit_node: v } }))
                      }
                    />
                  </FormRow>
                  <FormRow label="Accept routes" hint={t("tailscale.accept_routes_hint")}>
                    <FormSwitch
                      checked={s.settings.accept_routes}
                      label="Accept routes"
                      onChange={(v) => updateDraft((p) => ({ ...p, settings: { ...p.settings, accept_routes: v } }))}
                    />
                  </FormRow>
                  <FormRow label="Accept DNS (MagicDNS)" hint={t("tailscale.accept_dns_hint")}>
                    <FormSwitch
                      checked={s.settings.accept_dns}
                      label="Accept DNS (MagicDNS)"
                      onChange={(v) => updateDraft((p) => ({ ...p, settings: { ...p.settings, accept_dns: v } }))}
                    />
                  </FormRow>
                  <FormRow label="Tailscale SSH">
                    <FormSwitch
                      checked={s.settings.tailscale_ssh}
                      label="Tailscale SSH"
                      onChange={(v) => updateDraft((p) => ({ ...p, settings: { ...p.settings, tailscale_ssh: v } }))}
                    />
                  </FormRow>
                  <FormRow label="Shields up" hint={t("tailscale.shields_hint")}>
                    <FormSwitch
                      checked={s.settings.shields_up}
                      label="Shields up"
                      onChange={(v) => updateDraft((p) => ({ ...p, settings: { ...p.settings, shields_up: v } }))}
                    />
                  </FormRow>
                  <FormRow label={t("tailscale.use_exit")} htmlFor="ts-exit">
                    <Select
                      value={s.settings.exit_node}
                      onValueChange={(v) => updateDraft((p) => ({ ...p, settings: { ...p.settings, exit_node: v } }))}
                    >
                      <SelectTrigger id="ts-exit" className="w-64 max-w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">{t("tailscale.exit_none")}</SelectItem>
                        <SelectItem value="Krisana-Mac-mini">Krisana-Mac-mini</SelectItem>
                      </SelectContent>
                    </Select>
                  </FormRow>
                  <FormRow label="Auto-update">
                    <FormSwitch
                      checked={s.settings.auto_update}
                      label="Auto-update"
                      onChange={(v) => updateDraft((p) => ({ ...p, settings: { ...p.settings, auto_update: v } }))}
                    />
                  </FormRow>
                </Section>
              )}

              {(showAll || tab === "peers") && (
                <Section
                  title="Peers"
                  desc={t("tailscale.peers.desc", {
                    online: s.peers.filter((p) => p.online).length,
                    total: s.peers.length,
                  })}
                  flush
                  actions={
                    <Button type="button" variant="outline" size="sm" onClick={() => toast.success(t("tailscale.pinged_all"))}>
                      {t("tailscale.ping_all")}
                    </Button>
                  }
                >
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("firewall.col.name")}</TableHead>
                        <TableHead>IP</TableHead>
                        <TableHead>OS</TableHead>
                        <TableHead>Connection</TableHead>
                        <TableHead className="text-right">Latency</TableHead>
                        <TableHead className="text-right">RX / TX</TableHead>
                        <TableHead>{t("lan.col.status")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {s.peers.map((p) => (
                        <TableRow key={p.ip}>
                          <TableCell>{p.name}</TableCell>
                          <TableCell className="font-mono text-[13px]">{p.ip}</TableCell>
                          <TableCell>{p.os}</TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">{p.connection}</TableCell>
                          <TableCell className="text-right">{p.latency_ms !== null ? `${p.latency_ms} ms` : "—"}</TableCell>
                          <TableCell className="text-right">{p.rx_tx}</TableCell>
                          <TableCell>
                            {p.online ? (
                              <StatusBadge health="ok">online</StatusBadge>
                            ) : (
                              <span className="text-xs text-muted-foreground">{p.last_seen}</span>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Section>
              )}

              {tab === "logs" && (
                <Section title="tailscaled logs" flush>
                  <pre className="m-0 overflow-x-auto bg-console-background px-5 py-3.5 font-mono text-[12.5px] leading-relaxed text-console-foreground">
                    {`magicsock: derp-1 (sin) connected\ncontrolclient: map response received\nwgengine: Reconfig: configuring userspace WireGuard config`}
                  </pre>
                </Section>
              )}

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
