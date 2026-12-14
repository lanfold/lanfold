import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Plus, RefreshCw, ShieldAlert, ShieldCheck, Trash2 } from "lucide-react";
import { postJson } from "@/api/client.ts";
import { pluginsQuery } from "@/api/queries.ts";
import type { CatalogPlugin, PluginsState } from "@/api/types.ts";
import { QueryState } from "@/components/QueryState.tsx";
import { FormSwitch } from "@/components/form.tsx";
import { PageHeader, Section } from "@/components/page.tsx";
import { StatusBadge } from "@/components/status.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card, CardContent } from "@/components/ui/card.tsx";
import { Input } from "@/components/ui/input.tsx";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table.tsx";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs.tsx";
import { useI18n } from "@/i18n/index.tsx";

export function PluginsPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const q = useQuery(pluginsQuery);

  const [tab, setTab] = useState("installed");
  const [search, setSearch] = useState("");
  const [preview, setPreview] = useState<CatalogPlugin | null>(null);
  const [newSource, setNewSource] = useState("");

  const toggleMut = useMutation({
    mutationFn: (body: { id: string; enabled: boolean }) =>
      postJson<PluginsState>("/plugins/toggle", body),
    onSuccess: (next) => qc.setQueryData(pluginsQuery.queryKey, next),
  });

  const installMut = useMutation({
    mutationFn: (id: string) => postJson<PluginsState>("/plugins/install", { id }),
    onSuccess: (next) => {
      qc.setQueryData(pluginsQuery.queryKey, next);
      setPreview(null);
    },
  });

  const uninstallMut = useMutation({
    mutationFn: (id: string) => postJson<PluginsState>("/plugins/uninstall", { id }),
    onSuccess: (next) => qc.setQueryData(pluginsQuery.queryKey, next),
  });

  const updateAllMut = useMutation({
    mutationFn: () => postJson<PluginsState>("/plugins/update-all"),
    onSuccess: (next) => qc.setQueryData(pluginsQuery.queryKey, next),
  });

  const addSourceMut = useMutation({
    mutationFn: (url: string) => postJson<PluginsState>("/plugins/sources", { url }),
    onSuccess: (next) => {
      qc.setQueryData(pluginsQuery.queryKey, next);
      setNewSource("");
    },
  });

  const data = q.data;
  const queryLower = search.trim().toLowerCase();

  const installed = useMemo(() => {
    if (!data) return [];
    return data.installed.filter(
      (p) =>
        !queryLower ||
        p.name.toLowerCase().includes(queryLower) ||
        p.description.toLowerCase().includes(queryLower),
    );
  }, [data, queryLower]);

  const catalog = useMemo(() => {
    if (!data) return [];
    return data.catalog.filter(
      (p) =>
        !queryLower ||
        p.name.toLowerCase().includes(queryLower) ||
        p.description.toLowerCase().includes(queryLower),
    );
  }, [data, queryLower]);

  const updates = useMemo(
    () => installed.filter((p) => Boolean(p.update_version)),
    [installed],
  );

  const activePreview = preview ?? catalog[0] ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("nav.plugins")}
        subtitle={t("plugins.subtitle")}
        actions={
          <Button
            size="sm"
            variant="outline"
            disabled={updates.length === 0 || updateAllMut.isPending}
            onClick={() => updateAllMut.mutate()}
          >
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            {t("plugins.updateAll")}
          </Button>
        }
      />

      <QueryState query={q} skeleton={420}>
        {(d) => (
          <>
            <Tabs value={tab} onValueChange={setTab}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <TabsList>
                  <TabsTrigger value="installed">
                    {t("plugins.tabInstalled")} ({d.installed.length})
                  </TabsTrigger>
                  <TabsTrigger value="catalog">
                    {t("plugins.tabCatalog")} ({d.catalog.length})
                  </TabsTrigger>
                  <TabsTrigger value="updates">
                    {t("plugins.tabUpdates")} ({updates.length})
                  </TabsTrigger>
                </TabsList>
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("plugins.searchPlaceholder")}
                  className="w-64"
                />
              </div>

              <TabsContent value="installed" className="mt-4">
                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {installed.map((p) => (
                    <Card key={p.id}>
                      <CardContent className="flex h-full flex-col justify-between gap-4 p-4">
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="font-medium">{p.name}</div>
                              <div className="font-mono text-xs text-muted-foreground">v{p.version}</div>
                            </div>
                            <FormSwitch
                              checked={p.enabled}
                              onChange={(v) => toggleMut.mutate({ id: p.id, enabled: v })}
                              label={p.name}
                            />
                          </div>
                          <p className="text-xs text-muted-foreground">{p.description}</p>
                        </div>
                        <div className="flex items-center justify-between border-t border-border pt-3">
                          <StatusBadge
                            health={p.status === "running" ? "ok" : p.status === "update" ? "warn" : "off"}
                          >
                            {p.status === "update"
                              ? `${t("plugins.updateAvailable")} ${p.update_version ?? ""}`
                              : p.status}
                          </StatusBadge>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={uninstallMut.isPending}
                            onClick={() => uninstallMut.mutate(p.id)}
                          >
                            <Trash2 className="mr-1 h-3.5 w-3.5" />
                            {t("plugins.uninstall")}
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </TabsContent>

              <TabsContent value="catalog" className="mt-4">
                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {catalog.map((p) => (
                    <Card key={p.id}>
                      <CardContent className="flex h-full flex-col justify-between gap-4 p-4">
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="font-medium">{p.name}</div>
                              <div className="font-mono text-xs text-muted-foreground">
                                v{p.version} · {p.author}
                              </div>
                            </div>
                            <Button size="sm" variant="outline" onClick={() => setPreview(p)}>
                              {t("plugins.inspect")}
                            </Button>
                          </div>
                          <p className="text-xs text-muted-foreground">{p.description}</p>
                        </div>
                        <div className="flex justify-end border-t border-border pt-3">
                          <Button
                            size="sm"
                            disabled={installMut.isPending}
                            onClick={() => installMut.mutate(p.id)}
                          >
                            <Download className="mr-1.5 h-3.5 w-3.5" />
                            {t("plugins.install")}
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </TabsContent>

              <TabsContent value="updates" className="mt-4">
                {updates.length === 0 ? (
                  <div className="rounded-lg border border-border bg-card p-6 text-sm text-muted-foreground">
                    {t("plugins.noUpdates")}
                  </div>
                ) : (
                  <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                    {updates.map((p) => (
                      <Card key={p.id}>
                        <CardContent className="space-y-3 p-4">
                          <div className="font-medium">{p.name}</div>
                          <div className="font-mono text-xs text-muted-foreground">
                            {p.version} → {p.update_version}
                          </div>
                          <Button
                            size="sm"
                            disabled={updateAllMut.isPending}
                            onClick={() => updateAllMut.mutate()}
                          >
                            {t("plugins.updateAll")}
                          </Button>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                )}
              </TabsContent>
            </Tabs>

            <div className="grid gap-6 lg:grid-cols-2">
              {activePreview ? (
                <Section title={t("plugins.installPreview", { name: activePreview.name })}>
                  <div className="space-y-3 py-2 text-sm">
                    <div className="text-muted-foreground">{activePreview.description}</div>
                    <div>
                      <div className="mb-1.5 text-xs font-medium text-muted-foreground">
                        {t("plugins.permissions")}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {activePreview.permissions.map((perm) => (
                          <Badge key={perm} variant="secondary" className="font-mono text-xs">
                            {perm}
                          </Badge>
                        ))}
                      </div>
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {t("plugins.sandbox")}: <span className="font-mono">{activePreview.sandbox}</span>
                    </div>
                    <div className="flex justify-end gap-2 pt-2">
                      <Button
                        size="sm"
                        disabled={installMut.isPending}
                        onClick={() => installMut.mutate(activePreview.id)}
                      >
                        {t("plugins.install")}
                      </Button>
                    </div>
                  </div>
                </Section>
              ) : null}

              <Section title={t("plugins.sourcesTitle")}>
                <div className="space-y-4 py-2">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("plugins.sourceUrl")}</TableHead>
                        <TableHead>{t("plugins.sourceTrust")}</TableHead>
                        <TableHead className="text-right">{t("plugins.sourceCount")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {d.sources.map((src) => (
                        <TableRow key={src.id}>
                          <TableCell className="font-mono text-xs">{src.url}</TableCell>
                          <TableCell>
                            <div className="flex items-center gap-1 text-xs">
                              {src.verified ? (
                                <>
                                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
                                  <span>{t("plugins.verified")}</span>
                                </>
                              ) : (
                                <>
                                  <ShieldAlert className="h-3.5 w-3.5 text-amber-500" />
                                  <span>{t("plugins.unverified")}</span>
                                </>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs">
                            {src.plugins_count}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  <div className="flex gap-2">
                    <Input
                      value={newSource}
                      onChange={(e) => setNewSource(e.target.value)}
                      placeholder="https://plugins.example.com/index.json"
                    />
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!newSource.trim() || addSourceMut.isPending}
                      onClick={() => addSourceMut.mutate(newSource)}
                    >
                      <Plus className="mr-1.5 h-3.5 w-3.5" />
                      {t("plugins.addSource")}
                    </Button>
                  </div>
                </div>
              </Section>
            </div>
          </>
        )}
      </QueryState>
    </div>
  );
}
